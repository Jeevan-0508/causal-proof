import { NextResponse } from "next/server";
import { assertEventAppend } from "@/lib/domain/event-custody";
import { InvestigationSchema } from "@/lib/domain/types";
import { hashCanonical } from "@/lib/domain/canonical";
import { changeEvidenceStatus } from "@/lib/domain/kernel";
import { GraphStateSchema, graphState } from "@/lib/domain/workbench";
import { openInvestigationRepository } from "@/lib/persistence/sqlite";
import { AuthError, closeAuth, enforceRequestSize, requireAuth, requireCsrf, requirePermission } from "@/lib/security/auth";

export const runtime = "nodejs";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const repo = openInvestigationRepository();
  let auth = null;
  try { auth = requireAuth(_request); requirePermission(auth, "investigation.read", id); return NextResponse.json({ investigation: repo.loadInvestigation(id), integrity: repo.verifyIntegrity(id), branches: repo.listBranches(id), graphVersions: repo.listGraphVersions(id) }); }
  catch (error) { const status = error instanceof AuthError ? (error.status === 403 ? 404 : error.status) : 404; return NextResponse.json({ error: status === 404 ? "Investigation not found." : (error instanceof Error ? error.message : "Unable to load investigation.") }, { status }); }
  finally { closeAuth(auth); repo.close(); }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params; const repo = openInvestigationRepository(); let auth = null;
  try {
    enforceRequestSize(request); auth = requireAuth(request); requireCsrf(request, auth); requirePermission(auth, "investigation.write", id);
    const body = await request.json();
    if(!Number.isInteger(body?.expectedVersion)||body.expectedVersion<1||typeof body.expectedGraphHash!=="string"||!/^sha256:[a-f0-9]{64}$/.test(body.expectedGraphHash))throw new Error("A valid explicit graph parent version and hash are required.");
    const parsed=GraphStateSchema.safeParse(body?.graph);
    if(!parsed.success)throw new Error(parsed.error.issues[0]?.message??"Invalid graph revision.");
    const investigation=repo.saveGraphRevision(id,parsed.data,auth.user.id,String(body?.note??"Graph studio revision"),{version:body.expectedVersion,graphHash:body.expectedGraphHash});
    return NextResponse.json({ investigation, graphVersions: repo.listGraphVersions(id), integrity: repo.verifyIntegrity(id) });
  } catch (error) { const status = error instanceof AuthError ? error.status : 400; return NextResponse.json({ error: error instanceof Error ? error.message : "Graph revision rejected." }, { status }); }
  finally { closeAuth(auth); repo.close(); }
}

export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const repo = openInvestigationRepository();
  let auth = null;
  try {
    enforceRequestSize(request); auth = requireAuth(request); requireCsrf(request, auth); requirePermission(auth, "investigation.write", id);
    const body = await request.json();
    if (body?.investigation?.id !== id) throw new Error("Investigation ID cannot change during save.");
    const current=repo.loadInvestigation(id);
    const parsed=InvestigationSchema.parse(body.investigation);
    assertEventAppend(current.events,parsed.events,new Date().toISOString());
    if(hashCanonical(graphState(parsed))!==hashCanonical(graphState(current))) throw new Error("Causal graph changes require an explicit graph revision.");
    if(hashCanonical(parsed.evidence)!==hashCanonical(current.evidence)) throw new Error("Evidence cannot be replaced through a general case save; use evidence intake or a dedicated status mutation.");
    const investigation = repo.saveInvestigation(parsed, auth.user.id);
    return NextResponse.json({ investigation, integrity: repo.verifyIntegrity(id) });
  } catch (error) { const status = error instanceof AuthError ? error.status : 400; return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to save investigation." }, { status }); }
  finally { closeAuth(auth); repo.close(); }
}

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params; const repo = openInvestigationRepository(); let auth = null;
  try { enforceRequestSize(request); auth = requireAuth(request); requireCsrf(request, auth); requirePermission(auth, "evidence.mutate", id); const body = await request.json(); const current = repo.loadInvestigation(id); const result = changeEvidenceStatus(current, String(body.evidenceId), body.action, String(body.reason), new Date().toISOString()); const investigation = repo.saveInvestigation(result.investigation, auth.user.id); return NextResponse.json({ investigation, change: result }); }
  catch (error) { const status = error instanceof AuthError ? error.status : 400; return NextResponse.json({ error: error instanceof Error ? error.message : "Evidence mutation rejected." }, { status }); }
  finally { closeAuth(auth); repo.close(); }
}
