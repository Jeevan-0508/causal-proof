import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { POST as login } from "../app/api/auth/login/route";
import { GET as getBackup, POST as postBackup } from "../app/api/security/backup/route";
import { GET as exportCase } from "../app/api/investigations/[id]/package/route";
import { openSecurityStore, hashPassword } from "../lib/security/store";
import { openInvestigationRepository } from "../lib/persistence/sqlite";
import { demoInvestigation } from "../lib/domain/demo";

async function isolated<T>(work:(security:ReturnType<typeof openSecurityStore>,repo:ReturnType<typeof openInvestigationRepository>)=>Promise<T>) {
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"causal-auth-policy-"));
 const previous=process.env.CAUSAL_PROOF_DB_PATH;process.env.CAUSAL_PROOF_DB_PATH=path.join(root,"case.sqlite");
 const security=openSecurityStore(),repo=openInvestigationRepository();
 try{return await work(security,repo);}
 finally{security.close();repo.close();if(previous===undefined)delete process.env.CAUSAL_PROOF_DB_PATH;else process.env.CAUSAL_PROOF_DB_PATH=previous;fs.rmSync(root,{recursive:true,force:true});}
}
describe("global backup authorization",()=>{
 it("restricts whole-database backup to administrators while preserving case-scoped export",async()=>isolated(async(security,repo)=>{
  const admin=security.createUser({username:"admin.fixture",displayName:"Admin",role:"administrator",passwordHash:"unused"});
  const lead=security.createUser({username:"lead.fixture",displayName:"Lead",role:"lead_investigator",passwordHash:"unused"});
  const demo=security.createUser({username:"demo-lead",displayName:"Demo",role:"lead_investigator",passwordHash:"unused"});
  repo.createInvestigation(demoInvestigation,admin.id);security.addMembership(demoInvestigation.id,lead.id,"lead_investigator",admin.id);
  const session=security.createSession(lead.id),demoSession=security.createSession(demo.id),adminSession=security.createSession(admin.id);
  const req=(s:typeof session,method="GET")=>new Request("http://localhost/api",{method,headers:{cookie:`causal_proof_session=${s.token}`,"x-csrf-token":s.csrfToken,"content-type":"application/json"},...(method==="POST"?{body:JSON.stringify({action:"create",passphrase:"synthetic test backup phrase long"})}:{})});
  for(const s of [session,demoSession]){expect((await getBackup(req(s))).status).toBe(403);expect((await postBackup(req(s,"POST"))).status).toBe(403);expect((await postBackup(new Request("http://localhost/api",{method:"POST",headers:{cookie:`causal_proof_session=${s.token}`,"x-csrf-token":s.csrfToken,"content-type":"application/json"},body:JSON.stringify({action:"restore",passphrase:"synthetic test backup phrase long"})}))).status).toBe(403);}
  const exported=await exportCase(req(session),{params:Promise.resolve({id:demoInvestigation.id})});expect(exported.status).toBe(200);
  expect((await getBackup(req(adminSession))).status).toBe(405);
  const backupResponse=await postBackup(req(adminSession,"POST"));expect(backupResponse.status).toBe(200);expect((await backupResponse.json()).backup.format).toBe("causal-proof-encrypted-backup");
 }));
});

describe("server-owned login budget",()=>{
 it("keeps a single bounded account budget regardless of untrusted proxy metadata and name normalization",async()=>isolated(async(security)=>{
  const stored=await hashPassword("known synthetic account password");
  security.createUser({username:"bounded.user",displayName:"Bounded",role:"investigator",passwordHash:stored});
  for(let i=0;i<6;i++){
   const response=await login(new Request("http://localhost/api/auth/login",{method:"POST",headers:{"content-type":"application/json","x-forwarded-for":`192.0.2.${i+1}`,"x-real-ip":`198.51.100.${i+1}`},body:JSON.stringify({username:i%2?" BOUNDED.USER ":"bounded.user",password:"incorrect synthetic fixture"})}));
   expect(response.status).toBe(i===5?429:401);
  }
  expect((security.rawForTests().prepare("SELECT COUNT(*) AS n FROM login_rate_limits").get() as {n:number}).n).toBe(1);
 }));
 it("uses a single bounded unknown-account bucket",async()=>isolated(async(security)=>{
  for(let i=0;i<6;i++){
   const response=await login(new Request("http://localhost/api/auth/login",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({username:`unknown.fixture${i}`,password:"synthetic fixture"})}));
   expect(response.status).toBe(i===5?429:401);
  }
  expect((security.rawForTests().prepare("SELECT COUNT(*) AS n FROM login_rate_limits").get() as {n:number}).n).toBe(1);
 }));
});
