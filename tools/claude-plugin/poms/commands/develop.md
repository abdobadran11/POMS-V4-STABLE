---
description: Start a feature — create feature/<name> worktree from develop, then implement it
argument-hint: <short-name> <what to build>
allowed-tools: Bash, Read, Edit, Write, Glob, Grep
---
Task: $ARGUMENTS
1. `tools/dev/new-feature.sh claude <short-name>` (in ~/POMS-Dev/develop). Add a claim row to COORDINATION.md for the files you will touch; if another agent claimed them, stop and ask.
2. Read `docs/PROJECT-MAP.md`, then only the relevant files. Reuse existing code; do not duplicate features.
3. Implement, then run the narrowest useful test (`tools/dev/test.sh quick`, then the matching suite).
4. Finish with `/poms:review` then `/poms:sync`. Rules: read `CLAUDE.md` and `docs/PROJECT-MAP.md` first, then only the files the task needs. Work only in a worktree under ~/POMS-Dev (never in `app-payload`, never on `main`). Use dev DB (55433) and ports 3100+; never the live system (3000 / DB 5432). Keep output short.
