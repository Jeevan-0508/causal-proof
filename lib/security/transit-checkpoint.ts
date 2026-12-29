import fs from "node:fs";
import path from "node:path";
import https from "node:https";
import { createPublicKey, verify } from "node:crypto";
import { hashCanonical } from "../domain/canonical";
import type { SecurityStore } from "./store";
import type { TrustedKey } from "./types";

/** Local pilot: one fixed non-exportable Transit key, version-specific public pin. */
export type ManagedTransitConfig = Readonly<{
  mode:"openbao-transit-v1"; url:string; caPath:string; tokenPath:string;
  keyVersion:number; keyId:string; publicKey:string;
}>;
export type CheckpointManifest = Readonly<{
  investigationId:string; eventCount:number; ledgerHeadHash:string;
  checkpointSequence:number; schemaVersion:number; createdAt:string; keyId:string; algorithm:"Ed25519";
}>;
const KEY_NAME="causal-proof-checkpoint";
const CONFIG_ENV="CAUSAL_PROOF_MANAGED_TRANSIT_CONFIG";
const fail=():never=>{throw new Error("Managed checkpoint signing unavailable or rejected.");};
const exact=(value:unknown,keys:string[]):value is Record<string,unknown>=>Boolean(value&&typeof value==="object"&&!Array.isArray(value)&&Object.keys(value).sort().join(",")===[...keys].sort().join(","));
function pinnedKey(encoded:string) {
  try {
    const bytes=Buffer.from(encoded,"base64url");
    const key=createPublicKey({key:bytes,type:"spki",format:"der"});
    if(key.asymmetricKeyType!=="ed25519"||key.export({type:"spki",format:"der"}).toString("base64url")!==encoded)fail();
    return key;
  }catch{return fail();}
}
export function parseManagedTransitConfig(input:unknown):ManagedTransitConfig {
  if(!exact(input,["mode","url","caPath","tokenPath","keyVersion","keyId","publicKey"])||
     input.mode!=="openbao-transit-v1"||typeof input.url!=="string"||!/^https:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(input.url)||Number(input.url.split(":").at(-1))>65535||
     !Number.isSafeInteger(input.keyVersion)||Number(input.keyVersion)<1||Number(input.keyVersion)>2147483647||
     input.keyId!==`transit-checkpoint-v${input.keyVersion}`||
     typeof input.caPath!=="string"||typeof input.tokenPath!=="string"||!path.isAbsolute(input.caPath)||!path.isAbsolute(input.tokenPath)||input.caPath===input.tokenPath||
     typeof input.publicKey!=="string"||input.publicKey.length>128)fail();
  const config=input as ManagedTransitConfig;
  pinnedKey(config.publicKey);
  return Object.freeze({...config});
}
export function managedTransitEnabled():boolean { return Object.hasOwn(process.env,CONFIG_ENV); }
/** Require Linux ownership/mode and no symlinks in path or leaf. Never disclose credential contents. */
export function readManagedFile(filename:string,max:number):Buffer {
  try {
    if(process.platform!=="linux"||!process.getuid||process.getuid()===0||!path.isAbsolute(filename)||path.resolve(filename)!==filename||fs.realpathSync(filename)!==filename)fail();
    const dir=fs.lstatSync(path.dirname(filename)), uid=process.getuid?.();
    if(!dir.isDirectory()||dir.isSymbolicLink()||dir.uid!==uid||(dir.mode&0o077)!==0)fail();
    const fd=fs.openSync(filename,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
    try {
      const before=fs.fstatSync(fd);
      if(!before.isFile()||before.uid!==uid||(before.mode&0o077)!==0||before.nlink!==1||before.size<1||before.size>max)fail();
      const bytes=Buffer.alloc(before.size);let offset=0;
      while(offset<bytes.length){const size=fs.readSync(fd,bytes,offset,bytes.length-offset,null);if(size<1)fail();offset+=size;}
      const after=fs.fstatSync(fd);
      if(before.size!==after.size||before.ctimeMs!==after.ctimeMs||before.mtimeMs!==after.mtimeMs||before.ino!==after.ino||before.dev!==after.dev)fail();
      return bytes;
    }finally{fs.closeSync(fd);}
  }catch{return fail();}
}
export function configuredManagedTransit():ManagedTransitConfig|null {
  if(!managedTransitEnabled())return null;
  try {
    const filename=process.env[CONFIG_ENV];
    if(!filename)fail();
    return parseManagedTransitConfig(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(readManagedFile(filename!,16_384))));
  }catch{return fail();}
}
function pubPem(config:ManagedTransitConfig):string{return pinnedKey(config.publicKey).export({format:"pem",type:"spki"}).toString();}
export function requireManagedKey(security:SecurityStore,config:ManagedTransitConfig,at:string):TrustedKey {
  const validated=parseManagedTransitConfig(config);
  const key=security.getKey(validated.keyId);
  if(!key||key.status!=="active"||key.algorithm!=="Ed25519"||!Number.isFinite(Date.parse(at))||!Number.isFinite(Date.parse(key.validFrom))||Date.parse(key.validFrom)>Date.parse(at))return fail();
  try {
    if(createPublicKey(key.publicKeyPem).export({type:"spki",format:"der"}).toString("base64url")!==validated.publicKey)fail();
  }catch{return fail();}
  return key;
}
/** Explicit operator config establishes the pin; registration never creates or rotates provider keys. */
export function registerManagedKey(security:SecurityStore,actorUserId:string,config:ManagedTransitConfig,now=new Date().toISOString()):TrustedKey {
  const c=parseManagedTransitConfig(config);
  if(!Number.isFinite(Date.parse(now)))fail();
  return security.transaction(()=>{
    const existing=security.getKey(c.keyId);
    if(existing)return requireManagedKey(security,c,now);
    const key:TrustedKey={keyId:c.keyId,algorithm:"Ed25519",publicKeyPem:pubPem(c),status:"active",validFrom:now,revokedAt:null,replacedBy:null,createdAt:now};
    security.registerKey(key,actorUserId);
    security.appendSecurity("key.managed.registered",actorUserId,null,{keyId:key.keyId,provider:c.mode,keyVersion:c.keyVersion},now);
    return key;
  });
}
function validateManifest(config:ManagedTransitConfig,input:unknown):CheckpointManifest {
  if(!exact(input,["investigationId","eventCount","ledgerHeadHash","checkpointSequence","schemaVersion","createdAt","keyId","algorithm"])||
    typeof input.investigationId!=="string"||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(input.investigationId)||
    !Number.isSafeInteger(input.eventCount)||Number(input.eventCount)<1||input.checkpointSequence!==input.eventCount||
    typeof input.ledgerHeadHash!=="string"||!/^sha256:[a-f0-9]{64}$/.test(input.ledgerHeadHash)||
    !Number.isSafeInteger(input.schemaVersion)||Number(input.schemaVersion)<1||
    typeof input.createdAt!=="string"||!Number.isFinite(Date.parse(input.createdAt))||input.keyId!==config.keyId||input.algorithm!=="Ed25519")return fail();
  return input as CheckpointManifest;
}
export function validateManagedSignature(config:ManagedTransitConfig,bytes:Buffer,response:unknown):string {
  try {
    const c=parseManagedTransitConfig(config);const prefix=`vault:v${c.keyVersion}:`;
    if(typeof response!=="string"||!response.startsWith(prefix))return fail();
    const value=response.slice(prefix.length),signature=Buffer.from(value,"base64");
    if(signature.length!==64||signature.toString("base64")!==value||!verify(null,bytes,pinnedKey(c.publicKey),signature))fail();
    return value;
  }catch{return fail();}
}
/** Fixed route and exact manifest type; no arbitrary signing API or local key fallback. */
export async function signManagedCheckpoint(config:ManagedTransitConfig,manifest:CheckpointManifest):Promise<string> {
  const c=parseManagedTransitConfig(config);
  const m=validateManifest(c,manifest);
  try {
    const ca=readManagedFile(c.caPath,64_000);
    const raw=readManagedFile(c.tokenPath,1024), token=new TextDecoder("utf-8",{fatal:true}).decode(raw).replace(/\n$/,"");
    if(!/^[A-Za-z0-9._-]{8,512}$/.test(token)||(!raw.equals(Buffer.from(token))&&!raw.equals(Buffer.from(token+"\n"))))fail();
    const bytes=Buffer.from(hashCanonical(m),"utf8");
    const body=Buffer.from(JSON.stringify({input:bytes.toString("base64"),key_version:c.keyVersion,prehashed:false}));
    const response=await new Promise<unknown>((resolve,reject)=>{
      let done=false;
      const finish=(error:boolean,value?:unknown)=>{if(done)return;done=true;clearTimeout(timer);error?reject(new Error("Managed checkpoint signing unavailable.")):resolve(value);};
      const req=https.request(c.url+"/v1/transit/sign/"+KEY_NAME,{method:"POST",ca,minVersion:"TLSv1.3",rejectUnauthorized:true,agent:false,headers:{"X-Vault-Token":token,"Content-Type":"application/json","Content-Length":body.length,Accept:"application/json"}},res=>{
        if(res.statusCode!==200||!/^application\/json(?:\s*;|$)/i.test(String(res.headers["content-type"]??""))){res.destroy();finish(true);return;}
        let size=0;const chunks:Buffer[]=[];
        res.on("data",chunk=>{size+=chunk.length;if(size>8192){res.destroy();finish(true);}else chunks.push(chunk);});
        res.on("error",()=>finish(true));res.on("aborted",()=>finish(true));
        res.on("end",()=>{try{finish(false,JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks)))?.data?.signature);}catch{finish(true);}});
      });
      const timer=setTimeout(()=>{req.destroy();finish(true);},5000);
      req.on("error",()=>finish(true));req.end(body);
    });
    return validateManagedSignature(c,bytes,response);
  }catch{return fail();}
}
