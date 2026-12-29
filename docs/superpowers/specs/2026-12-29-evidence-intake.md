# Phase 12 — bounded evidence intake and custody
A real investigator needs to add source records to an ordinary case, not simply
inspect demo metadata. Use a human-submitted text record (or pasted source text),
not arbitrary filesystem reads, file execution or an automatic authenticity
assessment. A strict draft contains title, source reference, analyst-declared
type, claimed observation time, rationale, text, and optional contradiction IDs.
The server owns record ID, canonical payload hash, original payload/hash,
initial active status, creation history and availability time. It checks claimed
observation is no later than server intake, limits all fields, rejects duplicate
source+original payload inside the case, and validates contradiction references
inside that case. Existing evidence cannot be modified by generic PUT; dedicated
status mutations and explicit package import remain separate paths. Actual
creation must be one transaction including attributed ledger entry. A normal
new case is event-only. Existing exact synthetic demo creation stays supported;
ordinary client-authored full evidence/histories are rejected on the normal
case-create route. The demo lead may inspect/challenge the synthetic records but
not introduce new ordinary evidence. Externally asserted source truth and custody
before intake remain unknown. No attachment binaries, real data, deployment,
external service or push in this phase.
