# POMS Enterprise — instructions for Claude / Codex (keep this file short)
Office-management system for MP Mohamed Kleib. React 19 + Vite + Tailwind · Express + WebSocket · PostgreSQL (drizzle SQL migrations). Arabic/RTL UI. Works offline on the LAN.

New machine / clean clone: `docs/DEV-SETUP-AR.md` (Arabic guide) · `npm run doctor` checks prerequisites · `npm run setup` creates a safe `.env`.

## Read first (in this order, stop when you have enough)
1. `docs/PROJECT-MAP.md` — layout, API routes, tables, permissions (regenerate: `node tools/dev/gen-map.mjs`)
2. `COORDINATION.md` (outside the repo: `~/Desktop/POMS-WINDOWS-INSTALLER/`) — claims and handoffs between Claude and Codex
3. `docs/DEVELOPMENT.md` (workflow) · `docs/SMART-ARCHIVE.md` (archive/DMS) — only when the task touches them

## Official browser: Google Chrome
Chrome is the official and primary browser for POMS (UI tests: Playwright `channel: "chrome"`; installer shortcuts use Chrome `--app=`). Never open Microsoft Edge automatically and never require it. If Chrome is missing, tell the user clearly; running POMS manually in another browser stays allowed.

## Hard rules
- Work ONLY in a worktree under `~/POMS-Dev` on a `feature/*` branch (`tools/dev/new-feature.sh claude <name>`). Never edit `app-payload/` (live copy) and never commit to `main`.
- Dev server `:3100+`, dev DB `:55433`, dev storage `~/POMS-Dev/storage`. Never touch the live system (`:3000`, DB `:5432`); no migrations on a live DB without a backup and explicit user approval.
- No force-push, no secrets/data/EXE in Git (pre-push hook), no external services for project data, no commercial/licence features. Do not build an EXE or release without explicit approval.
- Permissions are enforced on the server; hidden items answer 404 and never appear in search, snippets or statistics.
- Reuse existing code and scripts; do not duplicate finished features. Fix failures instead of weakening tests.

## Cloud sessions (Claude Code on the web / CI) — `docs/CLOUD-DEV-AR.md`
Same rules, with these differences: no `~/POMS-Dev` worktrees (the checkout is the working tree; work on a `feature/*` or `claude/*` branch, never push `main` or `develop`). Start with `bash tools/cloud/setup.sh --check`; the isolation guard (`tools/cloud/guard.sh`) must pass: no office database, no port 3443/5432, no `.env`, no secrets. Test in STAGES (`bash tools/cloud/gate.sh static|security|backup|eforms|…`; a command must finish in minutes, the full gate belongs to GitHub Actions). Synthetic data only; the voice suites are skipped (`POMS_SKIP_VOICE=1`). Never run `tools/dev/merge-feature.sh` (it pushes `develop`).

## Global search + voice
One search bar (Ctrl+K) → `/api/search` (providers in `server/search/engine.ts`, each enforces its own permissions); voice = local whisper.cpp (`server/voice`), text only, never stores audio; commands are search/navigate/filter only (`server/search/nlu.ts` refuses everything else). Microphone needs localhost or HTTPS (LAN mode creates the certificate itself). Recognised text is cleaned by `server/voice/post.ts` (numbers, ministries; never citizen names). Details: `docs/GLOBAL-SEARCH.md`.

## LAN / phones
Default isolated (127.0.0.1). Admin toggle in Settings → Network (or `tools/dev/lan.sh on|off`) opens private-IP listeners + HTTPS with a name-constrained local CA, no restart. `server/network/*`, details `docs/NETWORK.md`. Never bind 0.0.0.0 in new code.

## Token-saving workflow
Read only task-related files (PROJECT-MAP first). Use `tools/dev/test.sh quick` (type-check) while developing, the matching suite before commit, `full` only before merging. Keep reports short. Use sub-agents only for independent heavy work.

## Commands
`tools/dev/{status,test,sync,preview,new-feature,merge-feature,release,check}.sh` · `tools/dev/psql-ro.sh "<select>"` (dev DB, read-only) · `tools/auto/auto.sh` (approved task runner) · Claude plugin `tools/claude-plugin/poms` (`/poms:status|develop|test|fix|security|preview|review|optimize|sync|release|auto`).
Merging: `tools/dev/merge-feature.sh feature/<name>` (runs the full check, then pushes `develop`).

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- When graphify-out/graph.json exists, run `graphify query "<question>"` before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. Read raw files only for lines the graph or an earlier read already located. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. When the answer is under a Markdown heading, `graphify section "<heading>"` prints that section's text, so the .md need not be opened. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- `graphify-out/` is generated and git-ignored (rebuild: `graphify extract . --code-only`; never label communities with an LLM). Setup and removal: `docs/DEV-TOOLING.md`.
