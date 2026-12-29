import { mkdtempSync,mkdirSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { expect,test } from "vitest";
test("local startup config fails closed for demo, absent paths and nested anchor",()=>{
 const root=mkdtempSync(join(tmpdir(),"causal-proof-local-config-"));
 try{
  const data=join(root,"data"),keys=join(root,"keys"),anchor=join(root,"anchors");for(const dir of [data,keys,anchor])mkdirSync(dir,{mode:0o700});
  const env={...process.env,CAUSAL_PROOF_DB_PATH:join(data,"case.sqlite"),CAUSAL_PROOF_KEY_DIR:keys,CAUSAL_PROOF_ANCHOR_DIR:anchor,CAUSAL_PROOF_DEMO_MODE:"false",CAUSAL_PROOF_PORT:"3198",CAUSAL_PROOF_BOOTSTRAP_TOKEN:"synthetic-operator-bootstrap-token-for-unit-test"};
  const run=(overrides:Record<string,string>)=>spawnSync(process.execPath,["scripts/start-local.mjs","--validate-only"],{env:{...env,...overrides},encoding:"utf8"});
  expect(run({}).status).toBe(0);
  expect(run({CAUSAL_PROOF_DEMO_MODE:"true"}).status).toBe(1);
  expect(run({CAUSAL_PROOF_DB_PATH:""}).status).toBe(1);
  expect(run({CAUSAL_PROOF_ANCHOR_DIR:data}).status).toBe(1);
  expect(run({CAUSAL_PROOF_PORT:"0"}).status).toBe(1);
  expect(run({CAUSAL_PROOF_BOOTSTRAP_TOKEN:"short"}).status).toBe(1);
 }finally{rmSync(root,{recursive:true,force:true});}
});
