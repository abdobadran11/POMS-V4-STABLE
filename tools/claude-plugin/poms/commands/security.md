---
description: Security and permission review of the current diff (server-side RBAC, ACL leaks, path safety, secrets)
allowed-tools: Bash(git diff:*), Bash(git log:*), Read, Grep
---
Review `git diff origin/develop...HEAD` only. Check: every new route has requireAuth + requirePerm and server-side ACL/confidentiality filtering (404 not 403 for hidden items); no SQL string interpolation of user input; path traversal / zip slip / symlink handling; uploads validated; secrets or personal data in files or logs; external network calls (the project must work offline). Output a short list: severity, file:line, fix. Do not change code unless asked. Rules: read `CLAUDE.md` and `docs/PROJECT-MAP.md` first, then only the files the task needs. Work only in a worktree under ~/POMS-Dev (never in `app-payload`, never on `main`). Use dev DB (55433) and ports 3100+; never the live system (3000 / DB 5432). Keep output short.
