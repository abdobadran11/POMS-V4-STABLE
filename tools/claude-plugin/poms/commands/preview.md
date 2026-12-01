---
description: Start the dev preview and open it in Google Chrome (isolated dev DB, never port 3000)
argument-hint: [port, default 3100]
allowed-tools: Bash(tools/dev/preview.sh:*)
---
Run `tools/dev/preview.sh ${ARGUMENTS:-3100}` from the worktree you want to preview. Google Chrome is the official browser; if it is missing the script says so and prints the URL. The first admin of the dev database is created from the login screen. Report the URL only. Rules: read `CLAUDE.md` and `docs/PROJECT-MAP.md` first, then only the files the task needs. Work only in a worktree under ~/POMS-Dev (never in `app-payload`, never on `main`). Use dev DB (55433) and ports 3100+; never the live system (3000 / DB 5432). Keep output short.
