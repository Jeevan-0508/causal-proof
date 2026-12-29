# Causal Proof — final local technical candidate

This candidate completes the six agreed implementation milestones locally:
fresh case isolation, attributable evidence intake, real graph/hypothesis and
historical workbench, deterministic package and scoped model evaluation,
private security/recovery, and exact file-byte custody with a clean-room
release smoke. It is an installable private **technical preview**, not an
enterprise-certified or generally validated causal reasoning platform.

## Install and try

Clone the existing repository. Use Node.js 22.12+ or 24, `npm ci`, and the
[private local deployment runbook](PRIVATE-LOCAL-DEPLOYMENT.md), including
explicit operator-owned database/key/anchor paths and first-run bootstrap
configuration. Use `npm run build` then `npm run start:local` for the
private 127.0.0.1 service. The static showcase is a separate synthetic
browser-only experience. The project is not published as a public npm package
or externally hosted full-stack service.

1. [Create a fresh event-only case](PHASE-11-INVESTIGATION-INTEGRITY.md).
2. [Retain a source statement](PHASE-12-EVIDENCE-INTAKE.md) or
   [an actual bounded source file](PHASE-16-FILE-CUSTODY-AND-FINAL-ACCEPTANCE.md).
3. [Author and review case-specific hypotheses](PHASE-13-HISTORICAL-GRAPH-WORKBENCH.md).
4. [Verify packages and checkpoint prefixes](PHASE-14-INTEGRITY-AND-MODEL-VALIDATION.md).
5. [Practice private recovery and optional provider configuration](PHASE-15-PRIVATE-SECURITY-AND-RECOVERY.md).
6. Run the exact acceptance commands in the Phase 16 guide, including
   `npm run test:smoke:local` from the production build on Linux.

## Clean-room verified implementation

On 29 December 2026, a fresh cloud directory was created from the exact
Phase 16 implementation source archive (commit
`6390625ca9b68621e525c73caad77870c358a8de`, tree
`a97baef92c3cc297a02e9a15ec48a24a45477ead`, ZIP SHA-256
`e2aa99dc8314ff78382d99426ecd407182420a32432344086d5e0de212542cb1`).
All 238 archive entries passed path/source-only inspection. No private data,
keys, runtime caches or generated database were included. This source is
the implementation tested below; final documentation and browser test-only
locator/timeout corrections are recorded separately.

| Check | Actual result |
| --- | --- |
| Locked fresh installation | 113 packages installed with `npm ci` |
| Default unit/integration suite | 120 passed, 2 explicit provider skips, 122 total |
| Genuine provider opt-in suite from same clean source | 2/2 passed (35.28 s total) |
| Repository lint | 105 source files passed |
| TypeScript and Next production build | Passed |
| Real isolated production-build loopback HTTP smoke | 14/14 checks passed |
| Static showcase build and allowlisted artifact verification | Passed, three files |
| Static rollback rehearsal | Restored known-good bytes, passed |
| Full npm audit at check time | 0 known findings |
| Tracked source secret pattern scan | No matches; separate hosted scanner still required |

The provider proof suite included actual checksum-pinned Keycloak 26.8.4
authorization-code PKCE, ES256/introspection, bounded local RBAC and upstream
logout behavior, and actual checksum-pinned OpenBao 2.7.4 restricted Transit
Ed25519 checkpoint signing, wrong scope, revoked credential and provider
outage refusal, with no silent local signing fallback. Direct provider proof
fixtures were stopped/cleaned. The local smoke used generated synthetic
operator credentials and an ephemeral loopback private database, checked raw
file hash, current report, actual signed-prefix CLI verification and encrypted
backup/restore, then stopped the service and removed its disposable state.

The generated static showcase manifest hash is
`b8c522f90bdff02d17e82bdb990938693bcd330cae2959e8f277dde7172e7322` at
this verified code state. The rollback rehearsal restored the previous local
artifact digest exactly. No Pages deployment was performed by this milestone.

## Model evaluation: observed, not advertised

The optional synthetic model path is not a production copilot provider.
Observed Windows Ollama Qwen2.5 0.5B scored **0/4** exact expected
labels/citations; Qwen2.5 1.5B scored **1/4** (two incorrect, one invalid).
Distinct-family OpenAI native Codex batch generated **4/4** exact matches
against the same deterministic fixture scorer. The batch comparison used a
different transport; these fixed cases do not establish general model
reliability. The authoritative investigation workflow remains deterministic,
local, and independent of those models. No actual Causal Proof Claude or
Llama invocation is claimed. See [model details](LOCAL-MODEL-VALIDATION.md).

## Independent UI acceptance

Independent exact-archive Windows Chrome 159.0.8154.108 Phase 12 and Phase 13
browser proofs passed before this release candidate. In the Phase 16 expanded
run, test selectors matching both the new radio/file controls and the intended
text/submit controls were narrowed to exact roles/labels. After those test-only
corrections, the file-retention, graph-authoring and case-isolation scenario
passed 1/1 (12.1 seconds, 16.9 seconds total) against the original Phase 16
implementation. Static showcase browser tests passed 4/4.

The full app demo initially returned 7/8: the first evidence-challenge test
timed out. A warm, focused 90-second retest reproduced the real cause:
the enabled Record challenge button was outside the viewport and Playwright's
automatic scroll could not reach it. This was a real UX defect, not merely
cold startup latency. The correction made the fixed evidence drawer vertically
scrollable within the visual viewport, retained mobile navigation icons and
gave navigation controls explicit accessible names; a short 390×500 browser
regression checks the mutation button is reachable without forcing clicks.
Test timeouts were increased to accommodate slow cold compilation without
retrying real failures.

The corrected implementation archive was separately checksum-verified and
clean-room installed (commit `4677e5c58334e55ed6ab9ccd460b4d2168885e20`,
tree `844b21bf916a72c7cc8b7e07f49742ff73d76fda`,
ZIP SHA-256 `be0af038de737bb04d5743aae3f7350e6d3d65c476048b33d019c1b519659209`).
All 239 source entries passed path/source-only inspection. Fresh install of
113 packages, default 120 passed + 2 explicit provider skips, lint 105,
typecheck, production build, real HTTP smoke 14/14, showcase build/verify/
rollback and identical static artifact hash, npm audit 0 all passed again.
A source diff confirms no changes to domain, persistence, security, provider
or API implementation from the earlier genuine 2/2 provider-proof commit.
Independent actual corrected Windows Chrome full demo and short mobile suite
then passed **9/9** (36.4 seconds total): the previously blocked desktop
evidence challenge completed in 10.0 seconds, and the short-mobile drawer
challenge reachability test in 2.2 seconds. This is measured recovery of the
real browser UX defect, not a forced click or timeout workaround.
The same exact corrected archive also passed authenticated import/file-byte
custody/graph/case-isolation **1/1** (17.4 seconds total) and static showcase
**4/4** (5.9 seconds total). All three actual Windows Chrome suites completed
with exit 0: **14/14 browser tests**, including the nine desktop/mobile
full-app tests. Disposable test servers were closed. The final source differs
from this verified corrected product only in documentation recording these
results.

## Outstanding external acceptance

Do not claim independent external audit, production enterprise readiness,
phishing-resistant organization login, instantaneous upstream session
revocation, hardware-backed HSM signing, independently trusted time/rollback
storage, GDPR/regulatory compliance, calibrated causal identification,
third-party model validation, operational scale, or real users merely because
these local tests passed. Actual consenting pilot deployment, organizational
privacy/retention and access policies, separate identity and key operators,
durable independent storage and external security review remain real gates.
The private application must not be put on the public Internet as a shortcut
around them.
