import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { hashCanonical } from "../domain/canonical";
import type { InvestigationRepository } from "../persistence/sqlite";
import type { AnchorCheckpoint, AnchorVerification } from "./types";
import type { SecurityStore } from "./store";
import type { SigningKeyProvider } from "./keys";
import { verifyCheckpointEnvelope } from "./checkpoint-verification";
import { requireManagedKey, signManagedCheckpoint, type ManagedTransitConfig, type CheckpointManifest } from "./transit-checkpoint";

function safeIdentity(id:string):void {if(!/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(id))throw new Error("Unsafe investigation identity.");}

export interface IndependentAnchorStore {
  publish(checkpoint: AnchorCheckpoint): string;
  latest(investigationId: string): AnchorCheckpoint | null;
}

export class FileAnchorStore implements IndependentAnchorStore {
  readonly directory: string;
  constructor(directory: string, databaseFilename: string) {
    if (!directory.trim()) throw new Error("An explicit independent anchor directory is required.");
    this.directory = path.resolve(directory); const databaseDirectory = path.dirname(path.resolve(databaseFilename));
    if (this.directory === databaseDirectory || this.directory.startsWith(`${databaseDirectory}${path.sep}`) || databaseDirectory.startsWith(`${this.directory}${path.sep}`)) throw new Error("The independent anchor directory must be outside the database directory boundary.");
    fs.mkdirSync(this.directory, { recursive: true });
  }
  publish(checkpoint: AnchorCheckpoint): string { safeIdentity(checkpoint.investigationId); if(!Number.isSafeInteger(checkpoint.checkpointSequence)||checkpoint.checkpointSequence<1)throw new Error("Unsafe checkpoint sequence."); const filename = `checkpoint-${checkpoint.investigationId}-${checkpoint.checkpointSequence}.json`; const finalPath = path.join(this.directory, filename); const tempPath = `${finalPath}.${randomUUID()}.tmp`; fs.writeFileSync(tempPath, JSON.stringify(checkpoint, null, 2), { encoding: "utf8", flag: "wx" }); try { fs.linkSync(tempPath,finalPath); } finally { fs.unlinkSync(tempPath); } return finalPath; }
  latest(investigationId: string): AnchorCheckpoint | null { safeIdentity(investigationId); const files = fs.readdirSync(this.directory).filter((file) => file.startsWith(`checkpoint-${investigationId}-`) && file.endsWith(".json")).sort((left, right) => Number(left.slice(`checkpoint-${investigationId}-`.length, -5)) - Number(right.slice(`checkpoint-${investigationId}-`.length, -5))); const latest = files.at(-1); if (!latest) return null; return JSON.parse(fs.readFileSync(path.join(this.directory, latest), "utf8")) as AnchorCheckpoint; }
}

export function configuredAnchorStore(databaseFilename: string): FileAnchorStore | null { const root = process.env.CAUSAL_PROOF_ANCHOR_DIR; return root ? new FileAnchorStore(root, databaseFilename) : null; }

export function createCheckpoint(repo: InvestigationRepository, security: SecurityStore, investigationId: string, actorUserId: string, keyProvider: SigningKeyProvider, anchorStore: IndependentAnchorStore, keyId: string, createdAt = new Date().toISOString()): AnchorCheckpoint {
  safeIdentity(investigationId); if(!repo.verifyIntegrity(investigationId).valid)throw new Error("Ledger integrity verification failed."); const registered=security.getKey(keyId); if(!registered||registered.status!=="active"||registered.algorithm!=="Ed25519"||!Number.isFinite(Date.parse(registered.validFrom))||!Number.isFinite(Date.parse(createdAt))||Date.parse(registered.validFrom)>Date.parse(createdAt))throw new Error("Checkpoint signing key is not active and trusted."); const events = repo.ledger(investigationId); const last = events.at(-1); if (!last) throw new Error("Cannot anchor an investigation with no ledger events."); const manifest = { investigationId, eventCount: events.length, ledgerHeadHash: last.eventHash, checkpointSequence: last.sequence, schemaVersion: repo.schemaVersion(), createdAt, keyId, algorithm: "Ed25519" as const }; const signature = keyProvider.sign(keyId, manifest); const checkpoint: AnchorCheckpoint = { checkpointId: `checkpoint-${hashCanonical(manifest).slice(7, 23)}`, investigationId, checkpointSequence: last.sequence, eventCount: events.length, ledgerHeadHash: last.eventHash, schemaVersion: repo.schemaVersion(), createdAt, keyId, algorithm: "Ed25519", signature, manifest, anchorPath: "" }; if(!verifyCheckpointEnvelope(checkpoint,investigationId,events,registered.publicKeyPem).valid)throw new Error("Checkpoint signature verification failed."); const anchorPath = anchorStore.publish(checkpoint); const stored = { ...checkpoint, anchorPath }; security.saveCheckpoint(stored); security.appendSecurity("anchor.published", actorUserId, investigationId, { checkpointId: stored.checkpointId, eventCount: stored.eventCount, keyId }, createdAt); repo.appendCustomEvent(investigationId, "anchor.published", { checkpointId: stored.checkpointId, checkpointSequence: stored.checkpointSequence }, actorUserId, createdAt); return stored;
}


