---
description: Project status — branches, worktrees, ports, dev DB, last checks, auto-runner
allowed-tools: Bash(tools/dev/status.sh:*), Bash(git status:*), Bash(git log:*)
---
Run `tools/dev/status.sh` from the develop worktree (`~/POMS-Dev/develop`) and summarise in at most 8 lines: branch heads, open feature worktrees, what is running, last full-check result, and the auto-runner state. Do not read project files. Rules: read `CLAUDE.md` and `docs/PROJECT-MAP.md` first, then only the files the task needs. Work only in a worktree under ~/POMS-Dev (never in `app-payload`, never on `main`). Use dev DB (55433) and ports 3100+; never the live system (3000 / DB 5432). Keep output short.
