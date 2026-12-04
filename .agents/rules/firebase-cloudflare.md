---
trigger: model_decision
description: Editing firestore.rules, firebase.json, js/core/firebase.js, auth/classroom services, or cloudflare-worker/ in ontap.
---
# Firebase / Cloudflare
- `firestore.rules` (37KB): delegate authoring to `firestore-rules-author`; read only the matched `match` block. Always requires plan + approval.
- Never hardcode/print keys; `GEMINI_API_KEY` is a Worker secret. Don't change KV binding id in `wrangler.jsonc` without approval.
- Worker (`gemini-proxy.js`): keep CORS/origin checks, rate limits and KV cache semantics; verify APIs via Cloudflare docs, not memory.
- Firebase CLI: non-interactive, `--project thkc-project`; never deploy without explicit user request.
- Client-side Firebase changes must stay consistent with rules (field names, auth checks).
