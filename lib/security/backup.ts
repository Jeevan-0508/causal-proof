import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { randomBytes, scryptSync, createCipheriv, createDecipheriv } from "node:crypto";
import Database from "better-sqlite3";
import { DATABASE_SCHEMA_VERSION } from "../persistence/schema";
import { InvestigationRepository } from "../persistence/sqlite";
import { openSecurityStore } from "./store";
import { canonicalize } from "../domain/canonical";

export type EncryptedBackup = { format: "causal-proof-encrypted-backup"; version: 1|2; algorithm: "aes-256-gcm"; kdf: "scrypt"; createdAt: string; schemaVersion: number; salt: string; iv: string; authTag: string; ciphertext: string };
const MAX_BYTES=12_000_000;
function requirePassphrase(passphrase: string): void { if (typeof passphrase!=="string"||passphrase.length < 16||passphrase.length>1024) throw new Error("Backup passphrases must contain 16–1024 characters."); }
function metadata(backup:EncryptedBackup){const {format,version,algorithm,kdf,createdAt,schemaVersion,salt,iv}=backup;return {format,version,algorithm,kdf,createdAt,schemaVersion,salt,iv};}
function decode(value:string,max:number,expected?:number):Buffer{
 if(typeof value!=="string"||value.length>Math.ceil(max*4/3)||!/^[A-Za-z0-9_-]+$/.test(value))throw new Error("Invalid backup encoding.");
 const result=Buffer.from(value,"base64url");
 if(result.length>max||(expected!==undefined&&result.length!==expected)||result.toString("base64url")!==value)throw new Error("Invalid backup encoding.");
 return result;
}
function privateDir(parent:string,prefix:string){const dir=fs.mkdtempSync(path.join(parent,prefix));if(process.platform!=="win32")fs.chmodSync(dir,0o700);return dir;}
function validateSqlite(filename:string):number{
 const db=new Database(filename,{readonly:true,fileMustExist:true});
 try {
  const version=Number(db.pragma("user_version",{simple:true}));
  if(!Number.isInteger(version)||version<1||version>DATABASE_SCHEMA_VERSION)throw new Error("Backup schema is not supported.");
  const integrity=db.pragma("integrity_check") as Record<string,unknown>[];
  if(integrity.length!==1||!Object.values(integrity[0]).includes("ok"))throw new Error("SQLite physical consistency check failed.");
  const foreign=db.pragma("foreign_key_check") as unknown[];if(foreign.length)throw new Error("SQLite foreign key consistency check failed.");
  return version;
 }finally{db.close();}
}

/** SQLite online backup API produces a consistent snapshot; no raw live WAL
 * read or checkpoint assumptions. Temporary plaintext remains in private local
 * scratch only and is removed, not promised securely erased. */
