import { mkdtempSync,rmSync,readFileSync,writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect,test } from "vitest";
import { openInvestigationRepository } from "../lib/persistence/sqlite";
import { openSecurityStore,hashPassword } from "../lib/security/store";
import { demoInvestigation } from "../lib/domain/demo";
import { createEncryptedBackup,decryptBackup,restoreEncryptedBackup } from "../lib/security/backup";
import { GET as getBackup, POST as postBackup } from "../app/api/security/backup/route";
const phrase="synthetic recovery test passphrase";
const now=()=>new Date().toISOString();
async function setup(){
 const dir=mkdtempSync(join(tmpdir(),"causal-recovery-"));const db=join(dir,"original.sqlite");
 const repo=openInvestigationRepository({filename:db,now}),security=openSecurityStore({filename:db,now});
 const user=security.createUser({username:"recovery-admin",displayName:"Recovery Admin",role:"administrator",passwordHash:await hashPassword("synthetic recovery test password")});
 repo.createInvestigation(demoInvestigation,user.id);const session=security.createSession(user.id);
 return {dir,db,repo,security,user,session};
}
test("encrypted backup metadata is authenticated, and old sessions cannot resume after restore",async()=>{
 const s=await setup();
 try{
  const backup=await createEncryptedBackup(s.db,phrase);
  expect(()=>decryptBackup({...backup,createdAt:"2026-01-01T00:00:00Z"},phrase)).toThrow();
  const target=join(s.dir,"restore.sqlite");
  restoreEncryptedBackup(backup,phrase,target);
  const recovered=openSecurityStore({filename:target,now});const repo=openInvestigationRepository({filename:target,now});
  try {expect(recovered.getSessionByToken(s.session.token)).toBeNull();expect(repo.verifyIntegrity(demoInvestigation.id).valid).toBe(true);}finally{repo.close();recovered.close();}
  expect(s.security.getSessionByToken(s.session.token)).not.toBeNull();
 }finally{s.repo.close();s.security.close();rmSync(s.dir,{recursive:true,force:true});}
});
test("backup restore refuses occupied target and preserves its exact bytes",async()=>{
 const s=await setup();
 try{
  const backup=await createEncryptedBackup(s.db,phrase);
  const target=join(s.dir,"occupied.sqlite");writeFileSync(target,"do not replace");
  expect(()=>restoreEncryptedBackup(backup,phrase,target)).toThrow(/clean target/i);
  expect(readFileSync(target,"utf8")).toBe("do not replace");
 }finally{s.repo.close();s.security.close();rmSync(s.dir,{recursive:true,force:true});}
});
test("backup creation is POST with CSRF, never passive GET with header passphrase",async()=>{
 const s=await setup();process.env.CAUSAL_PROOF_DB_PATH=s.db;
 try {
  const cookie=`causal_proof_session=${s.session.token}`;
  const result=await getBackup(new Request("http://localhost/api/security/backup",{headers:{cookie,"x-backup-passphrase":phrase}}));expect(result.status).toBe(405);
  const request=(csrf?:string)=>new Request("http://localhost/api/security/backup",{method:"POST",headers:{cookie,"content-type":"application/json",...(csrf?{"x-csrf-token":csrf}:{})},body:JSON.stringify({action:"create",passphrase:phrase})});
  expect((await postBackup(request())).status).toBe(403);
  const success=await postBackup(request(s.session.csrfToken));expect(success.status).toBe(200);expect(success.headers.get("cache-control")).toContain("no-store");expect((await success.json()).backup.format).toBe("causal-proof-encrypted-backup");
 }finally{delete process.env.CAUSAL_PROOF_DB_PATH;s.repo.close();s.security.close();rmSync(s.dir,{recursive:true,force:true});}
});

test("restore never deletes an independently created target on a publication race",async()=>{
 const s=await setup();
 const fs=await import("node:fs");const {vi}=await import("vitest");
 try{
  const backup=await createEncryptedBackup(s.db,phrase);const target=join(s.dir,"raced.sqlite");
  // Inject the other writer at the exact exclusive-publication boundary.
  const realLink=fs.default.linkSync;
  const injected=vi.spyOn(fs.default,"linkSync").mockImplementation((source,destination)=>{
   if(String(destination)===target)writeFileSync(target,"concurrent owner data",{flag:"wx"});
   return realLink(source,destination);
  });
  try{expect(()=>restoreEncryptedBackup(backup,phrase,target)).toThrow();expect(readFileSync(target,"utf8")).toBe("concurrent owner data");}
  finally{injected.mockRestore();}
 }finally{s.repo.close();s.security.close();rmSync(s.dir,{recursive:true,force:true});}
});
