---
description: Diagnose and fix failing tests/build with a bounded number of attempts
argument-hint: [failing command or message]
allowed-tools: Bash, Read, Edit, Grep, Glob
---
Input: $ARGUMENTS (default: the last failing run).
Loop at most 3 times: reproduce with the narrowest command → read only the file/lines named by the error → minimal fix → re-run that command. If still failing after 3 attempts, stop and report the root-cause hypothesis; do not weaken tests, permissions or security checks to get green. Rules: read `CLAUDE.md` and `docs/PROJECT-MAP.md` first, then only the files the task needs. Work only in a worktree under ~/POMS-Dev (never in `app-payload`, never on `main`). Use dev DB (55433) and ports 3100+; never the live system (3000 / DB 5432). Keep output short.