/** Managed signer takes only the exact existing checkpoint manifest. Recheck
 * current trust and complete ledger/prefix after the asynchronous provider call. */
export async function createManagedCheckpoint(repo:InvestigationRepository,security:SecurityStore,investigationId:string,actorUserId:string,anchorStore:IndependentAnchorStore,config:ManagedTransitConfig,signer:(manifest:CheckpointManifest)=>Promise<string>=m=>signManagedCheckpoint(config,m),createdAt=new Date().toISOString(),authorizeAfter?:()=>Promise<void>):Promise<AnchorCheckpoint> {
  safeIdentity(investigationId);
  const checkActor=()=>{const actor=security.getUserById(actorUserId);if(!actor||actor.disabled||(actor.role!=="administrator"&&security.membershipRole(investigationId,actorUserId)!=="lead_investigator"))throw new Error("Checkpoint actor no longer authorized.");};
  checkActor();
  const key=requireManagedKey(security,config,createdAt);
  if(!repo.verifyIntegrity(investigationId).valid)throw new Error("Ledger integrity verification failed.");
  const events=repo.ledger(investigationId),last=events.at(-1);
  if(!last)throw new Error("Cannot anchor an investigation with no ledger events.");
  const manifest:CheckpointManifest=Object.freeze({investigationId,eventCount:events.length,ledgerHeadHash:last.eventHash,checkpointSequence:last.sequence,schemaVersion:repo.schemaVersion(),createdAt,keyId:key.keyId,algorithm:"Ed25519"});
  const signature=await signer(manifest);
  if(authorizeAfter)await authorizeAfter();
  checkActor();
  if(repo.schemaVersion()!==manifest.schemaVersion)throw new Error("Checkpoint schema changed while signing.");
  const currentKey=requireManagedKey(security,config,createdAt);
  if(!repo.verifyIntegrity(investigationId).valid)throw new Error("Ledger integrity verification failed.");
  const current=repo.ledger(investigationId);
  const checkpoint:AnchorCheckpoint={checkpointId:`checkpoint-${hashCanonical(manifest).slice(7,23)}`,...manifest,signature,manifest,anchorPath:""};
  const verified=verifyCheckpointEnvelope(checkpoint,investigationId,current,currentKey.publicKeyPem);
  if(!verified.valid)throw new Error("Managed checkpoint verification failed.");
  const stored={...checkpoint,anchorPath:anchorStore.publish(checkpoint)};
  security.saveCheckpoint(stored);
  security.appendSecurity("anchor.published",actorUserId,investigationId,{checkpointId:stored.checkpointId,eventCount:stored.eventCount,keyId:key.keyId,provider:config.mode},createdAt);
  repo.appendCustomEvent(investigationId,"anchor.published",{checkpointId:stored.checkpointId,checkpointSequence:stored.checkpointSequence},actorUserId,createdAt);
  return stored;
}

export function verifyAgainstAnchor(repo: InvestigationRepository, security: SecurityStore, investigationId: string, anchorStore: IndependentAnchorStore | null): AnchorVerification {
  const local=repo.verifyIntegrity(investigationId);
  if(!anchorStore)return {status:"authenticity_unknown",valid:false,issues:["No independent anchor directory is configured."],trustNote:"A local ledger is not an independent trust anchor."};
  let checkpoint:AnchorCheckpoint|null;
  try{checkpoint=anchorStore.latest(investigationId);}catch{return {status:"anchor_mismatch",valid:false,issues:["Malformed or unavailable external checkpoint."],trustNote:"Checkpoint verification failed."};}
  if(!checkpoint)return {status:"missing_anchor",valid:false,issues:["No external checkpoint exists for this investigation."],trustNote:"A separate protected checkpoint has not been supplied."};
  const key=security.getKey(checkpoint.keyId);
  if(!key)return {status:"unknown_signer",valid:false,checkpoint,issues:["Unknown signing key."],trustNote:"The verifier has no trusted public key for this checkpoint."};
  const verified=verifyCheckpointEnvelope(checkpoint,investigationId,repo.ledger(investigationId),key.publicKeyPem);
  const issues=[...verified.issues];
  if(Date.parse(checkpoint.createdAt)<Date.parse(key.validFrom))issues.push("Checkpoint was signed before its key became valid.");
  if(key.status==="revoked"&&key.revokedAt&&Date.parse(checkpoint.createdAt)>Date.parse(key.revokedAt))issues.push("Checkpoint was signed after its key was revoked.");
  if(!local.valid)issues.push(...local.issues);
  return {status:issues.some((issue)=>issue.includes("signature"))?"signature_invalid":issues.length?"anchor_mismatch":"externally_anchored",valid:issues.length===0,checkpoint,issues,trustNote:"Only the signed ledger prefix is verified against the separate public-key registry. Later events are unanchored, and source truth, trusted time and legal admissibility remain unknown."};
}
