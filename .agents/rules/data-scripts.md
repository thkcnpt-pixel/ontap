---
trigger: model_decision
description: Working with data/, assets/bank, question banks, taxonomy/catalog JSON, or Python scripts in scripts/.
---
# Data / Scripts
- Never open `data/` or `assets/` JSON whole; use grep, `Select-String`, or ≤50-line head/slice.
- Preserve existing schema/keys (`catalog.json`, `taxonomy.json`, `legacy-key-map.json`, bank files); migrations need plan + approval.
- Generated outputs (bank, `ai-neural-weights.json`) are produced by `scripts/`; edit the script, then rerun, don't hand-edit outputs.
- Don't run scripts that overwrite `data/` without approval; report row/file counts changed.
