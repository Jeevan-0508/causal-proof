# Private local deployment / operator handoff

The full-stack investigator workspace is intentionally private. GitHub Pages
serves only the synthetic static showcase; do not expose the database, private
APIs, authentication, backup or key directories publicly. A clean checkout
can run the entire application with Node.js 22.12+ or 24, npm and the locked
dependencies; no default user, secret or cloud provider is supplied.

## Prepare

1. Make a fresh checkout, review this document, then run `npm ci`,
   `npm test`, `npm run lint`, `npm run typecheck`, `npm run build`.
2. As a dedicated non-root service/operator account on a trusted machine,
   create three **distinct non-nested private directories outside the source**:
   database, keys, and anchors. On POSIX, make each owned by the operator
   and mode 0700, with sensitive files mode 0600. On Windows, restrict ACLs
   to the intended operator/service identity; the launcher checks path
   boundaries but cannot verify Windows ACL policy.
3. Export these explicit environment settings (example paths only):
   - `CAUSAL_PROOF_DB_PATH=/private/data/case.sqlite`
   - `CAUSAL_PROOF_KEY_DIR=/private/keys`
   - `CAUSAL_PROOF_ANCHOR_DIR=/private/anchors`
   - `CAUSAL_PROOF_PORT=3000`
   - `CAUSAL_PROOF_BOOTSTRAP_TOKEN`: generate a strong random token (at least
     32 characters) using the operator's secure secret-handling mechanism;
     never commit the value. Required for first run, close bootstrap after
     admin creation and remove the bootstrap setting from future runs.
   - Optional `CAUSAL_PROOF_RESTORE_PATH`: separate private clean directory
     and filename, distinct from all three roots. Only needed for deliberate
     recovery.
4. The launcher refuses demo mode, relative/missing roots, unsafe paths,
   nested roots, broad POSIX modes, new database without strong bootstrap
   configuration, or privileged port. Validate without starting:
   `npm run start:local -- --validate-only`.
5. Start with `npm run start:local`. It binds **127.0.0.1 only** with
   production-mode secure cookies and telemetry disabled, and uses no
   default remote service. Open the loopback address in a trusted local
   browser. For an actual deployment beyond local loopback, use an independently
   administered TLS/authentication boundary; do not change the bind address
   to make a local test accessible on the public network.
6. Bootstrap the first administrator, sign in, import a synthetic event case
   and retain source evidence. Review its graph, replay, current/historical
   report and portable verification. Test a read-only role against the same
   case. Verify a separate anchor and practice encrypted restore in a fresh
   target before any real data.

## Security and operations

- Operate the service as non-root with read-only application source and
  dependencies and private writable data. No service credentials in argv,
  source, logs, screenshots or backups. Restrict access to local source/DB
  and keys using OS ACLs; same-host administrator remains trusted.
- Local password/session RBAC is the baseline. Optional local provider
  experiments require explicit operator configuration, independent trust,
  and live verification. They do not prove actual enterprise SSO or HSM
  deployment.
- Keep package verification, independent checkpoint prefix verification and
  evidence source truth separate. Never assert that a valid chain proves
  truthful evidence or legal admissibility.
- Use [backup and recovery](BACKUP-RECOVERY.md) with revocation and independent
  anchor review; preserve encrypted historical backups, never overwrite a
  live database automatically. Backups cover all workspace data.
- Quiesce writes before key rotation/reprovisioning. Keep prior public trust
  keys, protect signing keys independently, verify prefix after each rotation.
  Monitor denied operations, unexpected integrity failures, and dependency
  advisories. Do not log raw evidence, passwords or tokens.
- Recovery/incident response: stop the service, preserve current data and
  anchors, restrict access, independently verify ledger/package, revoke
  suspected credential/key, create a separately reviewed recovery target.
  Do not 'repair' forensic history by editing a database.

## Gates beyond this pilot

A real production deployment requires an independently managed identity
provider and policy, phishing-resistant factors, trusted TLS ingress,
least-privilege service/KMS/HSM custody, storage durability and rollback
controls, retention/privacy review, independent security assessment, real
user acceptance and ongoing incident response. Local checks and synthetic
fixtures cannot establish compliance, causal truth or operational scale.
