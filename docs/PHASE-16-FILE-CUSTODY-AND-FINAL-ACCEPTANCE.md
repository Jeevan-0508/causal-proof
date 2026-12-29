# Phase 16 — actual source file custody and final local acceptance

## What an investigator can do

In a fresh authenticated case, open **Evidence intelligence** and choose
**Retain source file**. Provide declared source, title, evidence type, claimed
ISO-8601 observation time, analyst rationale and optionally same-case
contradictory records. Select one nonempty UTF-8 `.txt`, `.log`, `.csv` or
`.json` file, at most **64 KiB**. A file is sent only on the explicit
**Record evidence** action. The existing paste-text path remains available.

The server accepts exactly one text or attachment input. Attachment JSON
contains only a filename, declared media type and canonical base64 original
bytes. The server validates UTF-8, strict size, allowed filename extension and
declared media type, rejects binary/control characters, recomputes byte count
and raw SHA-256, preserves exact original bytes (including BOM and CRLF), and
generates the evidence ID, canonical payload hash, available/created timestamps,
immutable history and actor attribution. There is no filesystem path input,
archive expansion, JSON/CSV evaluation or execution, MIME sniffing or
automatically interpreted source truth. The same source and same raw bytes
cannot be entered twice in the same case even under different filenames;
different declared sources do not establish independent corroboration.

Open the retained record to inspect the text, original byte hash and size.
Current/historical JSON and portable package export preserve exact original
bytes and proof (canonical base64, SHA-256 of decoded bytes, byte count as a
decimal string in the existing string-valued evidence payload); PDF includes filename, size and original-byte hash but does
not embed the base64 data. Shared state/package verification decodes and hashes
the bytes again, checks exact size, declared metadata and decoded text, and
rejects inconsistent raw-byte proof even if canonical evidence hashes were
recomputed. The original source file content is never executed. Treat any
export as untrusted evidence: opening external CSV/JSON/text in another
application may carry different risks.

This is local preservation of submitted bytes, not a trusted acquisition of
the original external source, true MIME or source identity, forensic image,
legal chain of custody, a virus scanner or independent proof of authenticity.
Do not place credentials or unapproved personal/customer data in a pilot.
Secret-like-text screening is a heuristic, not exhaustive DLP.

## End-to-end local acceptance

The full-stack investigator is installable from source, with Node.js 22.12+/24
and the committed lockfile. Follow
[private local deployment](PRIVATE-LOCAL-DEPLOYMENT.md), not the separate
[static showcase](../README.md#public-showcase). The following commands are
the local candidate verification checklist:

```sh
npm ci
npm test
npm run lint
npm run typecheck
npm run build
npm run test:smoke:local
npm run build:showcase
npm run verify:showcase
npm run test:pages:rollback
npm run hash:showcase
npm audit --audit-level=high
npx playwright install chromium
npm run test:e2e
npx playwright test -c playwright.import.config.ts
npx playwright test -c playwright.showcase.config.ts
```

The dedicated Linux `test:smoke:local` command starts the actual optimized
production-build application on an ephemeral loopback port with generated
temporary credentials and separate private data/key/anchor/restore directories;
it tests anonymous/disabled-OIDC refusal, authentic administrator bootstrap and
login, case creation, exact source-file custody, current report, local key
registration/signed checkpoint, portable CLI verification with an independently
supplied public key, and encrypted backup/restore. It then stops that exact
process group, checks the port is closed and removes only its disposable data.
No public network exposure or operator data. It already passed 14/14 checks
in the development environment; final clean-room validation is recorded in
the final release evidence document.

The expanded authenticated Playwright scenario includes exact byte custody,
graph hypotheses and cross-case isolation. Prior Phase 12 and 13 real
Windows Chrome proofs passed. The corrected Phase 16 archive also passed
actual independent Windows Chrome 159.0.8154.108 full app/mobile 9/9,
authenticated import/file custody/graph 1/1 and static showcase 4/4 (all exit
0, fourteen browser tests). The full app initially reproduced an actual
viewport overflow defect in the evidence drawer, which was corrected and
then retested successfully. See [final local technical candidate](FINAL-LOCAL-TECHNICAL-CANDIDATE.md)
for exact archive identities, clean-room runs and browser evidence.

See [Phase 15](PHASE-15-PRIVATE-SECURITY-AND-RECOVERY.md) for genuine local
Keycloak/OpenBao technical proofs and bounded production gaps, and
[local model validation](LOCAL-MODEL-VALIDATION.md) for actual Qwen failures
and the distinct native Codex batch success. Production deterministic reasoning
remains independent from any model; optional provider experiments disabled by
default. External audited security, actual enterprise deployment/IdP/HSM,
source truth, calibrated investigation quality, privacy and real users remain
unverified gates. No public release or Pages deployment is implied by a source
archive.
