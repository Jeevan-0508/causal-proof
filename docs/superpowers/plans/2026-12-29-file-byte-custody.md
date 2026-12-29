# File-byte custody release implementation plan

**Goal:** Enable actual bounded UTF-8 source-file capture with deterministic byte verification and release the fully documented local candidate for independent review.
**Architecture:** Extend strict evidence draft with exclusive file form; raw bytes
and canonical payload jointly bound through existing SQLite/ledger. Report and
portable verification call the same byte-proof function.
**Spec:** docs/superpowers/specs/2026-12-29-file-byte-custody.md

- [x] RED actual authenticated route: exact raw bytes with CRLF/BOM, raw hash,
      server time/identity, duplicates across filenames, binary/invalid UTF-8,
      unsupported MIME/name/path, noncanonical base64, oversized file, mixed text
      and file, supplied hash, untrusted metadata, cross-case denial.
- [x] GREEN bounded strict parser, original/canonical payload proof, same-case
      duplicate enforcement, secret-like decoded text check, persistence and
      package verification. RED tampered raw bytes with recomputed canonical
      envelope; GREEN fail closed.
- [x] UI file input supports explicit selection and evidence entry; show byte
      proof and payload, no base64 in PDF. Extend real browser scenario.
- [ ] Verify full suite, pinned provider integrations, launch production-style
      isolated loopback from clean source, record exact commands/results and
      existing multi-model pass/fail evidence. Package clean source and
      operational instructions. No remote push until user-approved full gate.
