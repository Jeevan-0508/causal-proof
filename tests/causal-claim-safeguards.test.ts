import { mkdtempSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test,expect } from "vitest";
import { demoInvestigation } from "../lib/domain/demo";
import { deriveHypothesisAssessments,changeEvidenceStatus } from "../lib/domain/kernel";
import { openInvestigationRepository } from "../lib/persistence/sqlite";

function interventionCase(){
 const investigation=structuredClone(demoInvestigation);
 investigation.causalEdges=[{...investigation.causalEdges[0],evidenceMode:"interventional",interventionEvidenceIds:["evd-001"],supportingEvidenceIds:["evd-003"],causalStatus:"established"}];
 investigation.controls=[];
 return investigation;
}
test("a challenged intervention record lowers a claim even when other support remains active",()=>{
 const investigation=interventionCase();
 expect(deriveHypothesisAssessments(investigation)[0].causalStatus).toBe("established");
 const challenged=changeEvidenceStatus(investigation,"evd-001","challenge","Independent intervention validation unavailable.","2026-04-08T14:00:00Z").investigation;
 expect(deriveHypothesisAssessments(challenged)[0].causalStatus).not.toBe("established");
});
test("status challenge is persistable even if existing graph relied on the challenged intervention",()=>{
 const root=mkdtempSync(join(tmpdir(),"causal-claim-"));
 const repo=openInvestigationRepository({filename:join(root,"case.sqlite"),now:()=>"2026-04-08T14:00:00Z"});
 try{
  const investigation=interventionCase();repo.createInvestigation(investigation);
  const challenged=changeEvidenceStatus(investigation,"evd-001","challenge","Independent validation unavailable.","2026-04-08T14:00:00Z").investigation;
  expect(()=>repo.saveInvestigation(challenged)).not.toThrow();
  expect(deriveHypothesisAssessments(repo.loadInvestigation(investigation.id))[0].causalStatus).not.toBe("established");
 } finally {repo.close();rmSync(root,{recursive:true,force:true});}
});
test("interventional label alone does not promote an analyst's explicitly unresolved hypothesis to established",()=>{
 const investigation=interventionCase();investigation.causalEdges[0].causalStatus="unidentifiable";
 expect(deriveHypothesisAssessments(investigation)[0].causalStatus).not.toBe("established");
});
