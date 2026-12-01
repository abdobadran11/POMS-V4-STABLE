---
description: Run the approved autonomous task queue (bounded attempts, time and token budgets)
argument-hint: start | stop | status | resume | add <file>
allowed-tools: Bash(tools/auto/auto.sh:*), Read
---
Run `tools/auto/auto.sh ${ARGUMENTS:-status}`. Tasks run only if `approved: true` in tools/auto/tasks.json; each task has its own branch/worktree, retry limit and time budget; stop with `tools/auto/auto.sh stop` (or create .poms-auto/STOP). Never add or approve tasks on the user's behalf. Rules: read `CLAUDE.md` and `docs/PROJECT-MAP.md` first, then only the files the task needs. Work only in a worktree under ~/POMS-Dev (never in `app-payload`, never on `main`). Use dev DB (55433) and ports 3100+; never the live system (3000 / DB 5432). Keep output short.
