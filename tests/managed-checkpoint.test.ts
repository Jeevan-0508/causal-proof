import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it } from "vitest";
import { demoInvestigation } from "../lib/domain/demo";
import { hashCanonical } from "../lib/domain/canonical";
import { openInvestigationRepository } from "../lib/persistence/sqlite";
import { openSecurityStore } from "../lib/security/store";
import { FileAnchorStore, createManagedCheckpoint, verifyAgainstAnchor } from "../lib/security/anchors";
import { parseManagedTransitConfig, registerManagedKey, validateManagedSignature, type ManagedTransitConfig } from "../lib/security/transit-checkpoint";

const linux=process.platform==="linux";
const now="2026-05-01T12:00:00.000Z";
function seed() {
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"causal-managed-"));
 const db=path.join(root,"db","investigation.sqlite");
 const repo=openInvestigationRepository({filename:db,now:()=>now});const security=openSecurityStore({filename:db,now:()=>now});
 const user=security.createUser({username:"admin.user",displayName:"Admin",role:"administrator",passwordHash:"synthetic-unused"});repo.createInvestigation(structuredClone(demoInvestigation),user.id);
 const pair=generateKeyPairSync("ed25519");const privateDir=path.join(root,"private");fs.mkdirSync(privateDir,{mode:0o700});
 const tokenPath=path.join(privateDir,"token"),caPath=path.join(privateDir,"ca.pem");fs.writeFileSync(tokenPath,"synthetic-scoped-token\n",{mode:0o600});fs.writeFileSync(caPath,"fixture",{mode:0o600});
 const config:ManagedTransitConfig={mode:"openbao-transit-v1",url:"https://127.0.0.1:12345",caPath,tokenPath,keyVersion:1,keyId:"transit-checkpoint-v1",publicKey:pair.publicKey.export({format:"der",type:"spki"}).toString("base64url")};
 const anchors=new FileAnchorStore(path.join(root,"anchors"),db);
 return {root,repo,security,user,pair,config,anchors,clean(){security.close();repo.close();fs.rmSync(root,{recursive:true,force:true});}};
}
describe("managed checkpoint boundary",()=>{
 it("rejects arbitrary endpoints, paths, versions, unknown options and key types",()=>{
  const s=seed();try{
   expect(parseManagedTransitConfig(s.config)).toEqual(s.config);
   for(const patch of [{url:"https://example.test:1234"},{url:"https://127.0.0.1:1/v1/transit/sign/other"},{url:"http://127.0.0.1:1"},{keyId:"local-key"},{keyVersion:2},{tokenPath:"relative"},{extra:"bad"},{publicKey:"wrong"}]) expect(()=>parseManagedTransitConfig({...s.config,...patch})).toThrow();
  }finally{s.clean();}
 });
 it("registers only a pinned public key, and denies a revoked key",()=>{
  const s=seed();try{
   const key=registerManagedKey(s.security,s.user.id,s.config,now);
   expect(key.keyId).toBe(s.config.keyId);
   expect(key.publicKeyPem).toContain("BEGIN PUBLIC KEY");
   expect(registerManagedKey(s.security,s.user.id,s.config,now)).toEqual(key);
   s.security.revokeKey(key.keyId,null,s.user.id);
   expect(()=>registerManagedKey(s.security,s.user.id,s.config,now)).toThrow();
  }finally{s.clean();}
 });
 it("validates exact signature prefix/version and rejects wrong bytes",()=>{
  const s=seed();try{
   const bytes=Buffer.from("exact bytes");const raw=sign(null,bytes,s.pair.privateKey).toString("base64");
   expect(validateManagedSignature(s.config,bytes,`vault:v1:${raw}`)).toBe(raw);
   for(const signature of [`vault:v2:${raw}`,raw,`vault:v1:${Buffer.alloc(64).toString("base64")}`])expect(()=>validateManagedSignature(s.config,bytes,signature)).toThrow();
   expect(()=>validateManagedSignature(s.config,Buffer.from("altered"),`vault:v1:${raw}`)).toThrow();
  }finally{s.clean();}
 });
 it("publishes only a verified exact manifest and checks the signed prefix", async()=>{
  const s=seed();try{
   registerManagedKey(s.security,s.user.id,s.config,now);
   const ck=await createManagedCheckpoint(s.repo,s.security,demoInvestigation.id,s.user.id,s.anchors,s.config,async manifest=>sign(null,Buffer.from(hashCanonical(manifest)),s.pair.privateKey).toString("base64"),now);
   expect(ck.keyId).toBe(s.config.keyId);expect(verifyAgainstAnchor(s.repo,s.security,demoInvestigation.id,s.anchors).valid).toBe(true);
   expect(fs.readdirSync(s.anchors.directory)).toHaveLength(1);
  }finally{s.clean();}
 });
 it("rejects invalid signatures, revoked key, and modified ledger after await without publication", async()=>{
  for(const mode of ["bad-signature","revoked","changed-prefix","provider-error","disabled-actor"]){
   const s=seed();try{
    registerManagedKey(s.security,s.user.id,s.config,now);
    await expect(createManagedCheckpoint(s.repo,s.security,demoInvestigation.id,s.user.id,s.anchors,s.config,async manifest=>{
     if(mode==="provider-error")throw Error("unavailable");
     if(mode==="revoked")s.security.revokeKey(s.config.keyId,null,s.user.id);
     if(mode==="disabled-actor")s.security.setUserDisabled(s.user.id,true,s.user.id);
     if(mode==="changed-prefix")s.repo.rawForTests().prepare("UPDATE audit_events SET payload_json=? WHERE investigation_id=? AND sequence=1").run('{"changed":true}',demoInvestigation.id);
     if(mode==="bad-signature")return Buffer.alloc(64).toString("base64");
     return sign(null,Buffer.from(hashCanonical(manifest)),s.pair.privateKey).toString("base64");
    },now)).rejects.toThrow();
    expect(fs.readdirSync(s.anchors.directory)).toEqual([]);expect(s.security.listCheckpoints(demoInvestigation.id)).toEqual([]);
   }finally{s.clean();}
  }
 });
});

