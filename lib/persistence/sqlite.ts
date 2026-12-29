import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { assertEventAppend, eventBinding, eventCustodyIssues } from "../domain/event-custody";
import { investigationAtDecisionGraph } from "../domain/graph-history";
import { verifySourceFileEvidence } from "../domain/evidence-file";
import { constructEvidenceRecord } from "../domain/evidence-intake";
import path from "node:path";
import Database from "better-sqlite3";
import { hashCanonical, hashEvidencePayload } from "../domain/canonical";
import { InvestigationSchema, type DecisionReplay, type EvidenceMutation, type Investigation, type InvestigationBranch, type SimulationResult } from "../domain/types";
import { type GraphState, validateGraphEdit } from "../domain/workbench";
import { createInvestigationBranch, defaultDecisionAlternatives, evaluateDecisionAlternative, replayDecisionPoint, matchesHistoricalReplay } from "../domain/replay";
import { appendLedgerEvent, readLedger, verifyLedger, type LedgerEvent, type LedgerEventType, type LedgerVerification } from "./ledger";
import { migrateDatabase } from "./schema";
import type { PortableInvestigationPackage } from "./package";
import type { CopilotAnswer, CopilotReview, CopilotReviewAssignment, CopilotRun } from "../copilot/types";

export type SQLiteRepositoryOptions = {
  filename?: string;
  now?: () => string;
};

export type InvestigationSummary = {
  id: string;
  title: string;
  status: Investigation["status"];
  updatedAt: string;
  evidenceCount: number;
  branchCount: number;
  integrity: LedgerVerification["status"];
};

const defaultFilename = () => process.env.CAUSAL_PROOF_DB_PATH || path.join(process.cwd(), ".data", "causal-proof.sqlite");

function ensureUnique(values: string[], label: string) {
  if (new Set(values).size !== values.length) throw new Error(`Duplicate ${label} identity detected.`);
}

function validateInvestigation(investigation: Investigation): Investigation {
  const parsed = InvestigationSchema.safeParse(investigation);
  if (!parsed.success) throw new Error(`Invalid investigation: ${parsed.error.issues[0]?.message ?? "schema error"}`);
  ensureUnique(parsed.data.events.map((event) => event.id), "event");
  ensureUnique(parsed.data.evidence.map((record) => record.id), "evidence");
  ensureUnique(parsed.data.causalNodes.map((node) => node.id), "causal node");
  ensureUnique(parsed.data.causalEdges.map((edge) => edge.id), "causal edge");
  ensureUnique(parsed.data.controls.map((control) => control.id), "control");
  ensureUnique(parsed.data.evidence.flatMap((record) => record.history.map((mutation) => mutation.id)), "evidence mutation");
  for (const record of parsed.data.evidence) {
    if (hashEvidencePayload(record.payload) !== record.integrityHash) throw new Error(`Evidence integrity hash mismatch: ${record.id}.`);
    if(!verifySourceFileEvidence(record))throw new Error(`Evidence file byte proof mismatch: ${record.id}.`);
    if (hashEvidencePayload(record.originalPayload) !== record.originalIntegrityHash) throw new Error(`Original evidence integrity hash mismatch: ${record.id}.`);
    if (record.history.at(-1)?.nextStatus !== record.status) throw new Error(`Evidence status history does not end at current status: ${record.id}.`);
    if (record.history.some((mutation) => mutation.originalIntegrityHash !== record.originalIntegrityHash)) throw new Error(`Evidence mutation integrity binding mismatch: ${record.id}.`);
  }
  const graph = validateGraphEdit(parsed.data, { causalNodes: parsed.data.causalNodes, causalEdges: parsed.data.causalEdges, controls: parsed.data.controls }, {allowInactiveInterventionEvidence:true});
  if (!graph.valid) throw new Error(`Invalid causal graph: ${graph.issues.filter((issue) => issue.severity === "error").map((issue) => issue.message).join(" ")}`);
  return parsed.data;
}

export class InvestigationRepository {
  readonly filename: string;
  private readonly db: Database.Database;
  private readonly now: () => string;

  constructor(options: SQLiteRepositoryOptions = {}) {
    this.filename = options.filename || defaultFilename();
    this.now = options.now || (() => new Date().toISOString());
    fs.mkdirSync(path.dirname(this.filename), { recursive: true });
    this.db = new Database(this.filename);
    migrateDatabase(this.db);
  }

  close() { this.db.close(); }

  schemaVersion(): number { return Number(this.db.pragma("user_version", { simple: true })); }

  transaction<T>(work: () => T): T { return this.db.transaction(work)(); }

