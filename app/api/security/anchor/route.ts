import { NextResponse } from "next/server";
import { AuthError, closeAuth, requireAuth, requireCsrf, requirePermission } from "@/lib/security/auth";
import { createCheckpoint, createManagedCheckpoint, configuredAnchorStore, verifyAgainstAnchor } from "@/lib/security/anchors";
import { defaultKeyDirectory, LocalFileKeyProvider } from "@/lib/security/keys";
import { configuredManagedTransit, managedTransitEnabled } from "@/lib/security/transit-checkpoint";
import { openInvestigationRepository } from "@/lib/persistence/sqlite";

import { readCheckpointRequest } from "@/lib/security/transit-request";

export const runtime = "nodejs";

export async function GET(request:Request){
  const repo=openInvestigationRepository();let auth=null;
  try {
    const id=new URL(request.url).searchParams.get("investigationId")??"";
    auth=await requireAuth(request);requirePermission(auth,"integrity.verify",id);
    return NextResponse.json(verifyAgainstAnchor(repo,auth.security,id,configuredAnchorStore(repo.filename)));
  }catch(error){
    return NextResponse.json({error:error instanceof Error?error.message:"Unable to verify anchor."},{status:error instanceof AuthError?error.status:400});
  }finally{closeAuth(auth);repo.close();}
}

export async function POST(request:Request){
  const repo=openInvestigationRepository();let auth=null;
  try{
    auth=await requireAuth(request);requireCsrf(request,auth);
    const body=await readCheckpointRequest(request);const id=String(body.investigationId??"");
    requirePermission(auth,"anchor.publish",id);
    const managed=managedTransitEnabled(),config=managed?configuredManagedTransit():null;
    if(managed&&(!config||typeof body.investigationId!=="string"||Object.keys(body).join(",")!=="investigationId"))throw new Error("Managed signing accepts only a checkpoint investigation identity.");
    const store=configuredAnchorStore(repo.filename);
    if(!store)throw new Error("CAUSAL_PROOF_ANCHOR_DIR must point to a separate protected directory.");
    let checkpoint;
    if(config){
      const initialUser=auth.user.id,initialSession=auth.session.id;
      checkpoint=await createManagedCheckpoint(repo,auth.security,id,initialUser,store,config,undefined,undefined,async()=>{
        const current=await requireAuth(request);
        try{requireCsrf(request,current);requirePermission(current,"anchor.publish",id);if(current.user.id!==initialUser||current.session.id!==initialSession)throw new AuthError("Checkpoint authorization changed.",403);}finally{closeAuth(current);}
      });
    }else{
      const active=auth.security.listKeys().find(key=>key.status==="active"&&!key.keyId.startsWith("transit-checkpoint-v"));
      if(!active)throw new Error("Rotate an Ed25519 local key before publishing a checkpoint.");
      checkpoint=createCheckpoint(repo,auth.security,id,auth.user.id,new LocalFileKeyProvider(defaultKeyDirectory()),store,active.keyId);
    }
    return NextResponse.json({checkpoint,verification:verifyAgainstAnchor(repo,auth.security,id,store)},{status:201});
  }catch(error){
    return NextResponse.json({error:error instanceof Error?error.message:"Anchor publication rejected."},{status:error instanceof AuthError?error.status:400});
  }finally{closeAuth(auth);repo.close();}
}
