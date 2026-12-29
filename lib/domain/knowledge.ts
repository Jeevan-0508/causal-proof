import type { IncidentEvent } from "./types";

/** Detection alone does not establish investigator access. Explicit knowledge time is authoritative;
 * absent it, use ingestion conservatively without changing recorded event data. */
export const eventKnowledgeTime = (event: IncidentEvent): string => event.knowledgeAt ?? event.ingestedAt;
