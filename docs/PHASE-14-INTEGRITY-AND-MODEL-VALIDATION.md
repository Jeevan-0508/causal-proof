# Phase 14 — reproducible verification and independent model experiment

## Portable package and local custody verification

The shared offline/server verifier rejects malformed nested arrays instead of
throwing, validates both retained and original evidence payload hashes and
history bindings, current graph/version hashes, historical replay known
snapshots, branch identity, and complete deterministic simulation outcomes.
Rehashing an altered manifest is not enough to pass. Restoring a previous
graph content hash is a legitimate new revision, not a duplicate identity.
Legacy replay artifacts that fail the stricter reconstruction must be retained
and reviewed/recomputed rather than silently altered.

New case creation and every state save bind canonical investigation metadata
and records into the attributed local ledger. Local verification also compares
the currently stored graph revision/hash, evidence payloads and secondary
evidence/mutation indexes to the canonical state. A legacy ledger without an
initial/current state hash is identified as authenticity unknown, not silently
upgraded. Case identity is restricted to ASCII letters, numbers, hyphens and
underscores for safe file naming. Checkpoints use exclusive publication rather
than overwriting an earlier checkpoint at the same sequence.

Run the shared verification against a local exported JSON package after `npm ci`:

```sh
npm run verify:package -- package.json
npm run verify:package -- package.json --checkpoint checkpoint.json --public-key independently-obtained-public.pem
```

The first command verifies self-consistency only. The optional key must be
obtained independently from the operator, not from the untrusted package. The
second command verifies the exact signed Ed25519 manifest and ledger prefix;
events appended after that checkpoint remain explicitly unanchored. It rejects
an altered unsigned envelope, wrong key, invalid count/sequence and prefix
replacement. The CLI uses the same reviewed TypeScript verifier as the server
and loads trusted local source via the locked TypeScript dev dependency. It
does not execute package contents or access any network. No claimed source
truth, trusted time, legal custody, or compromised-host resistance.

## Stronger causal-claim boundary

An explicitly analyst-declared interventional model label is not sufficient
to establish causation; all referenced intervention evidence must be active.
Challenging or withdrawing intervention evidence now persists successfully and
downgrades the associated hypothesis even if other support remains active.
An unresolved analyst hypothesis is not silently promoted to established.
Potential confounders and active contradictory records withhold established
status; an established label remains a declared model assessment, not an
independent scientific conclusion. Later intervention evidence references are
outside the decision-time snapshot.

## Independent local-model path

See [local model validation](LOCAL-MODEL-VALIDATION.md). The optional synthetic
experiment is separate from the production deterministic copilot. It requires
an explicit command and an already-installed model; no external provider,
model download, private evidence, or automated external action is authorized.
A model output is independently checked for structural and scoped evidence
constraints. Native model observations will be recorded separately, including
failures. Neither passing a synthetic fixture nor deterministic constraint
verification validates semantic causal reasoning in real investigations.

## Local validation

Phase 13 actual Windows Chrome proof: exact source archive, private isolated
database, expanded authenticated scenario, 1/1 test (12.7 s, total 19.4 s),
including creating case-specific nodes, linking retained evidence and reopening
independent cases. Chrome 159.0.8154.108. This is separate from Phase 14
model experiments.

Consolidated local Phase 14: 98/98 tests (19 files), lint 90 source files,
TypeScript, Next production build and showcase build/verification passed.
Full npm audit returned zero known findings at the validation time. Package
tests invoke the actual CLI on a valid package, an independently signed
checkpoint prefix, an altered envelope and wrong key. Local-model tests use an
ephemeral HTTP server to exercise real loopback protocol and deterministic
output scoring (8/8); this is not yet a genuine installed model invocation.