describe("managed configuration",()=>{
 it.skipIf(!linux)("requires private regular files and fails closed for invalid config",async()=>{
  const {readManagedFile,configuredManagedTransit,managedTransitEnabled}=await import("../lib/security/transit-checkpoint");
  const s=seed();const previous=process.env.CAUSAL_PROOF_MANAGED_TRANSIT_CONFIG;
  try {
   expect(readManagedFile(s.config.tokenPath,1024).toString()).toBe("synthetic-scoped-token\n");
   const filename=path.join(path.dirname(s.config.tokenPath),"config.json");fs.writeFileSync(filename,JSON.stringify(s.config),{mode:0o600});
   process.env.CAUSAL_PROOF_MANAGED_TRANSIT_CONFIG=filename;
   expect(managedTransitEnabled()).toBe(true);expect(configuredManagedTransit()).toEqual(s.config);
   fs.chmodSync(s.config.tokenPath,0o644);expect(()=>readManagedFile(s.config.tokenPath,1024)).toThrow();
   fs.chmodSync(s.config.tokenPath,0o600);
   const link=path.join(path.dirname(filename),"linked");fs.symlinkSync(s.config.tokenPath,link);expect(()=>readManagedFile(link,1024)).toThrow();
   process.env.CAUSAL_PROOF_MANAGED_TRANSIT_CONFIG="";expect(managedTransitEnabled()).toBe(true);expect(()=>configuredManagedTransit()).toThrow();
  }finally{if(previous===undefined)delete process.env.CAUSAL_PROOF_MANAGED_TRANSIT_CONFIG;else process.env.CAUSAL_PROOF_MANAGED_TRANSIT_CONFIG=previous;s.clean();}
 });
 it.skipIf(!linux)("registers pinned key through explicit action; no local key creation or anchor on invalid managed config",async()=>{
  const {POST:keys}=await import("../app/api/security/keys/route");
  const {POST:anchor}=await import("../app/api/security/anchor/route");
  const s=seed();const session=s.security.createSession(s.user.id,4800_000);
  const vars=["CAUSAL_PROOF_MANAGED_TRANSIT_CONFIG","CAUSAL_PROOF_DB_PATH","CAUSAL_PROOF_KEY_DIR","CAUSAL_PROOF_ANCHOR_DIR"] as const;
  const before=Object.fromEntries(vars.map(k=>[k,process.env[k]]));
  try{
   const filename=path.join(path.dirname(s.config.tokenPath),"config.json");fs.writeFileSync(filename,JSON.stringify(s.config),{mode:0o600});
   process.env.CAUSAL_PROOF_MANAGED_TRANSIT_CONFIG=filename;process.env.CAUSAL_PROOF_DB_PATH=s.repo.filename;process.env.CAUSAL_PROOF_KEY_DIR=path.join(s.root,"local-pem");process.env.CAUSAL_PROOF_ANCHOR_DIR=s.anchors.directory;
   const request=(body:unknown)=>new Request("http://localhost/api",{method:"POST",headers:{cookie:`causal_proof_session=${session.token}`,"x-csrf-token":session.csrfToken,"content-type":"application/json"},body:JSON.stringify(body)});
   const ordinary=await keys(request({}));expect(ordinary.status).toBe(409);
   const registered=await keys(request({action:"register_managed"}));expect(registered.status).toBe(201);
   expect(s.security.listKeys()).toHaveLength(1);expect(s.security.listKeys()[0].keyId).toBe(s.config.keyId);expect(fs.existsSync(process.env.CAUSAL_PROOF_KEY_DIR)).toBe(false);
   process.env.CAUSAL_PROOF_MANAGED_TRANSIT_CONFIG="";
   expect((await anchor(request({investigationId:demoInvestigation.id}))).status).not.toBe(201);
   expect((await keys(request({}))).status).not.toBe(201);
   expect(fs.readdirSync(s.anchors.directory)).toEqual([]);expect(fs.existsSync(process.env.CAUSAL_PROOF_KEY_DIR)).toBe(false);
  }finally{for(const k of vars){if(before[k]===undefined)delete process.env[k];else process.env[k]=before[k];}s.clean();}
 });
});

