import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash, createPublicKey, randomBytes } from "node:crypto";
import { spawn, execFile, type ChildProcess } from "node:child_process";
import { promisify } from "node:util";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import https from "node:https";
import { expect,it } from "vitest";
import { openInvestigationRepository } from "../lib/persistence/sqlite";
import { openSecurityStore } from "../lib/security/store";
import { demoInvestigation } from "../lib/domain/demo";
import { verifyCheckpointEnvelope } from "../lib/security/checkpoint-verification";
import { POST as keys } from "../app/api/security/keys/route";
import { POST as publish } from "../app/api/security/anchor/route";

const BINARY_SHA="5c89a3f9548bcde54f33f2c55b7eb378814d100c63a7ce8f332ba9330f9ec04a";
const key="causal-proof-checkpoint",other="causal-proof-other-proof";
const exec=promisify(execFile),delay=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
async function digest(file:string){const hash=createHash("sha256");for await(const chunk of createReadStream(file))hash.update(chunk);return hash.digest("hex");}
async function port(){const s=createServer();await new Promise<void>((resolve,reject)=>{s.once("error",reject);s.listen(0,"127.0.0.1",resolve);});const p=(s.address() as AddressInfo).port;await new Promise<void>(resolve=>s.close(()=>resolve()));return p;}
async function stop(child:ChildProcess|undefined){if(!child||child.exitCode!==null||child.signalCode!==null)return;const done=new Promise(resolve=>child.once("close",resolve));child.kill("SIGTERM");const timer=setTimeout(()=>child.kill("SIGKILL"),3000);await done;clearTimeout(timer);}
function call(url:string,ca:Buffer,token:string,endpoint:string,method="POST",data:unknown={}):Promise<{status:number;body:any}> {
  return new Promise((resolve,reject)=>{
    const bytes=method==="GET"?null:Buffer.from(JSON.stringify(data));
    const req=https.request(url+"/v1/"+endpoint,{method,ca,minVersion:"TLSv1.3",rejectUnauthorized:true,agent:false,headers:{"X-Vault-Token":token,...(bytes?{"Content-Type":"application/json","Content-Length":bytes.length}:{})}},res=>{
      const chunks:Buffer[]=[];let n=0;
      res.on("data",chunk=>{n+=chunk.length;if(n>64_000){req.destroy();reject(Error("oversize provider proof response"));}else chunks.push(chunk);});
      res.on("error",()=>reject(Error("provider proof response interrupted")));
      res.on("end",()=>{try{const raw=Buffer.concat(chunks);resolve({status:res.statusCode??0,body:raw.length?JSON.parse(raw.toString("utf8")):null});}catch{reject(Error("provider proof invalid response"));}});
    });
    req.on("error",()=>reject(Error("provider proof connection unavailable")));req.setTimeout(3000,()=>req.destroy());req.end(bytes??undefined);
  });
}
const bin=process.env.CAUSAL_PROOF_OPENBAO_PROOF_BIN;
it.skipIf(!bin||process.platform!=="linux")("actual pinned OpenBao TLS Transit: restricted key, authentic managed checkpoint API, wrong scope/revocation/outage fail closed",async()=>{
  expect(path.isAbsolute(bin!)).toBe(true);
  expect(await digest(bin!)).toBe(BINARY_SHA);
  expect((await exec(bin!,["version"])).stdout).toMatch(/OpenBao v2\.7\.4\b/);
  const base=await fs.mkdtemp(path.join(os.tmpdir(),"causal-proof-openbao-"));
  const names=["CAUSAL_PROOF_DB_PATH","CAUSAL_PROOF_ANCHOR_DIR","CAUSAL_PROOF_KEY_DIR","CAUSAL_PROOF_MANAGED_TRANSIT_CONFIG"] as const;
  const original=Object.fromEntries(names.map(name=>[name,process.env[name]]));
  let child:ChildProcess|undefined;let repo:ReturnType<typeof openInvestigationRepository>|undefined,security:ReturnType<typeof openSecurityStore>|undefined;
  try{
    const bao=path.join(base,"bao"),tls=path.join(bao,"tls"),privateDir=path.join(base,"private");
    await fs.mkdir(bao,{mode:0o700});await fs.mkdir(tls,{mode:0o700});await fs.mkdir(privateDir,{mode:0o700});
    const p=await port(),url="https://127.0.0.1:"+p,rootToken=randomBytes(32).toString("hex");
    const server=spawn(bin!,["server","-dev-tls","-dev-no-store-token","-dev-listen-address=127.0.0.1:"+p,"-dev-tls-cert-dir="+tls],{cwd:bao,env:{NODE_ENV:"test",PATH:"/usr/bin:/bin",HOME:bao,BAO_DEV_ROOT_TOKEN_ID:rootToken},stdio:["ignore","pipe","pipe"]});
    // Disposable dev startup emits synthetic root material. Never persist or print it.
    child=server;server.stdout?.resume();server.stderr?.resume();
    let ca:Buffer|undefined,ready=false;
    for(let i=0;i<80;i++){try{ca=await fs.readFile(path.join(tls,"vault-ca.pem"));if((await call(url,ca,rootToken,"sys/health","GET")).status===200){ready=true;break;}}catch{}await delay(100);}
    expect(ready).toBe(true);
    const provider=(endpoint:string,method="POST",data:unknown={},token=rootToken)=>call(url,ca!,token,endpoint,method,data);
    expect((await provider("sys/mounts/transit","POST",{type:"transit"})).status).toBe(204);
    for(const name of [key,other])expect((await provider("transit/keys/"+name,"POST",{type:"ed25519",derived:false,exportable:false,allow_plaintext_backup:false,auto_rotate_period:"0s"})).status).toBe(200);
    const meta=await provider("transit/keys/"+key,"GET");
    expect(meta.status).toBe(200);expect(meta.body.data.exportable).toBe(false);expect(meta.body.data.allow_plaintext_backup).toBe(false);expect(meta.body.data.latest_version).toBe(1);
    const publicKey=createPublicKey({key:{kty:"OKP",crv:"Ed25519",x:Buffer.from(meta.body.data.keys["1"].public_key,"base64").toString("base64url")},format:"jwk"});
    const publicPin=publicKey.export({format:"der",type:"spki"}).toString("base64url");
    for(const [name,target] of [["checkpoint-only",key],["wrong-scope",other]]) expect((await provider("sys/policies/acl/"+name,"PUT",{policy:`path "transit/sign/${target}" { capabilities = ["update"] }`})).status).toBe(204);
    const scoped=await provider("auth/token/create","POST",{policies:["checkpoint-only"],no_default_policy:true,ttl:"10m",renewable:false});
    const wrong=await provider("auth/token/create","POST",{policies:["wrong-scope"],no_default_policy:true,ttl:"10m",renewable:false});
    expect(scoped.status).toBe(200);expect(wrong.status).toBe(200);
    const token=scoped.body.auth.client_token,wrongToken=wrong.body.auth.client_token;
    for(const [endpoint,method,data] of [
      ["transit/export/signing-key/"+key,"GET",{}],["transit/backup/"+key,"GET",{}],["transit/keys/"+key,"GET",{}],
      ["transit/keys/"+key+"/rotate","POST",{}],["transit/sign/"+other,"POST",{input:"YQ==",key_version:1}],
    ] as const)expect((await provider(endpoint,method,data,token)).status).toBe(403);
    expect((await provider("transit/sign/"+key,"POST",{input:"YQ==",key_version:1},wrongToken)).status).toBe(403);
    const caPath=path.join(privateDir,"ca.pem"),tokenPath=path.join(privateDir,"token"),filename=path.join(privateDir,"config.json");
    await fs.writeFile(caPath,ca!,{mode:0o600});await fs.writeFile(tokenPath,wrongToken,{mode:0o600});
    await fs.writeFile(filename,JSON.stringify({mode:"openbao-transit-v1",url,caPath,tokenPath,keyVersion:1,keyId:"transit-checkpoint-v1",publicKey:publicPin}),{mode:0o600});
    process.env.CAUSAL_PROOF_DB_PATH=path.join(base,"db","investigation.sqlite");process.env.CAUSAL_PROOF_ANCHOR_DIR=path.join(base,"anchors");process.env.CAUSAL_PROOF_KEY_DIR=path.join(base,"unused-local-pems");process.env.CAUSAL_PROOF_MANAGED_TRANSIT_CONFIG=filename;
    repo=openInvestigationRepository();security=openSecurityStore();
    const admin=security.createUser({username:"admin.proof",displayName:"Synthetic admin",role:"administrator",passwordHash:"synthetic-unused"});
    const auditor=security.createUser({username:"auditor.proof",displayName:"Synthetic auditor",role:"read_only_auditor",passwordHash:"synthetic-unused"});
    repo.createInvestigation(structuredClone(demoInvestigation),admin.id);security.addMembership(demoInvestigation.id,auditor.id,"read_only_auditor",admin.id);
    const adminSession=security.createSession(admin.id),auditorSession=security.createSession(auditor.id);
    const request=(body:unknown,session=adminSession)=>new Request("http://localhost/api",{method:"POST",headers:{cookie:`causal_proof_session=${session.token}`,"x-csrf-token":session.csrfToken,"content-type":"application/json"},body:JSON.stringify(body)});
    const scope={investigationId:demoInvestigation.id};
    expect((await keys(request({action:"register_managed"}))).status).toBe(201);
    const baseline=repo.ledger(demoInvestigation.id).length;
    expect((await publish(request(scope,auditorSession))).status).toBe(403); // local RBAC
    expect((await publish(request(scope))).status).not.toBe(201); // provider scope
    expect(await fs.readdir(process.env.CAUSAL_PROOF_ANCHOR_DIR)).toEqual([]);
    expect(repo.ledger(demoInvestigation.id).length).toBe(baseline);
    await fs.writeFile(tokenPath,token,{mode:0o600});
    const accepted=await publish(request(scope));expect(accepted.status).toBe(201);
    const body=await accepted.json();expect(body.verification.valid).toBe(true);
    expect(body.checkpoint.keyId).toBe("transit-checkpoint-v1");
    expect(verifyCheckpointEnvelope(body.checkpoint,demoInvestigation.id,repo.ledger(demoInvestigation.id),publicKey.export({format:"pem",type:"spki"}).toString()).valid).toBe(true);
    const files=await fs.readdir(process.env.CAUSAL_PROOF_ANCHOR_DIR);expect(files).toHaveLength(1);
    const bytes=await fs.readFile(path.join(process.env.CAUSAL_PROOF_ANCHOR_DIR,files[0]));const count=repo.ledger(demoInvestigation.id).length;
    expect((await provider("auth/token/revoke","POST",{token})).status).toBe(204);
    expect((await publish(request(scope))).status).not.toBe(201);
    await stop(child);
    expect((await publish(request(scope))).status).not.toBe(201);
    expect(await fs.readdir(process.env.CAUSAL_PROOF_ANCHOR_DIR)).toEqual(files);
    expect(await fs.readFile(path.join(process.env.CAUSAL_PROOF_ANCHOR_DIR,files[0]))).toEqual(bytes);
    expect(repo.ledger(demoInvestigation.id).length).toBe(count);expect(security.listCheckpoints(demoInvestigation.id)).toHaveLength(1);
    await expect(fs.access(process.env.CAUSAL_PROOF_KEY_DIR)).rejects.toThrow();
  }finally{
    security?.close();repo?.close();await stop(child);
    for(const name of names){if(original[name]===undefined)delete process.env[name];else process.env[name]=original[name];}
    await fs.rm(base,{recursive:true,force:true});
  }
},30_000);
