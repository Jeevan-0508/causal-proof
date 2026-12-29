import { createPublicKey,verify } from "node:crypto";
import { hashCanonical } from "../domain/canonical";
import type { AnchorCheckpoint } from "./types";
import type { LedgerEvent } from "../persistence/ledger";

/** Verify the exact manifest that the producer signs, not unsigned envelope
 * fields; authenticate only the ledger prefix under an independently pinned key. */
export function verifyCheckpointEnvelope(checkpoint:AnchorCheckpoint,investigationId:string,events:LedgerEvent[],publicKeyPem:string):{valid:boolean;issues:string[];anchoredCount:number;unanchoredCount:number}{
 const issues:string[]=[];
 try {
  const {investigationId:claimed,eventCount,ledgerHeadHash,checkpointSequence,schemaVersion,createdAt,keyId,algorithm}=checkpoint;
  const manifest={investigationId:claimed,eventCount,ledgerHeadHash,checkpointSequence,schemaVersion,createdAt,keyId,algorithm};
  if(hashCanonical(manifest)!==hashCanonical(checkpoint.manifest)||checkpoint.checkpointId!==`checkpoint-${hashCanonical(manifest).slice(7,23)}`)issues.push("Checkpoint manifest and envelope differ.");
  if(claimed!==investigationId||!Number.isSafeInteger(eventCount)||eventCount<1||checkpointSequence!==eventCount||!Number.isSafeInteger(schemaVersion)||schemaVersion<1||!Number.isFinite(Date.parse(createdAt))||algorithm!=="Ed25519")issues.push("Checkpoint identity or count/sequence invalid.");
  const key=createPublicKey(publicKeyPem);
  if(key.asymmetricKeyType!=="ed25519"||!verify(null,Buffer.from(hashCanonical(manifest),"utf8"),key,Buffer.from(checkpoint.signature,"base64")))issues.push("Checkpoint signature is invalid.");
  if(events.length<eventCount||events[checkpointSequence-1]?.eventHash!==ledgerHeadHash)issues.push("Ledger does not match the anchored checkpoint prefix.");
  return {valid:issues.length===0,issues,anchoredCount:issues.length===0?eventCount:0,unanchoredCount:issues.length===0?events.length-eventCount:events.length};
 } catch {return {valid:false,issues:["Checkpoint structure or key is invalid."],anchoredCount:0,unanchoredCount:events.length};}
}