  createInvestigation(input: Investigation, actorId = "local-investigator"): Investigation {
    const investigation = validateInvestigation(input);
    const recordedAt = this.now();
    this.transaction(() => {
      if (this.db.prepare("SELECT 1 FROM investigations WHERE id = ?").get(investigation.id)) throw new Error(`Investigation already exists: ${investigation.id}`);
      this.db.prepare(`INSERT INTO investigations(id, title, status, currency, investigation_json, created_at, updated_at, schema_version)
        VALUES (?, ?, ?, ?, ?, ?, ?, 1)`).run(investigation.id, investigation.title, investigation.status, investigation.currency, JSON.stringify(investigation), recordedAt, recordedAt);
      this.replaceChildren(investigation);
      this.append(investigation.id, "investigation.created", actorId, recordedAt, { investigationId: investigation.id, title: investigation.title, investigationHash: hashCanonical(investigation), ...eventBinding(investigation.events) });
      for (const mutation of investigation.evidence.flatMap((record) => record.history)) this.append(investigation.id, "evidence.mutated", actorId, mutation.recordedAt, { evidenceId: mutation.evidenceId, mutation });
    });
    return investigation;
  }

  saveInvestigation(input: Investigation, actorId = "local-investigator"): Investigation {
    const investigation = validateInvestigation(input);
    const recordedAt = this.now();
    this.transaction(() => {
      if (!this.db.prepare("SELECT 1 FROM investigations WHERE id = ?").get(investigation.id)) throw new Error(`Unknown investigation: ${investigation.id}`);
      if(!this.verifyIntegrity(investigation.id).valid)throw new Error("Investigation integrity failed; mutation refused pending independent review.");
      const previous = this.loadInvestigation(investigation.id);
      assertEventAppend(previous.events,investigation.events,recordedAt);
      const previousMutationIds = new Set(previous.evidence.flatMap((record) => record.history.map((mutation) => mutation.id)));
      const newMutations = investigation.evidence.flatMap((record) => record.history).filter((mutation) => !previousMutationIds.has(mutation.id));
      const persistedReplays = this.db.prepare("SELECT replay_json AS replayJson FROM decision_replays WHERE investigation_id = ?").all(investigation.id) as Array<Record<string, unknown>>;
      for (const mutation of newMutations) {
        const previousRecord = previous.evidence.find((record) => record.id === mutation.evidenceId);
        const lastRecordedAt = previousRecord?.history.at(-1)?.recordedAt;
        if (lastRecordedAt && Date.parse(mutation.recordedAt) < Date.parse(lastRecordedAt)) throw new Error("Backdated evidence mutation rejected; historical decisions cannot be silently rewritten.");
        if (persistedReplays.some((row) => Date.parse(mutation.recordedAt) <= Date.parse((JSON.parse(String(row.replayJson)) as DecisionReplay).knowledgeCutoff))) throw new Error("Mutation would rewrite a persisted historical replay and is rejected.");
      }
      this.db.prepare(`UPDATE investigations SET title = ?, status = ?, currency = ?, investigation_json = ?, updated_at = ? WHERE id = ?`).run(investigation.title, investigation.status, investigation.currency, JSON.stringify(investigation), recordedAt, investigation.id);
      this.replaceChildren(investigation);
      this.append(investigation.id, "investigation.saved", actorId, recordedAt, { investigationHash: hashCanonical(investigation), ...eventBinding(investigation.events) });
      for (const mutation of newMutations) this.append(investigation.id, "evidence.mutated", actorId, mutation.recordedAt, { evidenceId: mutation.evidenceId, mutation });
    });
    return investigation;
  }

  appendEvidenceIntake(id: string, draft: unknown, actorId: string): { investigation: Investigation; evidenceId: string } {
    return this.db.transaction(() => {
      const current=this.loadInvestigation(id);
      const record=constructEvidenceRecord(current,draft,this.now(),`evd-${randomUUID()}`);
      const investigation=this.saveInvestigation({...current,evidence:[...current.evidence,record]},actorId);
      return {investigation,evidenceId:record.id};
    }).immediate();
  }

  loadInvestigation(id: string): Investigation {
    const row = this.db.prepare("SELECT investigation_json AS data FROM investigations WHERE id = ?").get(id) as { data?: string } | undefined;
    if (!row) throw new Error(`Unknown investigation: ${id}`);
    const parsed = InvestigationSchema.safeParse(JSON.parse(String(row.data)));
    if (!parsed.success) throw new Error(`Stored investigation is corrupt: ${parsed.error.issues[0]?.message ?? "schema error"}`);
    return parsed.data;
  }

  hasInvestigation(id: string): boolean { return Boolean(this.db.prepare("SELECT 1 FROM investigations WHERE id = ?").get(id)); }

