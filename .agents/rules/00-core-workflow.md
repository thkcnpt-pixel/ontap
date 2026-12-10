---
trigger: always_on
description: Core token-saving workflow for the ontap repo.
---
# Core Workflow
1. Context First: obey `MAP.md` (auto-loaded below) and `DO NOT READ`. For large files use grep + range reads.
2. Scope Lock: read/edit only files directly related to the task.
3. Plan First (risk-based): small clear change (1–2 files) → just do it. EXCEPTION: a task Form from skill `chi-huy` (starts with `[THỢ CODE`, `[LAO CÔNG` or `[KỸ SƯ`) is pre-approved by the owner, so act fully without waiting. Otherwise output a 3–5 line plan and WAIT for approval when: architecture change, complex logic, ≥3 files, or touching `firestore.rules`, `service-worker.js`, `cloudflare-worker/`, deploy config.
4. Surgical Edits Only: never rewrite whole files or untouched functions. No verbose comments.
5. Verify: state what was checked (syntax/grep/run) or "not tested".
6. Keep Fresh: update `MAP.md` only when entry points/modules/services are added, removed or renamed.
7. Output: changed files + 1-line summary each + "Đã kiểm tra". No filler.
8. Never expose secrets (API keys, tokens). Reply in the user's language (Vietnamese).

@[MAP](../../MAP.md)
