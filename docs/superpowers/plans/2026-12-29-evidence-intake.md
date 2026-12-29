# Evidence intake implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:executing-plans.

**Goal:** Add authentic case-scoped evidence intake from bounded human text.
**Architecture:** Strict draft parser + server-constructed canonical EvidenceRecord,
transactional persistence + dedicated authenticated POST, client form with explicit
limitations. Existing schema remains readable; ordinary case-create and generic
PUT deny bypasses.
**Tech stack:** Zod, Next.js routes, existing SQLite ledger and React UI.
**Spec:** docs/superpowers/specs/2026-12-29-evidence-intake.md

- [x] RED API tests: ordinary account can add draft; server time/hash/ID; rejects
      full client record, unknown fields, future observation, duplicates, unknown
      contradiction, cross-case access, generic PUT tamper and ordinary create
      containing evidence. GREEN strict draft handler + repo transaction and route guard.
- [x] RED domain/repository tests: timestamp and hash bindings, new evidence excluded
      from previous decision-time replay, actual ledger attribution, unchanged
      existing evidence and independent cases. GREEN as needed.
- [x] Extend existing authenticated browser test with evidence form, reload and
      isolation, no browser fallback claims if unavailable. Include duplicate error.
- [x] Document sample and trust boundary; run full tests/lint/typecheck/build/audit;
      package exact validated local source only. No push.
