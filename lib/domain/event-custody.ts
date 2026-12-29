import { hashCanonical } from "./canonical";
import { eventKnowledgeTime } from "./knowledge";
import type { IncidentEvent } from "./types";

export const EVENT_CUSTODY_VERSION = 2 as const;
export const eventBinding = (events: IncidentEvent[]) => ({ eventCustodyVersion: EVENT_CUSTODY_VERSION, eventCount: events.length, eventSequenceHash: hashCanonical(events) });

/** Existing record order and every canonical field are immutable. Later source
 * observations may have an earlier occurrence, but their declared knowledge
 * cannot be earlier than any existing event or a recorded decision. */
export function assertEventAppend(previous: IncidentEvent[], next: IncidentEvent[], recordedAt: string): void {
  if(next.length<previous.length || hashCanonical(next.slice(0,previous.length))!==hashCanonical(previous)) throw new Error("Recorded event sequence is immutable; only an ordered append is permitted.");
  let latest = Math.max(-Infinity, ...previous.map(event=>Date.parse(eventKnowledgeTime(event))));
  const recorded=Date.parse(recordedAt);
  for(const event of next.slice(previous.length)) {
    const known=Date.parse(eventKnowledgeTime(event));
    const ingested=Date.parse(event.ingestedAt);
    if(known<=latest || known<ingested || ingested<Date.parse(event.occurredAt) || known>recorded) throw new Error("Event append must have increasing knowledge time, not precede ingestion or occurrence, and not be future-dated.");
    latest=known;
  }
}

/** Validate every recorded event prefix against current complete canonical bytes.
 * An older ledger without this binding cannot prove historical event custody. */
export function eventCustodyIssues(events: IncidentEvent[], entries: {payload:unknown;recordedAt:string}[]): string[] {
  if(!entries.length)return ["Legacy event custody is unsupported: no version 2 canonical event sequence binding."];
  let count=-1;
  for(const entry of entries) {
    const payload=entry.payload as Partial<ReturnType<typeof eventBinding>>;
    if(payload?.eventCustodyVersion!==EVENT_CUSTODY_VERSION || !Number.isInteger(payload.eventCount) || payload.eventCount!<count || payload.eventCount!<0 || payload.eventCount!>events.length || payload.eventSequenceHash!==hashCanonical(events.slice(0,payload.eventCount))) return ["Historical event custody binding is missing, inconsistent, or unsupported."];
    if(count>=0){try{assertEventAppend(events.slice(0,count),events.slice(0,payload.eventCount),entry.recordedAt);}catch{return ["Historical event custody append policy is inconsistent."];}}
    count=payload.eventCount!;
  }
  return count===events.length?[]:["Latest event custody binding does not cover the current sequence."];
}
