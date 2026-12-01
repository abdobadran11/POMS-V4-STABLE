---
description: Run the right tests (quick | archive | completion | bundle | full)
argument-hint: [quick|archive|completion|bundle|full]
allowed-tools: Bash(tools/dev/test.sh:*), Bash(npm run lint:*)
---
Run `tools/dev/test.sh ${ARGUMENTS:-quick}` in the current worktree. Use `quick` while developing, the matching suite before commit, `full` only before merging. Report only counts and failing checks (with the first error line). Rules: read `CLAUDE.md` and `docs/PROJECT-MAP.md` first, then only the files the task needs. Work only in a worktree under ~/POMS-Dev (never in `app-payload`, never on `main`). Use dev DB (55433) and ports 3100+; never the live system (3000 / DB 5432). Keep output short.
