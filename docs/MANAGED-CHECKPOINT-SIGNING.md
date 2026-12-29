# Managed checkpoint signing (optional local pilot)

Causal Proof's default local-file Ed25519 signer remains available without any managed-provider configuration. This optional mode moves the **checkpoint signing operation** into a separately provisioned OpenBao Transit key. It does not move application data, create a general signing endpoint, configure a production KMS, supply trusted time, or establish source truth.

## Configure an operator-controlled local provider

This path supports a non-root Linux service process, OpenBao Transit Ed25519, and a fixed loopback TLS endpoint. Provision a separate provider instance and dedicated key named **`causal-proof-checkpoint`** with `exportable:false`, `allow_plaintext_backup:false`, `derived:false`. Disable automatic rotation during the pilot; provision and register each new pinned key version explicitly. Give the app only a short-lived sign-only token with policy:

```hcl
path "transit/sign/causal-proof-checkpoint" {
  capabilities = ["update"]
}
```

Provider administrators manage creation, rotation, token issuance and revocation out of band. Do not give the app administrator credentials, key read/export, backup, token creation, other-key or rotation permissions. Trust the CA and actual key-version public SPKI obtained independently by the operator. **Never** derive the application's pin from an unverified response supplied by an arbitrary caller.

Place config, CA PEM and token in an owner-only directory (`0700`); files must be owned by the service UID, regular non-symlink files with no group/other access (e.g. `0600`), single hard-link count, and absolute canonical paths. Example config (values are placeholders, not actual credentials):

```json
{
  "mode": "openbao-transit-v1",
  "url": "https://127.0.0.1:8200",
  "caPath": "/path/to/private/provider-ca.pem",
  "tokenPath": "/path/to/private/sign-only-token",
  "keyVersion": 1,
  "keyId": "transit-checkpoint-v1",
  "publicKey": "<canonical base64url-encoded Ed25519 SPKI DER>"
}
```

Point `CAUSAL_PROOF_MANAGED_TRANSIT_CONFIG` to the absolute private config file. Configure `CAUSAL_PROOF_ANCHOR_DIR` as a separately protected directory outside the database directory boundary. Keep token, provider configuration, keys and anchors out of Git and portable investigation exports. No provider secret enters SQLite, browser state, an audit checkpoint or command-line arguments. A configured path that is empty, malformed or unreadable fails closed – it does **not** enable local private-key generation/signing. Omission of the variable intentionally selects the existing local-file mode.

## Explicit public registration and publication

Use an authenticated administrator session and valid CSRF token to send:

- `POST /api/security/keys` JSON `{"action":"register_managed"}`. The server registers only the exact independently configured public pin, under the explicit version-specific key ID. This is not a provider health check. Registration is idempotent for the same active public key; a conflicting or revoked registry entry is rejected.
- `GET /api/security/keys` returns the public key registry and `signingMode:"managed_transit"`. The ordinary local rotation action is rejected with HTTP 409 in managed mode. Registration must be explicit, either through this authenticated API action or a mode-aware administrator control; it must not be automatic.
- An authorized administrator or case lead with current CSRF-protected session sends `POST /api/security/anchor` with exactly `{"investigationId":"<case-id>"}`. No payload or alternate key version can be supplied by the caller. The application builds the exact checkpoint manifest from its own SQLite ledger, verifies current integrity, checks the active/pinned registry key, and sends only the UTF-8 bytes of the existing `hashCanonical(manifest)` to the fixed version of the dedicated Transit key.
- The server validates the returned canonical 64-byte Ed25519 signature, version and public pin. After the asynchronous provider call it reauthorizes the same HTTP identity/session, checks the actor and key are still authorized, checks the schema and ledger prefix, verifies the envelope/signature, and only then publishes to the anchor store. New events after the signed prefix remain unanchored.
- The operator key and anchor POST requests are bounded to 20 KiB including streamed bodies without Content-Length. The provider request is bounded to a 5-second deadline and 8 KiB response, TLS 1.3 with explicit CA and host verification, direct HTTPS loopback, without redirects, external URL selection or retry. Wrong scope, invalid signature/version, token revocation, provider outage, revoked local key or changed signed prefix reject publication, without a local signing fallback.

Historical checkpoints remain verifiable against the existing trusted public-key registry. To rotate the managed key, coordinate provider rotation and update the independently obtained version-specific public key pin and keyId (`transit-checkpoint-vN`), then explicitly register that public key; revoke the prior key according to your security policy. The application does not manage provider rotation or token lifecycle. The pinned key and provider CA/token directory are operator trust boundaries. Provider sign-only credentials still authorize signing at that specific raw Transit endpoint if stolen; this is not hardware-backed protection or a whole-host sandbox.

Filesystem publication and SQLite bookkeeping are distinct sinks. A process/storage failure between them can leave an external signed checkpoint needing operator reconciliation; the app does not silently overwrite an existing checkpoint or promise cross-store atomicity.

## Verification

Run the focused automated tests:

```sh
npm test -- tests/managed-checkpoint.test.ts
npm run typecheck
```

The optional genuine provider proof uses the checksum-verified OpenBao 2.7.4 Linux x86_64 binary from the previously verified distribution. SHA256: archive `07da74902ea02b35acf06dd5e446e02fd8dd982f82ca06a0ae6c4e27a38d0cd4`; extracted binary `5c89a3f9548bcde54f33f2c55b7eb378814d100c63a7ce8f332ba9330f9ec04a`. The test independently checks binary digest/version and requires explicit opt-in via `CAUSAL_PROOF_OPENBAO_PROOF_BIN`, an absolute path:

```sh
CAUSAL_PROOF_OPENBAO_PROOF_BIN=/path/to/verified/bao npm test -- tests/managed-checkpoint.test.ts tests/managed-checkpoint-openbao.test.ts
```

**Recorded local proof:** OpenBao 2.7.4 actual loopback dev-TLS process in disposable scratch with randomly created synthetic root/scoped tokens and non-exportable Ed25519 key. The sign-only policy rejected signing with another key, key metadata/export/backup/rotation. A wrong-scope token and local read-only auditor were denied; the authorized authenticated Causal Proof API created a checkpoint verified under the independent pinned public SPKI. Token revocation and an actual provider shutdown rejected further publication; previous anchor bytes, ledger length and checkpoint record count remained unchanged. No local private-key directory was created. Process stopped and disposable test files were removed. Focused combined suite, including existing local signing/security tests, **16/16 passed** (9 focused managed-boundary/body/ledger tests, 1 actual provider proof, 6 existing security tests), typecheck and lint passed. Both local and managed checkpoint creation refuse to sign and publish a repository that fails integrity verification; the local signer also verifies the signature against the active registered public key.

This proof establishes an isolated software-provider boundary and actual sign-only policy under a local synthetic test, not a production HSM, independent organizational key custody, complete enterprise key lifecycle, public deployment, independently audited security, or valid real-enterprise evidence. The test deliberately does not provision real credentials or start a public service. Real operator deployment, backups/retention, production identity, service isolation, monitored network/TLS configuration, managed HSM/KMS, independent security review and consenting pilots remain separate gates.
