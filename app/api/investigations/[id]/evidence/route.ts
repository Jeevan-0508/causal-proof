import { NextResponse } from "next/server";
import { AuthError, closeAuth, enforceRequestSize, requireAuth, requireCsrf, requirePermission } from "@/lib/security/auth";
import { openInvestigationRepository } from "@/lib/persistence/sqlite";
import { previewIntakePayload } from "@/lib/domain/evidence-intake";
import { assertNoSecrets } from "@/lib/persistence/package";

export const runtime = "nodejs";
const MAX_BODY_BYTES = 160_000;

async function boundedDraft(request: Request): Promise<unknown> {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? "")) throw new AuthError("JSON evidence draft required.", 415);
  if (!request.body) throw new Error("Evidence draft required.");
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8",{fatal:true});let total=0;let text="";
  try {
    while (true) {
      const {done,value}=await reader.read();if(done)break;
      total+=value.byteLength;if(total>MAX_BODY_BYTES){await reader.cancel();throw new AuthError("Request is too large",413);}
      text+=decoder.decode(value,{stream:true});
    }
    text+=decoder.decode();
    try {return JSON.parse(text);} catch {throw new Error("Invalid evidence draft JSON.");}
  } finally {reader.releaseLock();}
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params; const repo = openInvestigationRepository(); let auth = null;
  try {
    enforceRequestSize(request,MAX_BODY_BYTES); auth = requireAuth(request); requireCsrf(request, auth); requirePermission(auth, "evidence.mutate", id);
    if(auth.user.username==="demo-lead" && process.env.CAUSAL_PROOF_DEMO_MODE==="true") throw new AuthError("The synthetic demo identity cannot add ordinary evidence.",403);
    const draft=await boundedDraft(request);
    assertNoSecrets(draft,"evidence draft");
    assertNoSecrets(previewIntakePayload(draft),"decoded evidence payload");
    const result=repo.appendEvidenceIntake(id,draft,auth.user.id);
    // Custody ledger entry is in the same SQLite transaction as the record.
    // It is the authoritative attribution; no extra non-transactional audit write is required.
    return NextResponse.json(result,{status:201});
  } catch(error) {
    const status=error instanceof AuthError?error.status:400;
    return NextResponse.json({error:error instanceof Error?error.message:"Evidence addition rejected."},{status});
  } finally {closeAuth(auth);repo.close();}
}
