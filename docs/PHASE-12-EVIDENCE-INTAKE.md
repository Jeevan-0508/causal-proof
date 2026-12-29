# Phase 12 — case-scoped evidence intake and local custody

After [creating a fresh case](PHASE-11-INVESTIGATION-INTEGRITY.md), open
**Evidence intelligence** and fill in the evidence form: classification, title,
source reference, claimed observation time (ISO 8601 with offset), rationale,
and exact source text. Optionally select evidence records from this same case
which the submitted statement contradicts. Start with a synthetic statement.
Choose **Record evidence**, open the new evidence record and inspect the
retained text, original hash, source, claimed observation and actual server
availability. Status, history and classification are not independent validation.

Example draft for an authorized investigator:
```json
{
  "type": "reported_claim",
  "title": "Operator statement",
  "source": "fixture://operator-statement",
  "observedAt": "2026-04-08T08:00:00Z",
  "rationale": "Retain the reported incident for independent review.",
  "text": "Synthetic operator reported unavailable service.",
  "contradictsEvidenceIds": []
}
```

The authenticated `POST /api/investigations/{id}/evidence` accepts this strict
JSON draft only. It requires an authorized session, CSRF token and case mutation
permission. A 160,000-byte streamed body cap applies even without a
Content-Length header; source text is capped at 32,000 characters, title 240,
source 1,000, rationale 2,000, contradiction references 50. Credentials and
secret-like content are rejected using the existing package safety check, not
an exhaustive DLP system. Do not upload sensitive real records to the demo.

The server generates the record ID, availability/creation timestamp, canonical
payload hash, original payload/hash, initial status and creation history. It
rejects a future claimed observation, unknown or duplicate contradiction IDs,
and identical original payload hash with the same source reference in the same
case. The same text from a different declared source is allowed; corroboration
is not automatically established. The exact submitted text is kept inside the
canonical JSON payload, not a byte-for-byte representation of an external file.
The record and attributed custody ledger event are committed together.
Previously created evidence is not rewritten through a general case save.
Ordinary creation is event-only; the exact known synthetic template is an
explicit exception. Verified portable-package import is a separate historical
artifact path, not acceptance of an arbitrary client-authored intake record.

Current report cutoff is generation time, so newly retained evidence is shown.
A selected historical replay uses its actual earlier cutoff; a later submission
is not treated as knowledge available to the historical investigator. Report
summary now describes the selected case instead of hardcoded demo narrative.
From the private UI, the report uses the chosen decision cutoff only when the
Decision replay module is selected.

## Verification

- 68/68 automated tests, Node 24, including authenticated real route/SQLite
  tests of new evidence, server attribution/hash/time, source duplicate,
  contradiction references, case authorization, actual body size, backdated
  claims, ordinary-create/full-record/PUT bypass rejection, current vs
  historical report evidence.
- Lint 80 source files, TypeScript, Next production build and showcase
  build/verification, npm audit 0 known findings at test time.
- Authenticated browser specification extended for actual case entry, source
  form, evidence drawer, same-filename second case and reload isolation. Independent Windows validation of the exact Phase 12 archive passed 1/1
  (actual Chrome 159.0.8154.108, Node 24.21; test 10.8 seconds, total 18.1
  seconds). The isolated loopback test server was confirmed closed afterward.
  Re-run the browser test after later changes:
  `npx playwright test -c playwright.import.config.ts`.

## Boundaries and next step

No file execution, arbitrary source collection, remote network access, source
truth proof, identity of an original author or pre-intake custody proof. This
is a local chain of submitted source statements. An investigator may explicitly
challenge/withdraw/restore a record; the original payload remains recorded.
Binary artifact hashing/storage, governed redaction, external anchoring of
custody, independent security assessment, validated investigation quality and
consenting pilots remain distinct future gates. Next build the real hypothesis
workbench and historical graph isolation; then run multi-domain evaluation.
