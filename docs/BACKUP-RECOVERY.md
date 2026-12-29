# Backup and recovery

New backups use version 2 of `causal-proof-encrypted-backup`: AES-256-GCM,
random salt/IV, scrypt-derived encryption key and authenticated metadata
(format, version, algorithm, KDF, schema version, creation time, salt, IV).
The existing version 1 format remains readable for deliberate recovery, but
its historical metadata was not authenticated; the restored database's actual
schema must still match. No default passphrase exists.

Whole-workspace creation and restore are administrator-only, regardless of case membership. Case-scoped export is a separate permission. Existing backups may contain legacy event-custody records that cannot pass the new integrity contract. Preserve original bytes and anchors; see [safe legacy upgrade](INVESTIGATION-INTEGRITY-HARDENING.md).

## Procedure

1. Restrict the service to its private loopback operator. Use an administrator
   and a unique passphrase of 16–1024 characters. The backup covers **all cases,
   identity records and security metadata in this workspace**, not one case.
2. Open **Security workspace → Create encrypted backup**. Backup creation is
   an authenticated, CSRF-protected POST to `/api/security/backup` with
   `{"action":"create","passphrase":"<operator secret>"}`. Do not send a
   secret in a URL/header/log. The response is no-store. Never paste the
   passphrase into a shell history or documentation.
3. SQLite's online backup API reads a consistent snapshot, including the
   committed WAL state. A private temporary copy is checked for structural
   SQLite and case integrity before encryption. Store the encrypted JSON
   separately from live storage. Current bounded pilot supports snapshots up
   to 12,000,000 bytes; larger data needs a separately designed strategy.
4. Configure `CAUSAL_PROOF_RESTORE_PATH` as a clean separate private target
   (not the active DB or a path inside its directory). Submit an authenticated
   CSRF-protected POST with `{"action":"restore","backup":<encrypted JSON>,"passphrase":"<operator secret>"}`.
   No restore is automatic.
5. The restore decrypts into a private, same-filesystem temporary directory,
   verifies actual SQLite physical/foreign-key consistency, schema, canonical
   case/ledger integrity and migration state, revokes all restored sessions,
   completes the WAL checkpoint, fsyncs the candidate file and exclusively
   publishes the complete candidate using a no-replace hard link. Existing
   targets (including a concurrent writer's target) are never overwritten or
   removed. A filesystem without the required exclusive link operation fails
   closed; no unsafe rename fallback.
6. Active DB remains unchanged. Do not automatically point the running service
   at restored data. Have an operator review account/role state (backups can
   predate revocations), verify independently retained anchors and key
   applicability, explicitly select the restored database and restart. Users
   must authenticate again. Keys in the local file or managed provider are
   not included in the DB backup; separately protected key and recovery
   procedures are required.

Wrong passphrase, altered v2 metadata/tag/ciphertext, malformed formats, existing
targets, invalid database state and post-restore consistency failures are
rejected. Private temporary plaintext is removed in normal cleanup; this is
**not** a secure erasure or crash/power-loss guarantee. On Windows, the operator
must configure private ACLs; POSIX modes are not a Windows access-control proof.

## Limitations

This is bounded local recovery, not an enterprise backup service, rollback-proof
hardware or independently managed disaster recovery. In particular a historical
encrypted database may still contain previous passwords, memberships and key
metadata; external trust and operator review are required before promotion.
Backup encryption does not solve key compromise, passphrase loss, tampering
before backup, secure deletion, data-retention obligations, or off-site storage.