  listInvestigations(): InvestigationSummary[] {
    const rows = this.db.prepare(`SELECT i.id, i.title, i.status, i.updated_at AS updatedAt,
      (SELECT COUNT(*) FROM evidence_records e WHERE e.investigation_id = i.id) AS evidenceCount,
      (SELECT COUNT(*) FROM counterfactual_branches b WHERE b.investigation_id = i.id) AS branchCount
      FROM investigations i ORDER BY i.updated_at DESC, i.id ASC`).all() as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      id: String(row.id), title: String(row.title), status: String(row.status) as Investigation["status"], updatedAt: String(row.updatedAt), evidenceCount: Number(row.evidenceCount), branchCount: Number(row.branchCount), integrity: this.verifyIntegrity(String(row.id)).status,
    }));
  }

  recordEvidenceMutation(investigation: Investigation, mutation: EvidenceMutation, actorId = "local-investigator"): Investigation {
    const previousMutations = investigation.evidence.find((record) => record.id === mutation.evidenceId)?.history ?? [];
    const lastRecordedAt = previousMutations.at(-1)?.recordedAt;
    if (lastRecordedAt && Date.parse(mutation.recordedAt) < Date.parse(lastRecordedAt)) throw new Error("Backdated evidence mutation rejected; historical decisions cannot be silently rewritten.");
    const saved = this.saveInvestigation(investigation, actorId);
    return saved;
  }

  persistReplay(investigationId: string, replay: DecisionReplay, actorId = "local-investigator"): void {
    this.requireInvestigation(investigationId);
    if(!this.verifyIntegrity(investigationId).valid)throw new Error("Investigation integrity failed; replay refused.");
    if (replay.investigationId !== investigationId) throw new Error("Cross-investigation replay reference rejected.");
    const expected = replayDecisionPoint(this.investigationForDecision(investigationId,replay.decisionPoint.id), replay.decisionPoint.id);
    const replayComparable = { ...replay, replayHash: undefined }; const expectedComparable = { ...expected, replayHash: undefined };
    if (expected.replayHash !== replay.replayHash || hashCanonical(replayComparable) !== hashCanonical(expectedComparable)) throw new Error("Replay hash or historical snapshot mismatch.");
    const createdAt = this.now();
    this.transaction(() => {
      const existing = this.db.prepare("SELECT replay_hash AS replayHash FROM decision_replays WHERE replay_id = ?").get(replay.replayId) as { replayHash?: string } | undefined;
      if (existing?.replayHash && existing.replayHash !== replay.replayHash) throw new Error("Replay identity is immutable and cannot be overwritten.");
      if (existing?.replayHash === replay.replayHash) return;
      this.db.prepare(`INSERT INTO decision_replays(replay_id, investigation_id, decision_point_id, replay_hash, replay_json, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(replay.replayId, investigationId, replay.decisionPoint.id, replay.replayHash, JSON.stringify(replay), createdAt);
      this.append(investigationId, "decision.replayed", actorId, createdAt, replay);
    });
  }

  persistBranch(investigationId: string, branch: InvestigationBranch, simulation: SimulationResult, actorId = "local-investigator"): InvestigationBranch {
    this.requireInvestigation(investigationId);
    if(!this.verifyIntegrity(investigationId).valid)throw new Error("Investigation integrity failed; branch refused.");
    if (branch.parentInvestigationId !== investigationId) throw new Error("Cross-investigation branch attachment rejected.");
    const investigation = this.investigationForDecision(investigationId,branch.forkDecisionPointId); const replay = replayDecisionPoint(investigation, branch.forkDecisionPointId); if (branch.replayHash !== replay.replayHash) throw new Error("Branch replay binding mismatch.");
    const alternative = defaultDecisionAlternatives(investigation, replay).find((item) => item.id === branch.chosenAlternativeId); if (!alternative) throw new Error("Unknown decision alternative for branch.");
    const expectedResult = evaluateDecisionAlternative(investigation, replay, alternative, branch.seed); const expectedBranch = createInvestigationBranch(investigation, replay, expectedResult, branch.forkedAt);
    if (expectedResult.resultHash !== branch.resultHash || expectedResult.simulation.input.inputHash !== branch.simulationInputHash || hashCanonical(expectedResult.simulation) !== hashCanonical(simulation)) throw new Error("Branch simulation provenance or result hash mismatch.");
    const createdAt = this.now();
    this.transaction(() => {
      this.db.prepare(`INSERT INTO simulations(input_hash, investigation_id, seed, model_version, input_json, result_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(input_hash) DO NOTHING`).run(simulation.input.inputHash, investigationId, simulation.seed, "phase-4-kernel-1", JSON.stringify(simulation.input), JSON.stringify(simulation), createdAt);
      const existing = this.db.prepare("SELECT result_hash AS resultHash FROM counterfactual_branches WHERE branch_id = ?").get(branch.id) as { resultHash?: string } | undefined; if (existing?.resultHash && existing.resultHash !== branch.resultHash) throw new Error("Branch identity is immutable and cannot be overwritten."); if (existing?.resultHash === branch.resultHash) return;
      if (expectedBranch.id !== branch.id) throw new Error("Branch identity does not match canonical branch inputs.");
      this.db.prepare(`INSERT INTO counterfactual_branches(branch_id, investigation_id, parent_investigation_id, fork_decision_point_id, snapshot_hash, input_hash, result_hash, branch_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(branch.id, investigationId, branch.parentInvestigationId, branch.forkDecisionPointId, branch.snapshotHash, branch.simulationInputHash, branch.resultHash, JSON.stringify(branch), createdAt);
      this.append(investigationId, "simulation.recorded", actorId, createdAt, simulation);
      this.append(investigationId, "branch.created", actorId, createdAt, branch);
    });
    return branch;
  }

  listBranches(investigationId: string): InvestigationBranch[] {
    this.requireInvestigation(investigationId);
    const rows = this.db.prepare("SELECT branch_json AS data FROM counterfactual_branches WHERE investigation_id = ? ORDER BY created_at ASC, branch_id ASC").all(investigationId) as Array<Record<string, unknown>>;
    return rows.map((row) => JSON.parse(String(row.data)) as InvestigationBranch);
  }

  listReplays(investigationId: string): DecisionReplay[] {
    this.requireInvestigation(investigationId);
    const rows = this.db.prepare("SELECT replay_json AS data FROM decision_replays WHERE investigation_id = ? ORDER BY created_at ASC, replay_id ASC").all(investigationId) as Array<Record<string, unknown>>;
    return rows.map((row) => JSON.parse(String(row.data)) as DecisionReplay);
  }

  listSimulations(investigationId: string): SimulationResult[] {
    this.requireInvestigation(investigationId);
    const rows = this.db.prepare("SELECT result_json AS data FROM simulations WHERE investigation_id = ? ORDER BY created_at ASC, input_hash ASC").all(investigationId) as Array<Record<string, unknown>>;
    return rows.map((row) => JSON.parse(String(row.data)) as SimulationResult);
  }

  investigationForDecision(investigationId:string,decisionPointId:string):Investigation {
    return investigationAtDecisionGraph(this.loadInvestigation(investigationId),this.listGraphVersions(investigationId),decisionPointId).investigation;
  }

  listGraphVersions(investigationId: string): Array<{ version: number; graphHash: string; graph: unknown; createdAt: string }> {
    this.requireInvestigation(investigationId);
    const rows = this.db.prepare("SELECT version, graph_hash AS graphHash, graph_json AS graphJson, created_at AS createdAt FROM causal_graph_versions WHERE investigation_id = ? ORDER BY version ASC").all(investigationId) as Array<Record<string, unknown>>;
    return rows.map((row) => ({ version: Number(row.version), graphHash: String(row.graphHash), graph: JSON.parse(String(row.graphJson)), createdAt: String(row.createdAt) }));
  }

  saveGraphRevision(investigationId: string, graph: GraphState, actorId = "local-investigator", note = "Graph studio revision", expected?:{version:number;graphHash:string}): Investigation {
    return this.db.transaction(()=>{
      const current=this.loadInvestigation(investigationId);
      const parent=this.listGraphVersions(investigationId).at(-1);
      if(expected && (parent?.version!==expected.version || parent?.graphHash!==expected.graphHash)) throw new Error("Stale graph revision or graph parent hash mismatch; reload the investigation before editing.");
      const validation=validateGraphEdit(current,graph);
      if(!validation.valid)throw new Error(validation.issues.filter((issue)=>issue.severity==="error").map((issue)=>issue.message).join(" ")||"Graph revision rejected.");
      if(parent?.graphHash===hashCanonical(graph))return current;
      const saved=this.saveInvestigation({...current,...graph},actorId);
      const version=this.listGraphVersions(investigationId).at(-1);
      this.append(investigationId,"graph.versioned",actorId,this.now(),{version:version?.version,graphHash:version?.graphHash,note});
      return saved;
    }).immediate();
  }

  persistCopilotRun(answer: CopilotAnswer, actorUserId: string): CopilotRun {
    this.requireInvestigation(answer.investigationId);
    if(!this.verifyIntegrity(answer.investigationId).valid)throw new Error("Investigation integrity failed; copilot record refused.");
    const createdAt = answer.generatedAt;
    const run: CopilotRun = { runId: answer.runId, investigationId: answer.investigationId, actorUserId, question: answer.question, mode: answer.mode, provider: answer.provider, modelVersion: answer.modelVersion, knowledgeCutoff: answer.knowledgeCutoff, replayId: answer.replayId, replayHash: answer.replayHash, inputHash: answer.inputHash, answer, createdAt };
    this.transaction(() => {
      this.db.prepare(`INSERT INTO copilot_runs(run_id, investigation_id, actor_user_id, question, mode, provider, model_version, knowledge_cutoff, replay_id, replay_hash, input_hash, answer_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(run.runId, run.investigationId, run.actorUserId, run.question, run.mode, run.provider, run.modelVersion, run.knowledgeCutoff, run.replayId, run.replayHash, run.inputHash, JSON.stringify(run.answer), run.createdAt);
      this.append(answer.investigationId, "copilot.answered", actorUserId, createdAt, { runId: answer.runId, mode: answer.mode, provider: answer.provider, modelVersion: answer.modelVersion, inputHash: answer.inputHash, replayHash: answer.replayHash });
    });
    return run;
  }

  listCopilotRuns(investigationId: string): CopilotRun[] {
    this.requireInvestigation(investigationId);
    const rows = this.db.prepare("SELECT * FROM copilot_runs WHERE investigation_id = ? ORDER BY created_at ASC, run_id ASC").all(investigationId) as Array<Record<string, unknown>>;
    return rows.map((row) => ({ runId: String(row.run_id), investigationId: String(row.investigation_id), actorUserId: String(row.actor_user_id), question: String(row.question), mode: String(row.mode) as CopilotRun["mode"], provider: String(row.provider), modelVersion: String(row.model_version), knowledgeCutoff: row.knowledge_cutoff ? String(row.knowledge_cutoff) : null, replayId: row.replay_id ? String(row.replay_id) : null, replayHash: row.replay_hash ? String(row.replay_hash) : null, inputHash: String(row.input_hash), answer: JSON.parse(String(row.answer_json)) as CopilotAnswer, createdAt: String(row.created_at) }));
  }

  latestCopilotRun(investigationId: string): CopilotRun | null { return this.listCopilotRuns(investigationId).at(-1) ?? null; }

  persistCopilotReview(review: CopilotReview): CopilotReview {
    this.requireInvestigation(review.investigationId);
    const suggestionExists = this.listCopilotRuns(review.investigationId).some((run) => run.answer.recommendations.some((recommendation) => recommendation.actionId === review.suggestionId));
    if (!suggestionExists) throw new Error("Unknown copilot suggestion for this investigation.");
    this.transaction(() => {
      this.db.prepare(`INSERT INTO copilot_reviews(review_id, investigation_id, suggestion_id, reviewer_id, decision, rationale, reviewed_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(review.reviewId, review.investigationId, review.suggestionId, review.reviewerId, review.decision, review.rationale, review.reviewedAt);
      this.append(review.investigationId, "copilot.reviewed", review.reviewerId, review.reviewedAt, review);
    });
    return review;
  }

  listCopilotReviews(investigationId: string): CopilotReview[] {
    this.requireInvestigation(investigationId);
    return (this.db.prepare("SELECT * FROM copilot_reviews WHERE investigation_id = ? ORDER BY reviewed_at ASC, review_id ASC").all(investigationId) as Array<Record<string, unknown>>).map((row) => ({ reviewId: String(row.review_id), investigationId: String(row.investigation_id), suggestionId: String(row.suggestion_id), reviewerId: String(row.reviewer_id), decision: String(row.decision) as CopilotReview["decision"], rationale: String(row.rationale), reviewedAt: String(row.reviewed_at) }));
  }

  assignCopilotReview(assignment: CopilotReviewAssignment): CopilotReviewAssignment {
    this.requireInvestigation(assignment.investigationId);
    const suggestionExists = this.listCopilotRuns(assignment.investigationId).some((run) => run.answer.recommendations.some((recommendation) => recommendation.actionId === assignment.suggestionId));
    if (!suggestionExists) throw new Error("Unknown copilot suggestion for this investigation.");
    this.db.prepare(`INSERT INTO copilot_review_assignments(assignment_id, investigation_id, suggestion_id, assigned_reviewer_id, assigned_by, status, rationale, assigned_at, previous_assignment_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(assignment.assignmentId, assignment.investigationId, assignment.suggestionId, assignment.assignedReviewerId, assignment.assignedBy, assignment.status, assignment.rationale, assignment.assignedAt, assignment.previousAssignmentId);
    this.appendCustomEvent(assignment.investigationId, "copilot.review.assigned", assignment, assignment.assignedBy, assignment.assignedAt, `assignment-${assignment.assignmentId}`);
    return assignment;
  }

  listCopilotReviewAssignments(investigationId: string, status?: CopilotReviewAssignment["status"]): CopilotReviewAssignment[] {
    this.requireInvestigation(investigationId);
    const rows = (status ? this.db.prepare("SELECT * FROM copilot_review_assignments WHERE investigation_id = ? AND status = ? ORDER BY assigned_at ASC, assignment_id ASC").all(investigationId, status) : this.db.prepare("SELECT * FROM copilot_review_assignments WHERE investigation_id = ? ORDER BY assigned_at ASC, assignment_id ASC").all(investigationId)) as Array<Record<string, unknown>>;
    return rows.map((row) => ({ assignmentId: String(row.assignment_id), investigationId: String(row.investigation_id), suggestionId: String(row.suggestion_id), assignedReviewerId: String(row.assigned_reviewer_id), assignedBy: String(row.assigned_by), status: String(row.status) as CopilotReviewAssignment["status"], rationale: String(row.rationale), assignedAt: String(row.assigned_at), previousAssignmentId: row.previous_assignment_id ? String(row.previous_assignment_id) : null }));
  }

  saveExportManifest(investigationId: string, manifest: { manifestId: string; manifestHash: string; sectionHashes: Record<string, string>; auditEventCount: number; auditHeadHash: string | null; scientificLimitationsHash: string }, createdAt = this.now()): void {
    this.requireInvestigation(investigationId);
    this.db.prepare(`INSERT OR REPLACE INTO export_manifests(manifest_id, investigation_id, package_version, manifest_hash, manifest_json, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(manifest.manifestId, investigationId, "1.1", manifest.manifestHash, JSON.stringify(manifest), createdAt);
  }

  importPortablePackage(input: PortableInvestigationPackage, actorId = "package-import"): Investigation {
    const investigation = validateInvestigation(input.investigation);
    const recordedAt = this.now();
    this.transaction(() => {
      if (this.hasInvestigation(investigation.id)) throw new Error(`Investigation already exists: ${investigation.id}`);
      this.db.prepare(`INSERT INTO investigations(id, title, status, currency, investigation_json, created_at, updated_at, schema_version) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`).run(investigation.id, investigation.title, investigation.status, investigation.currency, JSON.stringify(investigation), recordedAt, recordedAt);
      this.replaceChildren(investigation);
      if (input.graphVersions.length) {
        this.db.prepare("DELETE FROM causal_graph_versions WHERE investigation_id = ?").run(investigation.id);
        const insertGraph = this.db.prepare("INSERT INTO causal_graph_versions(investigation_id, version, graph_hash, graph_json, created_at) VALUES (?, ?, ?, ?, ?)");
        for (const version of input.graphVersions) insertGraph.run(investigation.id, version.version, version.graphHash, JSON.stringify(version.graph), version.createdAt);
      }
      for (const event of input.auditEvents) {
        this.db.prepare(`INSERT INTO audit_events(sequence, event_id, investigation_id, event_type, recorded_at, actor_id, previous_event_hash, canonical_payload_hash, event_hash, schema_version, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(event.sequence, event.eventId, event.investigationId, event.eventType, event.recordedAt, event.actorId, event.previousEventHash, event.canonicalPayloadHash, event.eventHash, event.schemaVersion, JSON.stringify(event.payload));
      }
      const head = input.auditEvents.at(-1)?.eventHash ?? null;
      this.db.prepare("INSERT INTO audit_chain_state(investigation_id, event_count, head_hash) VALUES (?, ?, ?)").run(investigation.id, input.auditEvents.length, head);
      for (const replay of input.replays) this.db.prepare(`INSERT INTO decision_replays(replay_id, investigation_id, decision_point_id, replay_hash, replay_json, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(replay.replayId, investigation.id, replay.decisionPoint.id, replay.replayHash, JSON.stringify(replay), recordedAt);
      for (const simulation of input.simulations) this.db.prepare(`INSERT INTO simulations(input_hash, investigation_id, seed, model_version, input_json, result_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(simulation.input.inputHash, investigation.id, simulation.seed, "phase-4-kernel-1", JSON.stringify(simulation.input), JSON.stringify(simulation), recordedAt);
      for (const branch of input.branches) this.db.prepare(`INSERT INTO counterfactual_branches(branch_id, investigation_id, parent_investigation_id, fork_decision_point_id, snapshot_hash, input_hash, result_hash, branch_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(branch.id, investigation.id, branch.parentInvestigationId, branch.forkDecisionPointId, branch.snapshotHash, branch.simulationInputHash, branch.resultHash, JSON.stringify(branch), recordedAt);
      this.db.prepare(`INSERT INTO export_manifests(manifest_id, investigation_id, package_version, manifest_hash, manifest_json, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(input.integrityManifest.manifestId, investigation.id, input.packageVersion, input.integrityManifest.manifestHash, JSON.stringify(input.integrityManifest), recordedAt);
      for (const run of input.copilotRuns ?? []) {
        if (run.investigationId !== investigation.id) throw new Error(`Cross-investigation copilot run reference: ${run.runId}.`);
        this.db.prepare(`INSERT INTO copilot_runs(run_id, investigation_id, actor_user_id, question, mode, provider, model_version, knowledge_cutoff, replay_id, replay_hash, input_hash, answer_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(run.runId, investigation.id, actorId, run.question, run.mode, run.provider, run.modelVersion, run.knowledgeCutoff, run.replayId, run.replayHash, run.inputHash, JSON.stringify(run.answer), run.createdAt);
      }
      for (const review of input.copilotReviews ?? []) {
        if (review.investigationId !== investigation.id) throw new Error(`Cross-investigation copilot review reference: ${review.reviewId}.`);
        this.db.prepare(`INSERT INTO copilot_reviews(review_id, investigation_id, suggestion_id, reviewer_id, decision, rationale, reviewed_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
          .run(review.reviewId, investigation.id, actorId, review.suggestionId, review.decision, review.rationale, review.reviewedAt);
      }
      if (input.auditEvents.length === 0) this.append(investigation.id, "package.imported", actorId, recordedAt, { manifestId: input.integrityManifest.manifestId });
    });
    return investigation;
  }

  ledger(investigationId: string): LedgerEvent[] { this.requireInvestigation(investigationId); return readLedger(this.db, investigationId); }

  verifyIntegrity(investigationId: string): LedgerVerification {
    this.requireInvestigation(investigationId);
    const ledger=verifyLedger(this.db,investigationId);
    const issues=[...ledger.issues];
    let hasStateBinding=false;
    try{
      const current=this.loadInvestigation(investigationId);
      const ledgerEntries=readLedger(this.db,investigationId);
      const stateEntries=ledgerEntries.filter((entry)=>["investigation.created","investigation.saved"].includes(entry.eventType)&&typeof (entry.payload as {investigationHash?:unknown})?.investigationHash==="string");
      const latest=stateEntries.at(-1);
      issues.push(...eventCustodyIssues(current.events,stateEntries));
      const replays=this.listReplays(investigationId);
      const replayBindings=ledgerEntries.filter(entry=>entry.eventType==="decision.replayed").map(entry=>hashCanonical(entry.payload)).sort();
      if(hashCanonical(replayBindings)!==hashCanonical(replays.map(replay=>hashCanonical(replay)).sort()))issues.push("Persisted replay index differs from ledger-bound replay records.");
      for(const replay of replays){
        const expected=replayDecisionPoint(this.investigationForDecision(investigationId,replay.decisionPoint.id),replay.decisionPoint.id);
        if(!matchesHistoricalReplay(replay,expected))issues.push("Persisted replay event custody or canonical snapshot mismatch; legacy replay is unsupported.");
      }
      hasStateBinding=Boolean(latest);
      if(latest&&(latest.payload as {investigationHash:string}).investigationHash!==hashCanonical(current))issues.push("Investigation does not match the latest ledger-bound canonical state.");
      for(const record of current.evidence){if(hashEvidencePayload(record.payload)!==record.integrityHash||hashEvidencePayload(record.originalPayload)!==record.originalIntegrityHash)issues.push(`Evidence payload hash mismatch: ${record.id}.`);if(!verifySourceFileEvidence(record))issues.push(`Evidence file byte proof mismatch: ${record.id}.`);}
      const versions=this.listGraphVersions(investigationId);
      if(versions.some((version,index)=>version.version!==index+1||hashCanonical(version.graph)!==version.graphHash)||versions.at(-1)?.graphHash!==hashCanonical({causalNodes:current.causalNodes,causalEdges:current.causalEdges,controls:current.controls}))issues.push("Graph revision hashes do not match persisted graph state.");
      const recordRows=this.db.prepare("SELECT evidence_id AS id,record_json AS data FROM evidence_records WHERE investigation_id=? ORDER BY evidence_id").all(investigationId) as {id:string;data:string}[];
      const plan=[...current.evidence].sort((a,b)=>a.id.localeCompare(b.id));
      const actual=recordRows.map((row)=>({id:row.id,record:JSON.parse(row.data)})).sort((a,b)=>a.id.localeCompare(b.id));
      if(hashCanonical(actual)!==hashCanonical(plan.map((record)=>({id:record.id,record}))))issues.push("Evidence index differs from canonical investigation state.");
      const actualMutations=(this.db.prepare("SELECT mutation_id AS id,mutation_json AS data FROM evidence_mutations WHERE investigation_id=?").all(investigationId) as {id:string;data:string}[]).map((row)=>({id:row.id,mutation:JSON.parse(row.data)})).sort((a,b)=>a.id.localeCompare(b.id));
      const expectedMutations=current.evidence.flatMap((record)=>record.history).map((mutation)=>({id:mutation.id,mutation})).sort((a,b)=>a.id.localeCompare(b.id));
      if(hashCanonical(actualMutations)!==hashCanonical(expectedMutations))issues.push("Evidence mutation index differs from canonical history.");
    }catch{issues.push("Persisted investigation state is malformed.");}
    return {...ledger,valid:issues.length===0,status:issues.length?"integrity_failure":hasStateBinding?"verified":"unknown_authenticity",issues,authenticityNote:hasStateBinding?ledger.authenticityNote:"Legacy ledger lacks a canonical initial/current state binding; local consistency does not establish authenticity."};
  }

  appendCustomEvent(investigationId: string, eventType: LedgerEventType, payload: unknown, actorId = "local-investigator", recordedAt = this.now(), eventId = `${eventType}-${hashCanonical({ investigationId, payload, recordedAt }).slice(7, 23)}`): LedgerEvent {
    this.requireInvestigation(investigationId);
    return this.transaction(() => this.append(investigationId, eventType, actorId, recordedAt, payload, eventId));
  }

  private requireInvestigation(id: string) { if (!this.hasInvestigation(id)) throw new Error(`Unknown investigation: ${id}`); }

  private append(investigationId: string, eventType: LedgerEventType, actorId: string, recordedAt: string, payload: unknown, eventId = `${eventType}-${hashCanonical({ investigationId, actorId, recordedAt, payload }).slice(7, 23)}`): LedgerEvent {
    return appendLedgerEvent(this.db, { eventId, investigationId, eventType, recordedAt, actorId, schemaVersion: 1, payload });
  }

  private replaceChildren(investigation: Investigation) {
    const evidenceIds = new Set(investigation.evidence.map((record) => record.id));
    ensureUnique(investigation.evidence.flatMap((record) => record.history.map((mutation) => mutation.id)), "evidence mutation");
    this.db.prepare("DELETE FROM evidence_mutations WHERE investigation_id = ?").run(investigation.id);
    this.db.prepare("DELETE FROM evidence_records WHERE investigation_id = ?").run(investigation.id);
    const insertEvidence = this.db.prepare(`INSERT INTO evidence_records(investigation_id, evidence_id, record_json, available_at, status) VALUES (?, ?, ?, ?, ?)`);
    const insertMutation = this.db.prepare(`INSERT INTO evidence_mutations(investigation_id, mutation_id, evidence_id, recorded_at, mutation_json) VALUES (?, ?, ?, ?, ?)`);
    for (const record of investigation.evidence) {
      insertEvidence.run(investigation.id, record.id, JSON.stringify(record), record.availableAt, record.status);
      for (const mutation of record.history) {
        if (!evidenceIds.has(mutation.evidenceId)) throw new Error(`Cross-investigation evidence reference rejected: ${mutation.evidenceId}`);
        insertMutation.run(investigation.id, mutation.id, mutation.evidenceId, mutation.recordedAt, JSON.stringify(mutation));
      }
    }
    const graph = { causalNodes: investigation.causalNodes, causalEdges: investigation.causalEdges, controls: investigation.controls };
    const latest=this.listGraphVersions(investigation.id).at(-1);
    const digest=hashCanonical(graph);
    if(latest?.graphHash===digest) return;
    const nextVersion=(latest?.version??0)+1;
    this.db.prepare(`INSERT INTO causal_graph_versions(investigation_id, version, graph_hash, graph_json, created_at) VALUES (?, ?, ?, ?, ?)`)
      .run(investigation.id, nextVersion, digest, JSON.stringify(graph), this.now());
  }

  checkpointWal():void {
    const results=this.db.pragma("wal_checkpoint(TRUNCATE)") as {busy?:number}[];
    if(results.some((entry)=>entry.busy))throw new Error("SQLite WAL checkpoint incomplete.");
  }

  rawForTests() { return this.db; }
}

export function openInvestigationRepository(options: SQLiteRepositoryOptions = {}): InvestigationRepository { return new InvestigationRepository(options); }
