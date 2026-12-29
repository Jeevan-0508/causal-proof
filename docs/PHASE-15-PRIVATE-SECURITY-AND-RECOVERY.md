# Phase 15 — locally validated identity, signing custody and recovery

This milestone hardens the operator-controlled private workflow. Existing
password-based authentication and case permissions remain the baseline;
no new real identity, credentials or externally accessible service is supplied
by default.

- **Recovery:** SQLite online backup, authenticated AES-GCM v2 envelope,
  bounded encrypted backup/restore, private temporary plaintext, CSRF-protected
  administrator POST, verified exclusive no-overwrite publication, independent
  restored session revocation and active original database unchanged. A
  publication-race regression proves the other writer's target is preserved.
- **Integrity gates:** existing local ledger/current-state failure blocks later
  case save/replay/branch/export instead of legitimizing tampered state with
  a fresh hash. Local/public checkpoint creation refuses a corrupt ledger.
- **Local launcher:** explicit private paths, separate anchor/key/database
  roots, strong first-run bootstrap configuration, loopback-only production
  bind, no demo/environment fallback, POSIX owner/mode check.
- **Optional OIDC login bridge:** live validated provider access token,
  independently pinned ES256 public key, exact issuer/audience/client/scope/
  tenant/subject, TLS introspection and static existing local identity mapping.
  Default disabled; local roles override provider claims. Actual Keycloak
  authorization-code PKCE, wrong verifier/client/ID token denial, local
  read-only RBAC, unrelated case denial, upstream logout and provider outage
  denial for fresh exchange, local user disablement. Local session ≤60 seconds
  and ≤upstream expiration; upstream revocation is **not** per-request for an
  already issued bounded local session.
- **Optional managed Transit signing:** fixed scoped checkpoint key,
  operator-provisioned independent public anchor, TLS, dedicated restricted
  provider token, non-exportable software Ed25519 key, signature validation
  and same-session authorization recheck before publication. No local private
  key fallback from configured managed mode. Actual OpenBao restricted
  key policy rejects export/rotate/other-key operations, wrong-scope token,
  read-only actor, revoked token and provider outage. Existing checkpoint and
  ledger remain unchanged in denial cases. The administrator explicitly
  registers the pinned managed public key; the UI exposes the active mode.

Operator guides: [private local deployment](PRIVATE-LOCAL-DEPLOYMENT.md),
[backup recovery](BACKUP-RECOVERY.md), [OIDC bridge](OIDC-LOCAL-BRIDGE.md),
[managed signing](MANAGED-CHECKPOINT-SIGNING.md).

## Evidence and limits

- Consolidated default local suite: 118 passed, two explicitly gated real
  provider proofs skipped by default (120 total). Lint 103 source files,
  typecheck, production build and showcase build/verification passed.
- Genuine isolated Keycloak 26.8.4 proof 1/1, 32.4 seconds, on checksum-verified
  existing official distribution; no real user, production account or remote
  service. See OIDC guide for actual PKCE/introspection/revocation/RBAC cases.
- Genuine isolated OpenBao 2.7.4 proof 1/1 against checksum-verified official
  binary. Focused managed/local signing/security tests 16/16, including actual
  wrong-scope/revocation/outage and no-publication outcomes. See managed guide.
- Both provider processes and synthetic credentials/temporary fixture files
  were cleaned up. Neither provider is bundled or activated by default.
- Actual different-family model evaluation evidence is recorded separately:
  Qwen 0.5b 0/4, Qwen 1.5b 1/4, OpenAI native Codex batch 4/4. The Qwen
  results are failed experiments, not hidden. No actual Llama or Claude model
  invocation is claimed for Causal Proof.

This is a demonstrated **private local technical preview**, not production
SSO, instantaneous upstream revocation, hardware-backed signing, independent
custody of a deployed enterprise service, externally audited compliance,
validated legal chain of custody or real-user acceptance. External
independently administered IdP/MFA, TLS ingress, managed HSM/KMS, storage
rollback controls, privacy/retention, external security review and consenting
enterprise pilot are separate acceptance gates. Final clean-room release and
UI validation follow in the next phase; no repository publication yet.