export async function createEncryptedBackup(filename:string,passphrase:string,createdAt=new Date().toISOString()):Promise<EncryptedBackup>{
 requirePassphrase(passphrase);
 const dir=privateDir(tmpdir(),"causal-proof-backup-");
 const snapshot=path.join(dir,"snapshot.sqlite");
 try {
  const db=new Database(filename,{readonly:true,fileMustExist:true});
  try {await db.backup(snapshot);}finally{db.close();}
  if(process.platform!=="win32")fs.chmodSync(snapshot,0o600);
  validateSqlite(snapshot);
  let schemaVersion:number;
  const repo=new InvestigationRepository({filename:snapshot});
  try{schemaVersion=repo.schemaVersion();for(const entry of repo.listInvestigations())if(!repo.verifyIntegrity(entry.id).valid)throw new Error("Backup refused: a case failed integrity verification."); const check=repo.rawForTests().pragma("wal_checkpoint(TRUNCATE)") as {busy?:number}[];if(check.some((entry)=>entry.busy))throw new Error("Backup snapshot checkpoint incomplete.");}finally{repo.close();}
  if(fs.statSync(snapshot).size>MAX_BYTES)throw new Error("Backup exceeds local recovery size limit.");
  const bytes=fs.readFileSync(snapshot),salt=randomBytes(16),iv=randomBytes(12);
  const envelope:EncryptedBackup={format:"causal-proof-encrypted-backup",version:2,algorithm:"aes-256-gcm",kdf:"scrypt",createdAt,schemaVersion,salt:salt.toString("base64url"),iv:iv.toString("base64url"),authTag:"",ciphertext:""};
  const key=scryptSync(passphrase,salt,32);
  try{
   const cipher=createCipheriv("aes-256-gcm",key,iv);cipher.setAAD(Buffer.from(canonicalize(metadata(envelope)),"utf8"));
   const ciphertext=Buffer.concat([cipher.update(bytes),cipher.final()]);
   return {...envelope,authTag:cipher.getAuthTag().toString("base64url"),ciphertext:ciphertext.toString("base64url")};
  }finally{key.fill(0);bytes.fill(0);}
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
}

export function decryptBackup(backup:EncryptedBackup,passphrase:string):Buffer{
 requirePassphrase(passphrase);
 if(!backup||backup.format!=="causal-proof-encrypted-backup"||![1,2].includes(backup.version)||backup.algorithm!=="aes-256-gcm"||backup.kdf!=="scrypt"||!Number.isInteger(backup.schemaVersion)||backup.schemaVersion<1||backup.schemaVersion>DATABASE_SCHEMA_VERSION||!Number.isFinite(Date.parse(backup.createdAt)))throw new Error("Unsupported backup format.");
 const salt=decode(backup.salt,16,16),iv=decode(backup.iv,12,12),tag=decode(backup.authTag,16,16),ciphertext=decode(backup.ciphertext,MAX_BYTES);
 const key=scryptSync(passphrase,salt,32);
 try{
  const decipher=createDecipheriv("aes-256-gcm",key,iv);decipher.setAuthTag(tag);
  if(backup.version===2)decipher.setAAD(Buffer.from(canonicalize(metadata(backup)),"utf8"));
  return Buffer.concat([decipher.update(ciphertext),decipher.final()]);
 }finally{key.fill(0);}
}
function inspectPrepared(filename:string,claimedVersion?:number,revokeSessions=false):{schemaVersion:number;investigationIds:string[]}{
 const actualVersion=validateSqlite(filename);
 if(claimedVersion!==undefined&&actualVersion!==claimedVersion)throw new Error("Backup schema metadata differs from the actual recovered database.");
 const repo=new InvestigationRepository({filename});
 try{
  const ids=repo.listInvestigations().map((entry)=>entry.id);
  for(const id of ids)if(!repo.verifyIntegrity(id).valid)throw new Error("Restored investigation failed integrity verification.");
  if(revokeSessions){
   const security=openSecurityStore({filename});
   try {for(const user of security.listUsers())security.revokeAllSessions(user.id,null);}
   finally{security.close();}
  }
  const database=repo.rawForTests();const checkpoint=database.pragma("wal_checkpoint(TRUNCATE)") as {busy?:number}[];
  if(checkpoint.some((result)=>result.busy))throw new Error("Recovery snapshot WAL checkpoint incomplete.");
  return {schemaVersion:repo.schemaVersion(),investigationIds:ids};
 }finally{repo.close();}
}
export function validateRestoredDatabase(bytes:Buffer):{schemaVersion:number;investigationIds:string[]}{
 if(bytes.byteLength>MAX_BYTES)throw new Error("Backup exceeds local recovery size limit.");
 const dir=privateDir(tmpdir(),"causal-proof-restore-validate-");const filename=path.join(dir,"candidate.sqlite");
 try{fs.writeFileSync(filename,bytes,{flag:"wx",mode:0o600});return inspectPrepared(filename);}finally{fs.rmSync(dir,{recursive:true,force:true});}
}
export function restoreEncryptedBackup(backup:EncryptedBackup,passphrase:string,targetFilename:string):{schemaVersion:number;investigationIds:string[]}{
 // Exclusive link is the final publication step. Never remove the operator's
 // named target on failure, even if another process created it meanwhile.
 try{fs.lstatSync(targetFilename);throw new Error("Atomic restore requires a clean target path; refusing to overwrite an existing database.");}catch(error){if((error as NodeJS.ErrnoException).code!=="ENOENT")throw error;}
 const bytes=decryptBackup(backup,passphrase);
 const parent=path.dirname(path.resolve(targetFilename));fs.mkdirSync(parent,{recursive:true});
 const dir=privateDir(parent,".causal-proof-restore-");const prepared=path.join(dir,"candidate.sqlite");
 try{
  fs.writeFileSync(prepared,bytes,{flag:"wx",mode:0o600});
  const result=inspectPrepared(prepared,backup.schemaVersion,true);
  validateSqlite(prepared);
  const fd=fs.openSync(prepared,"r");try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  fs.linkSync(prepared,path.resolve(targetFilename));
  return result;
 }finally{bytes.fill(0);fs.rmSync(dir,{recursive:true,force:true});}
}
