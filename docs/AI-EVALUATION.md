# AI evaluation

Phase 6 includes a synthetic evaluation harness in `lib/copilot/evaluation.ts`. It runs four cases: direct evidence support, contradictory evidence, historical cutoff, and instruction-like evidence text. No proprietary or live data is used.

The current deterministic result is produced by `evaluateSyntheticDataset()` and is covered by `tests/copilot.test.ts`:

| Measure | Numerator / denominator | Result |
| --- | ---: | ---: |
| Citation validity | 16 / 16 claims | 100% |
| Expected evidence coverage | 7 / 9 expected IDs | 77.8% |
| Unsupported claim rate | 0 / 16 claims | 0% |
| Hindsight leakage | 0 / 2 excluded values | 0% |
| Deterministic reproducibility | 4 / 4 cases | 100% |
| Human review agreement | 0 / 0 labeled cases | Not measured |

The denominators are synthetic fixture counts, not a benchmark. Citation validity requires nonempty references within the authorized investigation and historical cutoff; it does not verify source truth. Expected evidence coverage counts distinct expected evidence IDs that are actually cited in claims within each case. The observed 7/9 is a real synthetic coverage gap, not an estimate of production reliability or semantic relevance. No human agreement score is invented because no labeled human sample was supplied. These results do not establish general reliability, causal validity, or security against unknown prompt-injection techniques.
