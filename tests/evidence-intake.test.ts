import { mkdtempSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { POST as intake } from "../app/api/investigations/[id]/evidence/route";
import { POST as createCase } from "../app/api/investigations/route";
import { PUT as replaceCase } from "../app/api/investigations/[id]/route";
import { openInvestigationRepository } from "../lib/persistence/sqlite";
import { openSecurityStore, hashPassword } from "../lib/security/store";
import { demoInvestigation } from "../lib/domain/demo";
import { createImportedInvestigation } from "../lib/domain/import";
import { hashEvidencePayload } from "../lib/domain/canonical";
import { exportInvestigationPackage,verifyInvestigationPackage } from "../lib/persistence/package";
import { buildAuthoritativeReport } from "../lib/report/authoritative";
import { replayDecisionPoint } from "../lib/domain/replay";

const roots:string[]=[];
afterEach(()=>{delete process.env.CAUSAL_PROOF_DB_PATH; for(const path of roots.splice(0)) rmSync(path,{recursive:true,force:true});});
const draft={type:"reported_claim",title:"Operator report",source:"fixture://operator-report",observedAt:"2026-04-08T08:00:00Z",rationale:"Analyst retained the supplied statement.",text:"Synthetic source statement",contradictsEvidenceIds:[]};
async function setup(){
 const dir=mkdtempSync(join(tmpdir(),"causal-proof-evidence-"));roots.push(dir);process.env.CAUSAL_PROOF_DB_PATH=join(dir,"case.sqlite");
 const repo=openInvestigationRepository(); const security=openSecurityStore();
 const user=security.createUser({username:"lead-intake",displayName:"Lead",role:"lead_investigator",passwordHash:await hashPassword("synthetic evidence test")});
 const session=security.createSession(user.id);
 const a={...createImportedInvestigation(demoInvestigation.events),id:"case-a"};const b={...createImportedInvestigation(demoInvestigation.events),id:"case-b"};
 repo.createInvestigation(a,user.id);repo.createInvestigation(b,user.id);security.addMembership(a.id,user.id,"lead_investigator",user.id);
 security.close();repo.close();
 const headers={cookie:`causal_proof_session=${session.token}`,"x-csrf-token":session.csrfToken,"content-type":"application/json"};
 const send=(body:unknown,method="POST")=>new Request("http://localhost/api/evidence",{method,headers,body:JSON.stringify(body)});
 const context=(id:string)=>({params:Promise.resolve({id})});
 return {a,b,user,send,context};
}

test("actual authorized intake generates original hash, fresh availability/history and attributed ledger",async()=>{
 const {a,user,send,context}=await setup();
 const start=Date.now();
 const response=await intake(send(draft),context(a.id));
 expect(response.status).toBe(201);
 const {investigation,evidenceId}=await response.json();const record=investigation.evidence[0];
 expect(record.id).toBe(evidenceId);expect(record.id).not.toBe(demoInvestigation.evidence[0].id);
 expect(Date.parse(record.availableAt)).toBeGreaterThanOrEqual(start);
 expect(record.observedAt).toBe(draft.observedAt);
 expect(record.originalPayload).toEqual({text:draft.text});expect(record.payload).toEqual(record.originalPayload);
 expect(record.originalIntegrityHash).toBe(hashEvidencePayload(record.originalPayload));
 expect(record.integrityHash).toBe(record.originalIntegrityHash);
 expect(record.history).toEqual([expect.objectContaining({kind:"created",recordedAt:record.availableAt,evidenceId:record.id,nextStatus:"active",previousStatus:null})]);
 expect(replayDecisionPoint(investigation,"decision-evt-006").knownEvidenceIds).not.toContain(record.id);
 const repo=openInvestigationRepository();try {
  expect(repo.loadInvestigation(a.id).evidence[0]).toEqual(record);
  expect(repo.verifyIntegrity(a.id).valid).toBe(true);
  const current=buildAuthoritativeReport(repo,a.id);
  expect(current.evidence.map((entry)=>entry.id)).toContain(record.id);
  expect(current.executiveSummary).not.toContain("Synthetic logistics-fraud");
  const historical=buildAuthoritativeReport(repo,a.id,{decisionPointId:"decision-evt-006"});
  expect(historical.evidence.map((entry)=>entry.id)).not.toContain(record.id);
  expect(repo.ledger(a.id).some((entry)=>entry.eventType==="evidence.mutated"&&entry.actorId===user.id)).toBe(true);
 } finally {repo.close();}
});

test("rejects forged full record, future observation, cross-case access, unknown contradiction and duplicate",async()=>{
 const {a,b,send,context}=await setup();
 for(const input of [demoInvestigation.evidence[0],{...draft,availableAt:"2020-01-01T00:00:00Z"},{...draft,observedAt:"2099-01-01T00:00:00Z"},{...draft,contradictsEvidenceIds:["unknown"]},{...draft,text:"x".repeat(40000)}]){
  expect((await intake(send(input),context(a.id))).status).toBe(400);
 }
 expect((await intake(send(draft),context(b.id))).status).toBe(403);
 expect((await intake(send(draft),context(a.id))).status).toBe(201);
 expect((await intake(send({...draft,title:"Duplicate title"}),context(a.id))).status).toBe(400);
 const repo=openInvestigationRepository(); try {expect(repo.loadInvestigation(a.id).evidence).toHaveLength(1);expect(repo.loadInvestigation(b.id).evidence).toEqual([]);} finally{repo.close();}
});

test("normal create and generic PUT cannot inject or replace caller-authored evidence",async()=>{
 const {a,send,context}=await setup();
 const malicious={...a,evidence:demoInvestigation.evidence};
 expect((await replaceCase(send({investigation:malicious},"PUT"),context(a.id))).status).toBe(400);
 expect((await createCase(send({investigation:{...malicious,id:"new-forged-case"}}))).status).toBe(400);
 const repo=openInvestigationRepository();try {expect(repo.loadInvestigation(a.id).evidence).toEqual([]);expect(repo.hasInvestigation("new-forged-case")).toBe(false);} finally{repo.close();}
});

test("body cap is enforced even with no content-length; duplicates and valid contradictions are case-local",async()=>{
 const {a,send,context}=await setup();
 const long=send({...draft,text:"x".repeat(170_000)});
 expect(long.headers.get("content-length")).toBeNull();
 expect((await intake(long,context(a.id))).status).toBe(413);
 const first=await intake(send(draft),context(a.id));expect(first.status).toBe(201);
 const {evidenceId}=await first.json();
 const second=await intake(send({...draft,source:"fixture://second-source",contradictsEvidenceIds:[evidenceId]}),context(a.id));
 expect(second.status).toBe(201);
 const secondRecord=(await second.json()).investigation.evidence[1];
 expect(secondRecord.contradictsEvidenceIds).toEqual([evidenceId]);
 expect((await intake(send({...draft,source:"fixture://third-source",contradictsEvidenceIds:[evidenceId,evidenceId]}),context(a.id))).status).toBe(400);
});

test("graph authoring binds case evidence, rejects stale parent and foreign evidence, and cannot bypass revision route",async()=>{
 const {a,send,context}=await setup();
 const {POST:saveGraph}=await import("../app/api/investigations/[id]/route");
 const result=await intake(send(draft),context(a.id));const {evidenceId}=await result.json();
 const repo=openInvestigationRepository();const version=repo.listGraphVersions(a.id).at(-1)!;repo.close();
 const nodes=[{id:"actual-condition",label:"Reported outage",kind:"condition",temporalAnchor:null},{id:"actual-outcome",label:"Service unavailable",kind:"outcome",temporalAnchor:null}];
 const edge={...demoInvestigation.causalEdges[0],id:"actual-hypothesis",from:nodes[0].id,to:nodes[1].id,label:"Possible service failure",supportingEvidenceIds:[evidenceId],contradictingEvidenceIds:[],interventionEvidenceIds:[],confounderNodeIds:[],missingEvidenceIds:[],causalStatus:"unidentifiable",evidenceMode:"observational",temporalOnly:false};
 const graph={causalNodes:nodes,causalEdges:[edge],controls:[]};
 const forged={...graph,causalEdges:[{...edge,supportingEvidenceIds:["foreign-evidence"]}]};
 expect((await saveGraph(send({graph:forged,expectedVersion:version.version,expectedGraphHash:version.graphHash}),context(a.id))).status).toBe(400);
 expect((await saveGraph(send({graph}),context(a.id))).status).toBe(400);
 const saved=await saveGraph(send({graph,expectedVersion:version.version,expectedGraphHash:version.graphHash}),context(a.id));expect(saved.status).toBe(200);
 expect((await saveGraph(send({graph,expectedVersion:version.version,expectedGraphHash:version.graphHash}),context(a.id))).status).toBe(400);
 const persisted=(await saved.json()).investigation;
 expect(persisted.causalEdges[0].supportingEvidenceIds).toEqual([evidenceId]);
 expect((await replaceCase(send({investigation:{...persisted,causalNodes:[],causalEdges:[]}},"PUT"),context(a.id))).status).toBe(400);
});

test("authentic file intake retains exact original UTF-8 bytes, rejects same-source duplicates and preserves proof in report/package",async()=>{
 const {a,b,send,context}=await setup();
 const bytes=Buffer.from("\uFEFFtime,event\r\n08:00,synthetic outage\r\n","utf8");
 const rawHash=`sha256:${createHash("sha256").update(bytes).digest("hex")}`;
 const {text,...meta}=draft;
 const attachment={filename:"outage.csv",mediaType:"text/csv",base64:bytes.toString("base64")};
 const input={...meta,attachment};
 expect((await intake(send(input),context(b.id))).status).toBe(403);
 const result=await intake(send(input),context(a.id));expect(result.status).toBe(201);
 const record=(await result.json()).investigation.evidence[0];
 expect(record.originalPayload).toMatchObject({text:bytes.toString("utf8"),rawBytesBase64:attachment.base64,rawByteHash:rawHash,rawByteSize:String(bytes.length),sourceFileName:attachment.filename,sourceMediaType:attachment.mediaType});
 expect(record.originalIntegrityHash).toBe(hashEvidencePayload(record.originalPayload));
 expect((await intake(send({...input,attachment:{...attachment,filename:"renamed.csv"}}),context(a.id))).status).toBe(400);
 const repo=openInvestigationRepository();try{
  const report=buildAuthoritativeReport(repo,a.id);expect(report.evidence[0].originalPayload.rawByteHash).toBe(rawHash);
  const pkg=exportInvestigationPackage(repo,a.id);expect(verifyInvestigationPackage(pkg).valid).toBe(true);
  expect(pkg.investigation.evidence[0].originalPayload.rawBytesBase64).toBe(attachment.base64);
  // An attacker recomputes canonical evidence and history hashes. Independent
  // raw-byte proof must still fail, irrespective of the other consistency gates.
  const forged=structuredClone(pkg);const ev=forged.investigation.evidence[0];
  ev.originalPayload.rawByteHash="sha256:"+"0".repeat(64);ev.payload={...ev.originalPayload};
  ev.integrityHash=hashEvidencePayload(ev.payload);ev.originalIntegrityHash=ev.integrityHash;ev.history[0].originalIntegrityHash=ev.integrityHash;
  expect(verifyInvestigationPackage(forged).codes).toContain("EVIDENCE_FILE_PROOF_INVALID");
 }finally{repo.close();}
});

test("rejects malformed, binary, non-UTF8, oversized or mixed file inputs without storing anything",async()=>{
 const {a,send,context}=await setup();const {text,...meta}=draft;
 const good={filename:"incident.log",mediaType:"text/plain",base64:Buffer.from("synthetic event\r\n").toString("base64")};
 const list=[
  {...meta,attachment:{...good,filename:"../incident.log"}},
  {...meta,attachment:{...good,filename:"incident.exe"}},
  {...meta,attachment:{...good,mediaType:"application/json"}},
  {...meta,attachment:{...good,base64:"/w=="}},
  {...meta,attachment:{...good,base64:Buffer.from([65,0,66]).toString("base64")}},
  {...meta,attachment:{...good,base64:"YQ"}},
  {...meta,attachment:{...good,base64:Buffer.alloc(64*1024+1,65).toString("base64")}},
  {...meta,attachment:{...good,base64:Buffer.from("secret_key: synthetic invalid test value").toString("base64")}},
  {...meta,text:"Both modes",attachment:good},
  {...meta,attachment:{...good,rawByteHash:"sha256:"+"0".repeat(64)}},
 ];
 for(const item of list)expect((await intake(send(item),context(a.id))).status).toBe(400);
 const repo=openInvestigationRepository();try{expect(repo.loadInvestigation(a.id).evidence).toEqual([]);}finally{repo.close();}
});
