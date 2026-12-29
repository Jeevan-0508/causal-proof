import { expect, test } from 'vitest';
import { demoInvestigation } from '../lib/domain/demo';
import { replayDecisionPoint } from '../lib/domain/replay';
import { buildForensicTimeline } from '../lib/domain/workbench';
import { evaluateSyntheticDataset, syntheticEvaluationDataset } from '../lib/copilot/evaluation';

test('late-ingested alert without explicit knowledge time is excluded from historical replay and timeline', () => {
  const c=structuredClone(demoInvestigation); const alert=c.events.find(e=>e.id==='evt-004')!;
  delete alert.knowledgeAt;
  alert.ingestedAt='2026-04-08T11:00:00+00:00';
  const replay=replayDecisionPoint(c,'decision-evt-006');
  expect(Date.parse(alert.ingestedAt)).toBeGreaterThan(Date.parse(replay.knowledgeCutoff));
  expect(replay.knownEventIds).not.toContain(alert.id);
  expect(buildForensicTimeline(c,replay.knowledgeCutoff).find(e=>e.id===alert.id)?.excludedByCutoff).toBe(true);
});

test('impossible expected evidence is not credited as covered', () => {
  const dataset=syntheticEvaluationDataset();
  const modified=dataset.map(c=>({...c,expectedEvidenceIds:['nonexistent-evidence']}));
  const result=evaluateSyntheticDataset(modified);
  expect(result).not.toEqual(evaluateSyntheticDataset(dataset));
  expect(result).toHaveProperty('expectedEvidenceCoverage', { numerator:0, denominator:4, rate:0 });
});

test('claims with no citations are unsupported and not valid citations', () => {
  const dataset=syntheticEvaluationDataset().slice(0,1);
  dataset[0].investigation.evidence=[];
  const result=evaluateSyntheticDataset(dataset);
  expect(result.claimDenominator).toBeGreaterThan(0);
  expect(result.citationValidity.numerator).toBe(0);
  expect(result.unsupportedClaimRate.numerator).toBe(result.claimDenominator);
});

test('fresh import produces unique independent cases with no inherited analytical data', async () => {
  const { createImportedInvestigation } = await import('../lib/domain/import');
  const event={...demoInvestigation.events[0],id:'unrelated-event',summary:'Synthetic outage'};
  const a=createImportedInvestigation([event]);
  const b=createImportedInvestigation([event]);
  expect(a.id).not.toBe(b.id);
  expect(a.id).not.toBe(demoInvestigation.id);
  expect(a.events).toEqual([event]);
  expect(a.evidence).toEqual([]);
  expect(a.causalNodes).toEqual([]);
  expect(a.causalEdges).toEqual([]);
  expect(a.controls).toEqual([]);
  expect(a.status).toBe('open');
});
