/** Isolated production-build acceptance on Linux. No existing workspace, user
 * data, provider secrets, remote service or public listener is used. */
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { createHash,randomBytes } from "node:crypto";
import { createServer } from "node:net";
import { spawn,spawnSync } from "node:child_process";
import assert from "node:assert/strict";

if(process.platform!=="linux"){console.error("The isolated process-group smoke is Linux-only; use the documented Windows browser suite separately.");process.exit(2);}
const root=fs.mkdtempSync(path.join(tmpdir(),"causal-proof-release-smoke-"));fs.chmodSync(root,0o700);
const folders=Object.fromEntries(["data","keys","anchors","recovery"].map(name=>{const target=path.join(root,name);fs.mkdirSync(target,{mode:0o700});return [name,target];}));
const random=()=>randomBytes(32).toString("base64url");
const bootstrap=random(),password=random(),username="synthetic-release-admin";
const env={...process.env,CAUSAL_PROOF_DB_PATH:path.join(folders.data,"case.sqlite"),CAUSAL_PROOF_KEY_DIR:folders.keys,CAUSAL_PROOF_ANCHOR_DIR:folders.anchors,CAUSAL_PROOF_RESTORE_PATH:path.join(folders.recovery,"restored.sqlite"),CAUSAL_PROOF_BOOTSTRAP_TOKEN:bootstrap,CAUSAL_PROOF_DEMO_MODE:"false",NEXT_TELEMETRY_DISABLED:"1"};
delete env.CAUSAL_PROOF_MANAGED_TRANSIT_CONFIG;delete env.CAUSAL_PROOF_OIDC_CONFIG;
const listener=createServer();await new Promise((resolve,reject)=>{listener.once("error",reject);listener.listen(0,"127.0.0.1",resolve);});const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));env.CAUSAL_PROOF_PORT=String(port);
const origin=`http://127.0.0.1:${port}`;
let child,cookie="",csrf="",checks=0;
const pause=(ms)=>new Promise(resolve=>setTimeout(resolve,ms));
async function call(route,{method="GET",body,headers={},status=200,authenticated=true}={}){
 const h={...headers,...(authenticated&&cookie?{cookie}:{}),...(authenticated&&csrf&&method!=="GET"?{"x-csrf-token":csrf}:{}),...(body===undefined?{}:{"content-type":"application/json"})};
 const response=await fetch(origin+route,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(10000)});
 assert.equal(response.status,status,`${method} ${route} returned ${response.status}, expected ${status}`);checks++;
 const data=await response.json();return {response,data};
}
try{
 child=spawn(process.execPath,["scripts/start-local.mjs"],{env,detached:true,stdio:["ignore","pipe","pipe"]});
 let ready=false;let lines="";
 const capture=(part)=>{lines=(lines+part.toString()).slice(-8000);if(/Ready in|Ready on|started server/i.test(lines))ready=true;};
 child.stdout.on("data",capture);child.stderr.on("data",capture);
 for(let i=0;i<100&&!ready;i++){if(child.exitCode!==null)throw new Error("Local server exited before readiness.");await pause(150);}
 assert(ready,"Private loopback server did not become ready.");
 await call("/api/investigations",{status:401,authenticated:false});
 await call("/api/auth/oidc",{method:"POST",status:404,authenticated:false});
 await call("/api/auth/bootstrap",{method:"POST",body:{username,displayName:"Synthetic release operator",password},headers:{"x-bootstrap-token":bootstrap},status:201});
 const login=await call("/api/auth/login",{method:"POST",body:{username,password}});
 cookie=login.response.headers.getSetCookie().map(value=>value.split(";")[0]).join("; ");csrf=login.data.csrfToken;assert(cookie&&csrf);
 const id="INV-RELEASE-SMOKE";
 const event={id:"synthetic-event",kind:"observation",occurredAt:"2026-04-08T08:00:00Z",ingestedAt:"2026-04-08T09:00:00Z",actorId:"synthetic-operator",accountId:"synthetic-service",summary:"Synthetic service observation",sourceRef:"fixture://smoke",attributes:{}};
 await call("/api/investigations",{method:"POST",status:201,body:{investigation:{id,title:"Synthetic release verification",status:"open",currency:"EUR",events:[event],evidence:[],causalNodes:[],causalEdges:[],controls:[]}}});
 const bytes=Buffer.from("\uFEFFtime,event\r\n08:00,synthetic service observation\r\n","utf8");
 const rawHash=`sha256:${createHash("sha256").update(bytes).digest("hex")}`;
 const evidence=await call(`/api/investigations/${id}/evidence`,{method:"POST",status:201,body:{type:"reported_claim",title:"Synthetic retained file",source:"fixture://smoke-file",observedAt:event.occurredAt,rationale:"Synthetic byte-custody proof",attachment:{filename:"smoke.csv",mediaType:"text/csv",base64:bytes.toString("base64")},contradictsEvidenceIds:[]}});
 assert.equal(evidence.data.investigation.evidence[0].originalPayload.rawByteHash,rawHash);assert.equal(evidence.data.investigation.evidence[0].originalPayload.rawBytesBase64,bytes.toString("base64"));
 const report=await call(`/api/investigations/${id}/report`);assert.equal(report.data.evidence[0].originalPayload.rawByteHash,rawHash);
 const key=await call("/api/security/keys",{method:"POST",status:201,body:{}});assert.equal(key.data.signingMode,"local_file");
 const anchor=await call("/api/security/anchor",{method:"POST",status:201,body:{investigationId:id}});assert.equal(anchor.data.verification.valid,true);
 const pack=await call(`/api/investigations/${id}/package`);assert.equal(pack.data.investigation.evidence[0].originalPayload.rawByteHash,rawHash);
 for(const [name,value] of [["package.json",JSON.stringify(pack.data)],["checkpoint.json",JSON.stringify(anchor.data.checkpoint)],["public.pem",key.data.key.publicKeyPem]])fs.writeFileSync(path.join(root,name),value,{mode:0o600,flag:"wx"});
 const verified=spawnSync(process.execPath,["scripts/verify-package.mjs",path.join(root,"package.json"),"--checkpoint",path.join(root,"checkpoint.json"),"--public-key",path.join(root,"public.pem")],{encoding:"utf8",timeout:10000});
 assert.equal(verified.status,0,"Actual package CLI refused release smoke fixture.");const proof=JSON.parse(verified.stdout);assert.equal(proof.trust,"trusted_checkpoint_prefix");assert(proof.anchoredCount>0&&proof.unanchoredCount>0);checks++;
 const phrase=random();
 const backup=await call("/api/security/backup",{method:"POST",body:{action:"create",passphrase:phrase}});assert.equal(backup.data.backup.version,2);
 const recovery=await call("/api/security/backup",{method:"POST",body:{action:"restore",backup:backup.data.backup,passphrase:phrase}});assert(recovery.data.result.investigationIds.includes(id));assert(fs.existsSync(env.CAUSAL_PROOF_RESTORE_PATH));assert(fs.existsSync(env.CAUSAL_PROOF_DB_PATH));
 await call(`/api/investigations/${id}/integrity`);
 console.log(JSON.stringify({status:"PASS",checks,scope:"isolated production-build loopback HTTP; synthetic authentication, file custody, current report, local checkpoint and portable verifier, backup/restore"}));
}catch(error){console.error(`Local deployment smoke FAILED: ${error.message}`);process.exitCode=1;}
finally{
 if(child?.pid){try{process.kill(-child.pid,"SIGTERM");}catch{}for(let i=0;i<40&&child.exitCode===null;i++)await pause(100);try{process.kill(-child.pid,"SIGKILL");}catch{}}
 // Ensure the exact disposable port no longer serves. Do not retain secrets or DB.
 try{await fetch(origin+"/api/auth/me",{signal:AbortSignal.timeout(1000)});console.error("Disposable server still responds after shutdown.");process.exitCode=1;}catch{}
 fs.rmSync(root,{recursive:true,force:true});
}
