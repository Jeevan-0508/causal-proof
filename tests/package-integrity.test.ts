import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { expect,test } from "vitest";
import { hashCanonical } from "../lib/domain/canonical";
import { demoInvestigation } from "../lib/domain/demo";
import { openInvestigationRepository } from "../lib/persistence/sqlite";
import { exportInvestigationPackage,verifyInvestigationPackage,type PortableInvestigationPackage } from "../lib/persistence/package";
import { replayDecisionPoint,defaultDecisionAlternatives,evaluateDecisionAlternative,createInvestigationBranch } from "../lib/domain/replay";
import { graphState } from "../lib/domain/workbench";

function fixture(fn:(pack:PortableInvestigationPackage,repo:ReturnType<typeof openInvestigationRepository>,dir:string)=>void){
 const dir=mkdtempSync(join(tmpdir(),"causal-package-proof-"));const repo=openInvestigationRepository({filename:join(dir,"case.sqlite"),now:()=>"2026-04-08T12:00:00Z"});
 try{
  repo.createInvestigation(structuredClone(demoInvestigation));
  const replay=replayDecisionPoint(demoInvestigation,"decision-evt-006");repo.persistReplay(demoInvestigation.id,replay);
  const result=evaluateDecisionAlternative(demoInvestigation,replay,defaultDecisionAlternatives(demoInvestigation,replay)[0],17);const branch=createInvestigationBranch(demoInvestigation,replay,result);repo.persistBranch(demoInvestigation.id,branch,result.simulation);
  fn(exportInvestigationPackage(repo,demoInvestigation.id,"2026-04-08T12:05:00Z"),repo,dir);
 }finally{repo.close();rmSync(dir,{recursive:true,force:true});}
}
function rehash(pack:PortableInvestigationPackage){
 const manifest=pack.integrityManifest;
 for(const key of Object.keys(manifest.sectionHashes))manifest.sectionHashes[key]=hashCanonical(pack[key as keyof PortableInvestigationPackage]);
 const {manifestHash,...unsigned}=manifest;manifest.manifestHash=hashCanonical(unsigned);
}

test("package rejects altered retained evidence even after manifest is recomputed",()=>fixture((pack)=>{
 expect(verifyInvestigationPackage(pack).valid).toBe(true);
 pack.investigation.evidence[0].payload.relation="fabricated";rehash(pack);
 expect(verifyInvestigationPackage(pack).valid).toBe(false);
 expect(verifyInvestigationPackage(pack).codes).toContain("EVIDENCE_HASH_MISMATCH");
}));

test("package rejects simulation outcome tampering even with original input hash and recomputed manifest",()=>fixture((pack)=>{
 pack.simulations[0].lossCents+=1;rehash(pack);
 expect(verifyInvestigationPackage(pack).codes).toContain("SIMULATION_RESULT_MISMATCH");
}));

test("a recomputed internally-hashed replay cannot claim a later event was known",()=>fixture((pack)=>{
 const replay=pack.replays[0];replay.knownEventIds.push("evt-007");replay.hindsightExcludedEventIds=replay.hindsightExcludedEventIds.filter((id)=>id!=="evt-007");
 const {replayHash,...unsigned}=replay;replay.replayHash=hashCanonical(unsigned);pack.branches=[];pack.simulations=[];rehash(pack);
 expect(verifyInvestigationPackage(pack).codes).toContain("REPLAY_SCOPE_MISMATCH");
}));

test("malformed nested package is a structured rejection, not an exception",()=>fixture((pack)=>{
 const malformed={...pack,replays:[null]};
 expect(()=>verifyInvestigationPackage(malformed)).not.toThrow();
 expect(verifyInvestigationPackage(malformed).valid).toBe(false);
}));

test("graph restore to a previous hash is a legitimate new revision",()=>fixture((_pack,repo)=>{
 const graph=graphState(demoInvestigation);
 repo.saveGraphRevision(demoInvestigation.id,{...graph,causalNodes:[...graph.causalNodes,{id:"restore-test",label:"Edit",kind:"condition",temporalAnchor:null}]});
 repo.saveGraphRevision(demoInvestigation.id,graph);
 const pack=exportInvestigationPackage(repo,demoInvestigation.id,"2026-04-08T12:06:00Z");
 expect(pack.graphVersions).toHaveLength(3);
 expect(verifyInvestigationPackage(pack).valid).toBe(true);
}));

