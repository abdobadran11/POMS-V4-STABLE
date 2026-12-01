---
description: Review the branch before merging (correctness, reuse, tests, docs)
allowed-tools: Bash(git diff:*), Bash(git log:*), Bash(tools/dev/test.sh:*), Read, Grep
---
Review `git diff origin/develop...HEAD`: bugs, missing server-side permission checks, duplicated functionality that already exists, missing tests, docs not updated (docs/SMART-ARCHIVE.md, COORDINATION.md, docs/PROJECT-MAP.md via `node tools/dev/gen-map.mjs`). Run `tools/dev/test.sh quick`. Return a verdict (merge / fix first) with at most 10 findings. Rules: read `CLAUDE.md` and `docs/PROJECT-MAP.md` first, then only the files the task needs. Work only in a worktree under ~/POMS-Dev (never in `app-payload`, never on `main`). Use dev DB (55433) and ports 3100+; never the live system (3000 / DB 5432). Keep output short.
