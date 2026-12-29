# Phase 13 — case-specific graph and historical knowledge

## Investigator workflow

From a case with retained source statements, open **Causal hypotheses**. Add
two nodes representing the actual case's condition and outcome, connect them
with an analyst-declared hypothesis, and select that hypothesis in **Review
hypothesis evidence and assumptions**. Link supporting and contradictory
records from the current case, write identification assumptions and explicitly
record unresolved evidence requirements. Choose temporal ordering only when
the connection is descriptive; save the evidence review as a new immutable
graph revision. The graph shows actual case nodes and directed connections,
with an accessible edge-button list and case-specific hypothesis cards. Empty
cases show no synthetic graph.

The editor remains observational: evidence links can support a plausible
hypothesis, but neither a selected record nor its declared classification proves
causation. Missing evidence and challenge status remain material. Independent
intervention identification, competing explanations and human review remain
critical. The editor does not fabricate control effects or evidence.

## Version and replay guarantees

- Case graph update requires the exact parent version and canonical hash.
  The server compares and records graph, ledger event and revision inside one
  immediate SQLite transaction; stale/missing parents and unknown references
  fail closed. General case save cannot bypass graph or evidence revision
  entry points. An evidence-only change no longer invents a graph version.
- Select the latest graph revision recorded at or before the factual decision
  knowledge cutoff. If an ordinary case has no such revision, withhold its
  causal graph and controls. A graph assembled later to explain an old event
  is not historical knowledge. The immutable known synthetic demo baseline
  remains available only as an explicitly labeled fictional model.
- Server replay creation, branch verification, historical copilot answers,
  authoritative report and the private decision replay UI use the same
  persisted-version selection. Later graph hypotheses cannot enter a previous
  ordinary decision through the current graph. Historical timeline evidence
  rows reconstruct their status/history at cutoff, are read-only, and exclude
  later-known prior decisions.
- Branch persistence recomputes the canonical simulation, including complete
  outcome fields; a caller cannot change simulated loss while retaining an
  authentic input hash. Control-dependent alternatives with no known available
  control are disabled in the private UI. Counterfactual values remain model
  output, not factual or proven prevented losses.
- Historical reports exclude current-scope copilot runs and expose
  `graphStatus`: recorded, unavailable or synthetic_model. This supplements
  provenance with the graph selection boundary; it is not authenticity proof.

Old replay/graph artifacts stay unchanged. Legacy artifacts generated before
these stricter rules must be re-evaluated, and verified package/recovery
workflows need separate backward-compatibility and integrity review. Historical
version timestamps are local-record timestamps, not independently trusted
timestamps. Record source truth, raw binary custody, calibrated causal
identification, comprehensive alternative/control modeling, and third-party
validation are still outside this workbench milestone.

## Verification

Node 24 full suite 78/78, lint 84 files, typecheck, production build, showcase
build/verification and npm audit zero known findings at test time. New tests
include the actual authenticated graph revision API; stale/missing parent,
foreign evidence and generic PUT bypass; no graph-version inflation on
evidence-only save; a late graph and a late-known decision excluded from
historical state; historical timeline challenge isolation; current copilot run
excluded; altered simulation outcome rejected; deterministic actual-case graph
layout including malformed/cyclic input.

The authenticated Playwright scenario now also authors two actual nodes,
connects them, links retained evidence and verifies plausible observational
status. Phase 12 exact-archive browser test passed independently on Windows. The expanded
Phase 13 scenario also passed independently on the exact Phase 13 source
archive (1/1 actual Windows Chrome 159.0.8154.108, 12.7 seconds, total 19.4 seconds).
