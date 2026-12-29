import { z } from "zod";
import { SourceFileSchema, sourceFilePayload } from "./evidence-file";
import { hashEvidencePayload } from "./canonical";
import { EvidenceTypeSchema, type EvidenceRecord, type Investigation } from "./types";

export const EvidenceDraftSchema = z.strictObject({
  type: EvidenceTypeSchema,
  title: z.string().trim().min(1).max(240),
  source: z.string().trim().min(1).max(1000),
  observedAt: z.string().datetime({offset:true}),
  rationale: z.string().trim().min(1).max(2000),
  text: z.string().min(1).max(32_000).refine((value)=>value.trim().length>0,"Evidence text is required.").optional(),
  attachment:SourceFileSchema.optional(),
  contradictsEvidenceIds: z.array(z.string().min(1).max(100)).max(50).default([]),
}).refine((value)=>Boolean(value.text)!==Boolean(value.attachment),"Choose exactly one pasted text or source file.");
export type EvidenceDraft = z.infer<typeof EvidenceDraftSchema>;

export function previewIntakePayload(input:unknown):Record<string,string>{
  const draft=EvidenceDraftSchema.parse(input);
  return draft.attachment?sourceFilePayload(draft.attachment):{text:draft.text!};
}

/** Server-owned intake metadata. Source identity, observation time and classification
 * are analyst assertions; integrity covers retained canonical payload, not source truth. */
export function constructEvidenceRecord(investigation: Investigation, input: unknown, now: string, id: string): EvidenceRecord {
  const draft = EvidenceDraftSchema.parse(input);
  if (Date.parse(draft.observedAt) > Date.parse(now)) throw new Error("Claimed observation cannot be later than intake.");
  const contradictions = new Set(draft.contradictsEvidenceIds);
  if (contradictions.size !== draft.contradictsEvidenceIds.length || [...contradictions].some((id)=>!investigation.evidence.some((record)=>record.id===id))) throw new Error("Contradiction references must be distinct evidence IDs in this case.");
  const payload = previewIntakePayload(draft);
  const integrityHash = hashEvidencePayload(payload);
  if (investigation.evidence.some((record)=>record.source===draft.source && (record.originalIntegrityHash===integrityHash||(payload.rawByteHash!==undefined&&record.originalPayload.rawByteHash===payload.rawByteHash)))) throw new Error("Duplicate source and payload in this case.");
  return {
    id, type:draft.type, title:draft.title, source:draft.source, observedAt:draft.observedAt,
    availableAt:now, rationale:draft.rationale, payload, integrityHash, originalPayload:payload,
    originalIntegrityHash:integrityHash, status:"active", challenges:[],
    contradictsEvidenceIds:draft.contradictsEvidenceIds,
    history:[{id:`${id}-created`,evidenceId:id,kind:"created",reason:draft.attachment?"Human-selected UTF-8 source file retained with exact byte hash; source and observation are unverified assertions.":"Human-submitted text evidence retained by server; source and observation are unverified assertions.",recordedAt:now,previousStatus:null,nextStatus:"active",originalIntegrityHash:integrityHash}],
  };
}
