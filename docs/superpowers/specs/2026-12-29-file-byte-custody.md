# Phase 16 — bounded actual source file custody and final local release

Evidence intake accepts either analyst-pasted text or one deliberately selected
UTF-8 .txt/.log/.csv/.json file of at most 64 KiB, not both. The client sends
canonical base64 of the original bytes with a simple declared filename/media
type; the server strictly decodes and bounds the original bytes, validates UTF-8
and rejects control/binary text and invalid filenames/media declarations. No
filesystem paths, parsing/evaluation as JSON/CSV, executable content, archive
expansion or remote sources. Server computes raw byte SHA-256, exact byte
length and decoded text, retains original bytes inside the canonical evidence
payload, and timestamps/attributes intake using existing authorized server route.
No client-supplied digest/time/status/record IDs. Same source+same raw bytes in
same case is a duplicate even if filename differs. Different source does not
prove independent corroboration. Existing pasted-text path unchanged.
The decoded content receives the existing secret-like-content filter;
credentials and confidential customer data remain inappropriate for a pilot.
File integrity is byte preservation, not source identity, truth, malware
detection or legal forensic acquisition. Source/observation metadata remain
human claims. Local JSON reports and portable packages retain bytes/digest;
verification recomputes raw byte hash, exact length, decoded text and declared
metadata, rejects even a rehashed inconsistent package. PDF reports include
raw byte hash/size without embedding base64. User can deliberately inspect the
retained text; no automatic execution or transmission.
Release validation: exact source archive, clean-room locked install, complete
unit/API tests, local production build and loopback startup/authenticated smoke,
actual browser scenario and opt-in providers, documented model results including
failures, security/operational gates, no public push until root confirms.