it("refuses to create a new local anchor over an already-corrupted ledger",async()=>{
 const {createCheckpoint}=await import("../lib/security/anchors");
 const {LocalFileKeyProvider}=await import("../lib/security/keys");
 const s=seed();try{
  const provider=new LocalFileKeyProvider(path.join(s.root,"local-pem")),key=provider.rotate(s.security,s.user.id,undefined,now);
  s.repo.rawForTests().prepare("UPDATE audit_events SET payload_json=? WHERE investigation_id=? AND sequence=1").run('{"changed":true}',demoInvestigation.id);
  expect(()=>createCheckpoint(s.repo,s.security,demoInvestigation.id,s.user.id,provider,s.anchors,key.keyId,now)).toThrow();
  expect(fs.readdirSync(s.anchors.directory)).toEqual([]);expect(s.security.listCheckpoints(demoInvestigation.id)).toEqual([]);
 }finally{s.clean();}
});

it("rejects oversized streamed key and anchor bodies even without Content-Length",async()=>{
 const {POST:keys}=await import("../app/api/security/keys/route");
 const {POST:anchor}=await import("../app/api/security/anchor/route");
 const s=seed();const session=s.security.createSession(s.user.id,4800_000);
 const vars=["CAUSAL_PROOF_MANAGED_TRANSIT_CONFIG","CAUSAL_PROOF_DB_PATH","CAUSAL_PROOF_KEY_DIR","CAUSAL_PROOF_ANCHOR_DIR"] as const;
 const before=Object.fromEntries(vars.map(k=>[k,process.env[k]]));
 try{
  delete process.env.CAUSAL_PROOF_MANAGED_TRANSIT_CONFIG;
  process.env.CAUSAL_PROOF_DB_PATH=s.repo.filename;process.env.CAUSAL_PROOF_KEY_DIR=path.join(s.root,"local-pem");process.env.CAUSAL_PROOF_ANCHOR_DIR=s.anchors.directory;
  const request=()=>new Request("http://localhost/api",{method:"POST",headers:{cookie:`causal_proof_session=${session.token}`,"x-csrf-token":session.csrfToken,"content-type":"application/json"},body:JSON.stringify({investigationId:demoInvestigation.id,ignored:"x".repeat(25_000)})});
  expect((await keys(request())).status).toBe(413);
  expect((await anchor(request())).status).toBe(413);
  expect(s.security.listKeys()).toEqual([]);expect(fs.readdirSync(s.anchors.directory)).toEqual([]);
 }finally{for(const k of vars){if(before[k]===undefined)delete process.env[k];else process.env[k]=before[k];}s.clean();}
});
