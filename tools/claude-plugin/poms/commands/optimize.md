---
description: Performance and code-size improvements without changing behaviour
argument-hint: <area or file>
allowed-tools: Bash, Read, Edit, Grep, Glob
---
Target: $ARGUMENTS. Measure first (time, memory, bundle size, query plan), change one thing at a time, re-run the matching suite after each change, keep behaviour identical. Report before/after numbers only. Rules: read `CLAUDE.md` and `docs/PROJECT-MAP.md` first, then only the files the task needs. Work only in a worktree under ~/POMS-Dev (never in `app-payload`, never on `main`). Use dev DB (55433) and ports 3100+; never the live system (3000 / DB 5432). Keep output short.
