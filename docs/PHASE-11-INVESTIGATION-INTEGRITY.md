# Phase 11 — investigation integrity foundation

The private authenticated workspace now creates a fresh event-only case rather
than cloning the active case. An investigation ID is randomly generated, so even
a repeated filename creates an independent case. The server persists the case
and grants the creating authorized identity membership. Existing investigations
and stored evidence are not rewritten.

## Try it locally

1. Install Node.js 22 or 24, clone the repository and run `npm ci`.
2. Configure a new private `CAUSAL_PROOF_DB_PATH` and an explicit
   `CAUSAL_PROOF_BOOTSTRAP_TOKEN` (operator-generated secret; no default).
   Keep demo mode disabled. Run `npm run dev -- --hostname 127.0.0.1`.
3. Open http://localhost:3000. Use the bootstrap form to create your
   administrator, then sign in. Limit the server to the local trusted machine.
4. Save the following deliberately synthetic example as `outage.json`:

```json
[
  {
    "id": "outage-001",
    "kind": "observation",
    "occurredAt": "2026-04-08T08:00:00Z",
    "detectedAt": "2026-04-08T08:10:00Z",
    "ingestedAt": "2026-04-08T12:00:00Z",
    "actorId": "operator-test",
    "accountId": "service-test",
    "summary": "Synthetic service outage",
    "sourceRef": "fixture://outage",
    "attributes": {}
  }
]
```

5. Import it from the initial no-investigation screen or **Import events** in
   an existing case. Use the investigation library to switch cases. Reloading
   a case uses its authorized persisted ID and fetches fresh state. Do not
   import confidential real data into the demonstration environment.
6. Evidence, hypotheses, decisions and controls are independent case data.
   An event import is not verified evidence. Empty evidence/graph/replay
   modules state that nothing has been established; the counterfactual
   simulation button is disabled with no selected applicable control. The
   imported transaction total is not established loss. The server's existing
   currency schema is EUR-only; do not interpret other currency amounts as EUR.

## Correctness changes

- Detection is distinct from investigator availability. Explicit knowledge
  time remains authoritative; if absent, ingestion is the conservative shared
  fallback in replay, forensic timeline and authoritative reports. Historical
  recorded data is not altered. Existing stored replay records are historical
  artifacts and may reflect earlier behavior; re-evaluate using the new rule.
- Citation validity requires at least one valid reference per claim, and
  references must be in the relevant authorized historical evidence set.
  Distinct expected evidence IDs are now measured as coverage rather than
  ignored. The synthetic fixture's actual expected coverage is 7/9, not 100%.
  No source authenticity, semantic truth, causality or human-labeled accuracy
  is inferred from this metric.
- Import rejects empty and duplicate event IDs; the existing size/schema limits
  remain. Imported events are independent, with no inherited analytical state.
  Dedicated demo identity cannot create ordinary cases through the case-create
  API. Demo data remains in its isolated test process.
- Scope is intentionally limited: existing evidence/hypothesis tools apply to
  the new case, but event import is not an evidence collection workflow and
  full versatile evidence ingestion, dynamic graph visualization, and reliable
  historical graph reconstruction require further work. The original static
  demo graph is shown only in its synthetic case.

## Verification and release gates

Run:
```sh
npm ci
npm test
npm run lint
npm run typecheck
npm run build
npm run build:showcase
npm run verify:showcase
npm audit
npx playwright install chromium
npm run test:e2e
npx playwright test -c playwright.import.config.ts
```

Local Node 24 verification: 64/64 tests, lint (78 source files), TypeScript, Next production build and showcase build/verification passed.

The regression suite reproduces late-ingested event hindsight, ignored expected
evidence labels, vacuous citation validity and cross-case risk. Authenticated API
tests create/read/list two independent cases and reject ordinary creation from
the synthetic demo identity. A separate Playwright project uses a fresh database,
demo mode disabled, bootstrap-created ordinary account, two same-filename event
imports, case reload/switch and empty module states. Local cloud Chromium was
unavailable (missing executable; pinned browser download HTTP 403), so browser
execution is a CI acceptance gate, not a local success claim. The unused jsdom
dev dependency was removed rather than force-upgraded; production and full npm
audit reported zero known findings at the validation time.

## Next milestones

1. **Evidence ingestion and chain of custody:** explicit source provenance,
   file hashes, transformations, deduplication, availability and human review.
2. **Real investigation workbench:** dynamic case-specific graph, competing
   hypotheses and falsification, historical graph/version selection without
   future leakage, source/reliability limitations.
3. **Investigation quality:** independent labeled scenarios across domains,
   adversarial tests and independent human review, report verification.
4. **Deployment gates:** scoped pilot with consenting investigators, genuine
   enterprise identity/key provisioning, privacy/retention, external security
   review and operational recovery. Do not claim production readiness, validated
   causal identification, or automated fault attribution on current evidence.
