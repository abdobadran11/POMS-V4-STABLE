---
description: Commit and push the current feature branch (never main, never force)
argument-hint: <commit message>
allowed-tools: Bash(tools/dev/sync.sh:*), Bash(git status:*)
---
Run `tools/dev/sync.sh "$ARGUMENTS"`. It commits everything on the current feature/* branch and pushes it to origin; the pre-push hook blocks secrets and data files. To merge into develop afterwards use `tools/dev/merge-feature.sh feature/<name>` (runs the full check first). Report the commit hash. Rules: read `CLAUDE.md` and `docs/PROJECT-MAP.md` first, then only the files the task needs. Work only in a worktree under ~/POMS-Dev (never in `app-payload`, never on `main`). Use dev DB (55433) and ports 3100+; never the live system (3000 / DB 5432). Keep output short.