test("offline CLI verifies genuine package without interpreting its filename as checkpoint",()=>fixture((pack,_repo,dir)=>{
 const path=join(dir,"valid.json");writeFileSync(path,JSON.stringify(pack));
 const result=spawnSync(process.execPath,["scripts/verify-package.mjs",path],{encoding:"utf8"});
 expect(result.status,result.stderr).toBe(0);
 expect(JSON.parse(result.stdout).trust).toBe("untrusted_self_consistent");
}));

test("valid-looking local case state tampering is detected against the latest ledger state",()=>fixture((_pack,repo)=>{
 const current=repo.loadInvestigation(demoInvestigation.id);
 repo.rawForTests().prepare("UPDATE investigations SET investigation_json=? WHERE id=?").run(JSON.stringify({...current,title:"Tampered current state"}),current.id);
 expect(repo.verifyIntegrity(current.id).valid).toBe(false);
 expect(repo.verifyIntegrity(current.id).issues).toContain("Investigation does not match the latest ledger-bound canonical state.");
}));

test("ordinary case identity cannot contain filesystem traversal",()=>fixture((_pack,repo)=>{
 expect(()=>repo.createInvestigation({...demoInvestigation,id:"../unsafe-case"})).toThrow(/invalid investigation/i);
}));

test("offline verifier checks actual signed manifest, independent key and anchored prefix",()=>fixture((pack,_repo,dir)=>{
 const {privateKey,publicKey}=generateKeyPairSync("ed25519");
 const manifest={investigationId:pack.investigation.id,eventCount:1,ledgerHeadHash:pack.auditEvents[0].eventHash,checkpointSequence:1,schemaVersion:3,createdAt:"2026-04-08T12:01:00Z",keyId:"test-anchor",algorithm:"Ed25519"};
 const checkpoint={...manifest,checkpointId:`checkpoint-${hashCanonical(manifest).slice(7,23)}`,manifest,signature:sign(null,Buffer.from(hashCanonical(manifest),"utf8"),privateKey).toString("base64"),anchorPath:""};
 const filename=join(dir,"package.json"),anchor=join(dir,"checkpoint.json"),key=join(dir,"public.pem");
 writeFileSync(filename,JSON.stringify(pack));writeFileSync(anchor,JSON.stringify(checkpoint));writeFileSync(key,publicKey.export({type:"spki",format:"pem"}));
 const args=["scripts/verify-package.mjs",filename,"--checkpoint",anchor,"--public-key",key];
 let result=spawnSync(process.execPath,args,{encoding:"utf8"});expect(result.status,result.stderr).toBe(0);
 expect(JSON.parse(result.stdout)).toMatchObject({trust:"trusted_checkpoint_prefix",anchoredCount:1,unanchoredCount:pack.auditEvents.length-1,authenticity:"not_established"});
 writeFileSync(anchor,JSON.stringify({...checkpoint,createdAt:"2026-04-08T10:00:00Z"}));
 result=spawnSync(process.execPath,args,{encoding:"utf8"});expect(result.status).toBe(1);expect(result.stderr).toContain("INVALID CHECKPOINT");
 writeFileSync(anchor,JSON.stringify(checkpoint));
 writeFileSync(key,generateKeyPairSync("ed25519").publicKey.export({type:"spki",format:"pem"}));
 result=spawnSync(process.execPath,args,{encoding:"utf8"});expect(result.status).toBe(1);expect(result.stderr).toContain("signature is invalid");
}));

test("tampered local state cannot be legitimized by a subsequent save or package export",()=>fixture((_pack,repo)=>{
 const current=repo.loadInvestigation(demoInvestigation.id);
 repo.rawForTests().prepare("UPDATE investigations SET investigation_json=? WHERE id=?").run(JSON.stringify({...current,title:"Tampered state"}),current.id);
 const count=repo.ledger(current.id).length;
 expect(()=>repo.saveInvestigation({...current,title:"New title"})).toThrow(/integrity/i);
 expect(()=>exportInvestigationPackage(repo,current.id)).toThrow(/integrity/i);
 expect(repo.ledger(current.id)).toHaveLength(count);
}));
