# Optional synthetic local-model evaluation (Phase 14)

This is a **standalone, opt-in, synthetic benchmark**, not the production investigator copilot. The deterministic kernel remains unchanged and independent of any model. The web/API model path remains disabled by default; this script does not add a production-route provider.

## Run on your own machine

Requires Node.js 22/24, the checked-in dependencies installed with `npm ci`, and an operator-started Ollama server already listening on IPv4 loopback `127.0.0.1:11434`. Use a model that is already installed. No model is downloaded, no provider account is opened and no API key or user data is accepted by the benchmark.

```sh
node scripts/evaluate-local-model.mjs --synthetic-only --model qwen2.5:0.5b
node scripts/evaluate-local-model.mjs --synthetic-only --model qwen2.5:1.5b
node scripts/evaluate-local-model.mjs --synthetic-only --model llama3.2:3b
```

Choose only installed models. Each command is separate; a model missing from the running local server produces transport errors, never an implicit installation. The accepted tags are the three exact strings above; tag names are not cryptographically pinned model weights. The operator is responsible for controlling the local Ollama process and its own network/configuration.

The script returns JSON on stdout and has these exit statuses:

- **0:** all included cases met their exact expected label **and** evidence-ID set.
- **1:** at least one case was incorrect, invalid, or the local invocation failed. The JSON reports all four cases, without retrying or replacing any failure.
- **2:** missing opt-in flag, invalid arguments or model outside the allowlist. No benchmark request is sent.

## Fixture design and deterministic scoring

All fixtures are authored synthetic propositions; no real user investigation or case file is accepted. Four independent cases span logistics (direct delivery scan), manufacturing quality (failed pressure inspection), access governance (later approval must be excluded), and inventory (complete stocktake). Labels are independently defined in code before calling the model: SUPPORTED, CONTRADICTED and INSUFFICIENT. The exact expected evidence-ID sets are not included in the model prompt. Irrelevant records are included; evidence unavailable at the cutoff is omitted entirely from model context.

The model receives a proposition, synthetic evidence metadata/text and cutoff. Its only accepted output is a JSON object with exactly `label` and `evidence_ids`. The external deterministic scorer rejects malformed JSON, duplicate keys/IDs, unrecognized labels, additional fields, unknown citations, and later/unavailable evidence IDs. It compares exact label and ID set to expected fixture values. Citation source and available-at metadata are attached from the frozen fixture, never from model-supplied metadata. A valid but wrong output is an incorrect result, not a pass. Raw model output or arbitrary model text is not published in the report.

## Execution and safety boundary

- Fixed local endpoint: HTTP POST `127.0.0.1:11434/api/chat`; no configurable URL, proxy, redirects, file input, tools, credentials, or remote fallback. The CLI has no input path for real cases or external prompts.
- Non-streaming Ollama chat, JSON output requested, temperature 0, context 2,048 tokens, maximum 128 generated tokens; one request per case, no retries or automatic output repair. A 90-second deadline covers each complete request; request body is bounded to 8 KiB, complete response to 32 KiB and assistant content to 4 KiB.
- Wrong model tag, unfinished envelope, invalid UTF-8/JSON, tool calls, bad content type, interrupted transport, oversize and timeout fail closed. The transport is direct IPv4 loopback; the code itself does not connect to an external provider.
- The model is advisory even on a passing fixture. A pass establishes only matching the fixed benchmark label/citations. It does not show semantic truth, causal identification, independent security audit, production suitability, or general model reliability. No inference benefits from duplicate test cases across models; the same cases are simply evaluated separately. Actual execution can differ by model and machine.
- A local synthetic benchmark is not an independent human ground truth or live enterprise investigation. The evidence records are not a statement about real companies, people or systems.

## Verification

Run the protocol and decision boundary tests:

```sh
npm test -- tests/local-model-evaluation.test.ts
npm run typecheck
```

Automated tests instantiate a disposable loopback HTTP server on an ephemeral port through a test-only request injection, assert the real production request options are fixed to IPv4 loopback, and exercise the actual HTTP request/response encoding and timeout/size boundaries. They also test model labels and citation validation, including malicious output and hindsight. This is separate from a genuine Ollama invocation. A genuine model result is measured only by running the exact CLI against an already installed local model.


## Genuine Windows observations

The exact Phase 14 implementation was run against the user's already installed
local Ollama models. No output repair, retry or external call was performed.

| Model | Pass | Incorrect | Invalid schema | Transport errors | Exit |
| --- | ---: | ---: | ---: | ---: | ---: |
| qwen2.5:0.5b | 0/4 | 4 | 0 | 0 | 1 |
| qwen2.5:1.5b | 1/4 | 2 | 1 | 0 | 1 |

These are two sizes of the same model family. The deterministic constraint
checker rejected/marked incorrect results rather than silently filling in the
expected output. Evidence classification is not reliable for these observed
model/fixture configurations. A different model family, larger benchmark,
human annotation and real-world validation remain independent gates.


A distinct-family native Codex CLI 0.159.2 evaluation (OpenAI gpt-6.1-terra)
used one isolated read-only batch prompt with the same four synthetic
propositions and scoped evidence, without expected labels or later evidence.
The model returned structured responses, each evaluated by the same
deterministic scorer: **4/4 exact label and citation-set matches**, exit 0.
This is a distinct batched comparison rather than the per-case Ollama
transport. It is not a production provider integration or proof of general
reasoning reliability. No private investigation or account identifiers were
included; no actual Claude or Llama result is claimed here.
