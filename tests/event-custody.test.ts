import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect,test } from "vitest";
import { demoInvestigation } from "../lib/domain/demo";
import { replayDecisionPoint, snapshotAtDecision } from "../lib/domain/replay";
import { buildAuthoritativeReport } from "../lib/report/authoritative";
import { openInvestigationRepository } from "../lib/persistence/sqlite";
import { exportInvestigationPackage,verifyInvestigationPackage } from "../lib/persistence/package";

function fixture(fn:(repo:ReturnType<typeof openInvestigationRepository>)=>void){
 const dir=mkdtempSync(join(tmpdir(),"causal-event-custody-"));const repo=openInvestigationRepository({filename:join(dir,"case.sqlite"),now:()=>"2026-04-08T12:00:00Z"});
 try{repo.createInvestigation(structuredClone(demoInvestigation));fn(repo);}finally{repo.close();rmSync(dir,{recursive:true,force:true});}
}
test("recorded event sequence is immutable and rejected saves leave custody intact",()=>fixture(repo=>{
 const original=repo.loadInvestigation(demoInvestigation.id);
 const report=buildAuthoritativeReport(repo,original.id,{decisionPointId:"decision-evt-006",generatedAt:"2026-04-08T12:00:00Z"});
 const ledger=repo.ledger(original.id);
 const changed=structuredClone(original);changed.events[1].summary="Corrected description";
 expect(()=>repo.saveInvestigation(changed)).toThrow(/immutable/i);
 expect(()=>repo.saveInvestigation({...original,events:original.events.slice(1)})).toThrow(/immutable/i);
 expect(()=>repo.saveInvestigation({...original,events:[...original.events].reverse()})).toThrow(/immutable/i);
 expect(repo.loadInvestigation(original.id)).toEqual(original);expect(repo.ledger(original.id)).toEqual(ledger);
 expect(buildAuthoritativeReport(repo,original.id,{decisionPointId:"decision-evt-006",generatedAt:"2026-04-08T12:00:00Z"}).chronology).toEqual(report.chronology);
}));
test("new event sequence excludes backdated knowledge from recorded decisions",()=>fixture(repo=>{
 const original=repo.loadInvestigation(demoInvestigation.id);const replay=replayDecisionPoint(original,"decision-evt-006");repo.persistReplay(original.id,replay);
 const backdated={...original.events[0],id:"new-observation",occurredAt:"2026-04-08T08:00:00Z",ingestedAt:"2026-04-08T10:00:00Z",knowledgeAt:"2026-04-08T10:00:00Z"};
 expect(()=>repo.saveInvestigation({...original,events:[...original.events,backdated]})).toThrow(/knowledge|append/i);
 const later={...backdated,ingestedAt:"2026-04-08T12:00:00Z",knowledgeAt:"2026-04-08T12:00:00Z"};
 expect(repo.saveInvestigation({...original,events:[...original.events,later]}).events.at(-1)).toEqual(later);
 expect(repo.verifyIntegrity(original.id).valid).toBe(true);
 expect(verifyInvestigationPackage(exportInvestigationPackage(repo,original.id)).valid).toBe(true);
}));
test("replay snapshot commits to complete known event payloads, not merely identifiers",()=>{
 const original=structuredClone(demoInvestigation);const before=replayDecisionPoint(original,"decision-evt-006");
 const changed=structuredClone(original);changed.events[1].summary="Corrected description";
 expect(replayDecisionPoint(changed,"decision-evt-006").snapshotHash).not.toBe(before.snapshotHash);
 expect(()=>snapshotAtDecision(changed,before)).toThrow(/canonical event snapshot/i);
});

test("legacy portable versions are explicitly unsupported and not silently upgraded",()=>fixture(repo=>{
 const pack=exportInvestigationPackage(repo,demoInvestigation.id);expect(pack.packageVersion).toBe("1.1");
 expect(verifyInvestigationPackage({...pack,packageVersion:"1.0"}).codes).toContain("PACKAGE_VERSION_UNSUPPORTED");
}));
