---
description: Prepare a release (merge develop into main in a temp worktree, build installer) — ONLY after explicit user approval
argument-hint: <X.Y.Z> [--dry-run] [--push]
allowed-tools: Bash(tools/dev/release.sh:*), Bash(tools/dev/test.sh:*)
---
This is user-gated. If the user has not explicitly approved a release in this conversation, ask first and stop. Always run `tools/dev/release.sh $ARGUMENTS --dry-run` before the real run. Never run migrations on the live DB, never restart the live system, never push without `--push` being requested. Updating the live system (backup first, explicit approval) is documented in docs/DEVELOPMENT.md. Rules: read `CLAUDE.md` and `docs/PROJECT-MAP.md` first, then only the files the task needs. Work only in a worktree under ~/POMS-Dev (never in `app-payload`, never on `main`). Use dev DB (55433) and ports 3100+; never the live system (3000 / DB 5432). Keep output short.
