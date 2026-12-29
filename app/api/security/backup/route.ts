import path from "node:path";
import { NextResponse } from "next/server";
import { AuthError, closeAuth, enforceRequestSize, requireAuth, requireCsrf, requirePermission } from "@/lib/security/auth";
import { createEncryptedBackup, restoreEncryptedBackup } from "@/lib/security/backup";
import { openInvestigationRepository } from "@/lib/persistence/sqlite";

export const runtime = "nodejs";
const NO_STORE={"cache-control":"no-store"};
const MAX_BODY=20_000_000;
export async function GET(request:Request){
 let auth=null;
 try {auth=requireAuth(request);requirePermission(auth,"backup.manage");return NextResponse.json({error:"Backup creation requires an explicit CSRF-protected POST."},{status:405,headers:{...NO_STORE,allow:"POST"}});}
 catch(error){return NextResponse.json({error:error instanceof AuthError?error.message:"Backup access rejected."},{status:error instanceof AuthError?error.status:400,headers:NO_STORE});}
 finally{closeAuth(auth);}
}
async function boundedBody(request:Request):Promise<Record<string,unknown>>{
 if(!/^application\/json(?:;|$)/i.test(request.headers.get("content-type")??"")||!request.body)throw new AuthError("Backup JSON required.",415);
 const reader=request.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});let bytes=0,text="";
 try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>MAX_BODY){await reader.cancel();throw new AuthError("Request is too large",413);}text+=decoder.decode(value,{stream:true});}text+=decoder.decode();const payload=JSON.parse(text);if(!payload||typeof payload!=="object"||Array.isArray(payload))throw new Error();return payload;}catch(error){if(error instanceof AuthError)throw error;throw new Error("Invalid backup request.");}finally{reader.releaseLock();}
}
export async function POST(request:Request){
 const repo=openInvestigationRepository();let auth=null;
 try{
  enforceRequestSize(request,MAX_BODY);auth=requireAuth(request);requireCsrf(request,auth);requirePermission(auth,"backup.manage");
  const body=await boundedBody(request);
  if(typeof body.passphrase!=="string")throw new Error("Operator passphrase required.");
  if(body.action==="create" && Object.keys(body).every((key)=>["action","passphrase"].includes(key))){
   const backup=await createEncryptedBackup(repo.filename,body.passphrase);
   auth.security.appendSecurity("backup.created",auth.user.id,null,{format:backup.format,schemaVersion:backup.schemaVersion});
   return NextResponse.json({backup},{headers:NO_STORE});
  }
  if(body.action!=="restore"||!body.backup||Object.keys(body).some((key)=>!["action","backup","passphrase"].includes(key)))throw new Error("Explicit backup create or restore action required.");
  const target=process.env.CAUSAL_PROOF_RESTORE_PATH;
  if(!target||path.resolve(target)===path.resolve(repo.filename))throw new Error("Configure a separate clean restore target.");
  auth.security.appendSecurity("backup.restore.attempt",auth.user.id,null,{separateTarget:true});
  const result=restoreEncryptedBackup(body.backup as Parameters<typeof restoreEncryptedBackup>[0],body.passphrase,target);
  auth.security.appendSecurity("backup.restore.completed",auth.user.id,null,{caseCount:result.investigationIds.length,schemaVersion:result.schemaVersion});
  return NextResponse.json({result,note:"Active database is unchanged. Restored sessions were revoked; explicitly verify external anchors and choose the restored database before restart."},{headers:NO_STORE});
 }catch(error){return NextResponse.json({error:error instanceof AuthError?error.message:"Backup action rejected; verify passphrase, format, integrity and the separate configured target."},{status:error instanceof AuthError?error.status:400,headers:NO_STORE});}
 finally{closeAuth(auth);repo.close();}
}
