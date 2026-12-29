import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect,test } from "vitest";
import { openInvestigationRepository } from "../lib/persistence/sqlite";
import { createImportedInvestigation } from "../lib/domain/import";
import { demoInvestigation } from "../lib/domain/demo";
import { buildAuthoritativeReport } from "../lib/report/authoritative";
import { buildForensicTimeline } from "../lib/domain/workbench";
import { replayDecisionPoint, createInvestigationBranch, defaultDecisionAlternatives, evaluateDecisionAlternative } from "../lib/domain/replay";
import { changeEvidenceStatus } from "../lib/domain/kernel";
import { generateDeterministicAnswer } from "../lib/copilot/deterministic";

const graph = { causalNodes:[{id:"node-late",label:"Later hypothesis only",kind:"condition" as const,temporalAnchor:null}],causalEdges:[],controls:[] };
function run(c: (repo:ReturnType<typeof openInvestigationRepository>, setNow:(value:string)=>void)=>void){
 const root=mkdtempSync(join(tmpdir(),"causal-graph-"));let now="2026-04-08T08:00:00Z";
 const repo=openInvestigationRepository({filename:join(root,"case.sqlite"),now:()=>now});try{c(repo,(value)=>{now=value;});}finally{repo.close();rmSync(root,{recursive:true,force:true});}
}

test("ordinary historical report does not fall back to graph first recorded after the decision",()=>run((repo,setNow)=>{
 setNow("2026-04-08T12:00:00Z");
 const investigation=createImportedInvestigation(demoInvestigation.events);repo.createInvestigation(investigation);
 repo.saveGraphRevision(investigation.id,graph);
 const report=buildAuthoritativeReport(repo,investigation.id,{decisionPointId:"decision-evt-006"});
 expect(report.provenance.graphVersion).toBeNull();
 expect(report.provenance.graphHash).not.toBe(repo.listGraphVersions(investigation.id).at(-1)?.graphHash);
 expect(JSON.stringify(report)).not.toContain("Later hypothesis only");
}));

test("historical replay rejects a graph revision introduced after the decision",()=>run((repo,setNow)=>{
 const investigation=createImportedInvestigation(demoInvestigation.events);repo.createInvestigation(investigation);
 const baseline=replayDecisionPoint(investigation,"decision-evt-006");
 setNow("2026-04-08T12:00:00Z");const updated=repo.saveGraphRevision(investigation.id,graph);
 const contaminated=replayDecisionPoint(updated,"decision-evt-006");
 expect(contaminated.graphVersionHash).not.toBe(baseline.graphVersionHash);
 expect(()=>repo.persistReplay(investigation.id,contaminated)).toThrow(/hash|snapshot/i);
 expect(()=>repo.persistReplay(investigation.id,baseline)).not.toThrow();
}));

test("evidence-only change does not invent a graph version",()=>run((repo,setNow)=>{
 const investigation=structuredClone(demoInvestigation);repo.createInvestigation(investigation); const version=repo.listGraphVersions(investigation.id).length;
 setNow("2026-04-08T12:30:00Z");repo.saveInvestigation(changeEvidenceStatus(investigation,"evd-001","challenge","Independent review", "2026-04-08T12:30:00Z").investigation);
 expect(repo.listGraphVersions(investigation.id)).toHaveLength(version);
}));

test("branch storage refuses a simulation whose outcome fields are changed without changing input hash",()=>run((repo)=>{
 const investigation=structuredClone(demoInvestigation);repo.createInvestigation(investigation);
 const replay=replayDecisionPoint(investigation,"decision-evt-006");
 const result=evaluateDecisionAlternative(investigation,replay,defaultDecisionAlternatives(investigation,replay)[0],12);
 const branch=createInvestigationBranch(investigation,replay,result);
 repo.persistReplay(investigation.id,replay);
 expect(()=>repo.persistBranch(investigation.id,branch,{...result.simulation,lossCents:result.simulation.lossCents+1})).toThrow(/provenance|result|hash/i);
 expect(repo.listBranches(investigation.id)).toEqual([]);
}));

test("late-known prior decision is not counted as prior knowledge",()=>{
 const ordinary=structuredClone(demoInvestigation);
 ordinary.events.push({...ordinary.events.find((event)=>event.id==="evt-006")!,id:"late-known-decision",occurredAt:"2026-04-08T08:30:00Z",ingestedAt:"2026-04-08T13:00:00Z",knowledgeAt:null});
 const replay=replayDecisionPoint(ordinary,"decision-evt-006");
 expect(replay.priorDecisionIds).not.toContain("decision-late-known-decision");
});

test("historical timeline evidence row does not reveal later challenge status",()=>{
 const record=demoInvestigation.evidence[0];
 const changed=changeEvidenceStatus(demoInvestigation,record.id,"challenge","Later challenge only","2026-04-08T14:00:00Z").investigation;
 const row=buildForensicTimeline(changed,"2026-04-08T13:00:00Z").find((entry)=>entry.id===record.id);
 expect(row?.evidence?.status).toBe(record.status);
 expect(JSON.stringify(row)).not.toContain("Later challenge only");
});

test("historical report excludes current-scope copilot run and keeps replay graph isolated",async()=>{
 const root=mkdtempSync(join(tmpdir(),"causal-graph-copilot-"));const filename=join(root,"case.sqlite");
 const repo=openInvestigationRepository({filename,now:()=>"2026-04-08T08:00:00Z"});
 const {openSecurityStore,hashPassword}=await import("../lib/security/store");
 const security=openSecurityStore({filename});
 try{
  const actor=security.createUser({username:"historical-analyst",displayName:"Analyst",role:"investigator",passwordHash:await hashPassword("synthetic historian password")});
  const investigation=structuredClone(demoInvestigation);repo.createInvestigation(investigation);
  const answer=generateDeterministicAnswer({investigation,question:"Current scope",generatedAt:"2026-04-08T12:00:00Z"});
  repo.persistCopilotRun(answer,actor.id);
  const report=buildAuthoritativeReport(repo,investigation.id,{decisionPointId:"decision-evt-006"});
  expect(report.copilot.runs).toEqual([]);
 } finally {security.close();repo.close();rmSync(root,{recursive:true,force:true});}
});
