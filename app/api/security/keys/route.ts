import { NextResponse } from "next/server";
import { AuthError, closeAuth, requireAuth, requireCsrf, requirePermission } from "@/lib/security/auth";
import { defaultKeyDirectory, LocalFileKeyProvider } from "@/lib/security/keys";
import { configuredManagedTransit, managedTransitEnabled, registerManagedKey } from "@/lib/security/transit-checkpoint";

import { readCheckpointRequest } from "@/lib/security/transit-request";

export const runtime = "nodejs";

export async function GET(request: Request) {
  let auth = null;
  try {
    auth = await requireAuth(request); requirePermission(auth,"security.manage_keys");
    return NextResponse.json({ keys:auth.security.listKeys(),signingMode:managedTransitEnabled()?"managed_transit":"local_file" });
  } catch(error) {
    return NextResponse.json({error:error instanceof Error?error.message:"Unable to list trusted keys."},{status:error instanceof AuthError?error.status:400});
  } finally { closeAuth(auth); }
}

export async function POST(request:Request) {
  let auth=null;
  try {
    auth=await requireAuth(request); requireCsrf(request,auth);requirePermission(auth,"security.manage_keys");
    const body=await readCheckpointRequest(request,true);
    if(managedTransitEnabled()) {
      // Invalid explicit configuration must fail closed; never instantiate local PEM provider.
      const config=configuredManagedTransit();
      if(!config)throw new Error("Managed transit configuration unavailable.");
      if(!body||typeof body!=="object"||Object.keys(body).join(",")!=="action"||body.action!=="register_managed")throw new AuthError("Managed signing mode: operator-managed rotation only. Explicitly register the pinned managed public key.",409);
      const key=registerManagedKey(auth.security,auth.user.id,config);
      return NextResponse.json({key,signingMode:"managed_transit"},{status:201});
    }
    const key=new LocalFileKeyProvider(defaultKeyDirectory()).rotate(auth.security,auth.user.id,body.replacedKeyId?String(body.replacedKeyId):undefined);
    return NextResponse.json({key,signingMode:"local_file"},{status:201});
  }catch(error){
    return NextResponse.json({error:error instanceof Error?error.message:"Key rotation rejected."},{status:error instanceof AuthError?error.status:400});
  }finally{closeAuth(auth);}
}
