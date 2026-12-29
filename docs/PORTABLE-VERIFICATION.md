# Portable verification

`npm run verify:package -- path/to/package.json` performs offline structural, ledger, semantic, cross-reference, mutation, graph, replay, branch, simulation, copilot citation, review, and manifest checks. Failures use stable codes such as `MUTATION_SET_MISMATCH`, `REPLAY_HASH_MISMATCH`, `COPILOT_CITATION_INVALID`, and `MANIFEST_HASH_MISMATCH`.

An untrusted self-consistent package is not authentic. A checkpoint can be supplied with `--checkpoint` and its public key separately with `--public-key`; embedded keys are never trusted. Even a valid trusted checkpoint does not establish source truth.


Phase 14 uses the same deterministic verifier for the CLI and server, requires
`npm ci` for the locked source compiler, recomputes retained evidence and branch
outcomes, and checks historical replay scope. Restored graph content may share
an earlier hash while having a distinct revision. The checkpoint must be from
the application's signed manifest producer; the independent public key verifies
the anchored prefix and the output reports anchored/unanchored event counts.
See [Phase 14](PHASE-14-INTEGRITY-AND-MODEL-VALIDATION.md).

Current packages are version **1.1** with explicit event custody version 2. Version 1.0 packages lack the complete event-sequence binding and are unsupported by the current verifier. See [preservation and upgrade guidance](INVESTIGATION-INTEGRITY-HARDENING.md); do not rewrite or re-sign older artifacts to present them as verified under the new contract.
