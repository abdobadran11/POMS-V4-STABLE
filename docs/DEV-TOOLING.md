# Claude Code dev tooling (Graphify · Caveman · Claude-Mem)

Installed 2026-12-02 for development only, project scope. No application code changed. Nothing here touches `main`, port 3000, the production DB (5432) or any data directory.

| Tool | Version (pinned) | Source (audited tag) | State |
|---|---|---|---|
| Graphify | `graphifyy==0.9.124` (PyPI wheel == git tag `v0.9.124`, diffed) | Graphify-Labs/graphify | active |
| Caveman | plugin `5.0.0` | JuliusBrussee/caveman `v5.0.0` | active (project scope) |
| Claude-Mem | plugin `17.1.2` | thedotmack/claude-mem `v17.1.2` | installed, **disabled**: needs a logged-in Claude Code (see below) |

Plugin marketplaces point at local audited checkouts in `~/POMS-Dev/tooling-quarantine/` (outside Git). Do not delete that folder while a plugin is enabled. Claude Code binary: `~/.config/Claude/claude-code/<version>/*/claude` (not on PATH).

## Graphify (code map)
- Offline, AST only: `graphify extract . --code-only`, then `graphify cluster-only . --no-label` (never let it label with an LLM: it auto-detects API keys). Refresh after code changes: `graphify update .`
- Use: `graphify query "<question>"`, `graphify explain "<symbol>"`, `graphify path "A" "B"`.
- `.graphifyignore` keeps data, secrets, documents, `windows/`, `public/` out of the index. `graphify-out/` is generated and git-ignored.
- `graphify claude install` added the section in `CLAUDE.md` and PreToolUse hooks (Bash/Grep/Read/Glob, ~130 ms each) in `.claude/settings.json` (local, not committed).
- Not installed: SQL grammar extra, git hooks, MCP server, any LLM backend.

## Caveman (short replies)
- Default mode `caveman` pinned in `.caveman/config.json`. Switch with `/caveman ultra`, off with "stop caveman".
- Plain prose is kept for security warnings, irreversible actions and anything persisted (code, commits, docs).
- Hooks are local Node scripts, no network. Injects ~4.9 KB at each session/subagent start.
- Not installed: the proxy / gateway / extension parts.

## Claude-Mem (memory) — disabled
- Why: its observer compresses every tool result with a Claude call. This machine's Claude Code CLI is not authenticated (`~/.claude/settings.json` holds a placeholder API key/base URL), so the worker logs `Observer stopped … reason=auth` and stores nothing. Left enabled it would only add hook latency, and once authenticated it spends extra tokens on every tool call plus a scheduled background "work view" agent.
- Hardened settings are already in `~/.claude-mem/settings.json` (telemetry off, Chroma off, media capture off, deliverables off, redaction on incl. 14-digit national IDs, Read/Glob/Grep/Web tools and psql/.env/secrets commands skipped, excluded paths, 15 observations at start). Checked: the redaction patterns mask password, URL credentials, bearer, GitHub/Anthropic keys, national ID and `poms_dev` cookie.
- Needs Bun (installed to `~/.local` from the official npm package, 1.3.2). Worker listens on `127.0.0.1:37700` only, ~177 MB RSS when running.
- To try it: authenticate Claude Code first (user action), then `claude plugin enable claude-mem@thedotmack --scope project`, start a new session, and compare tokens. Set `CLAUDE_MEM_TELEMETRY=0` and `DO_NOT_TRACK=1` in the environment. After a version upgrade re-check that `CLAUDE_MEM_MEDIA_CAPTURE_ENABLED` is still `false` (the 17.1.2 first start silently flipped it to `true`).
- Overlap: its PreToolUse hook (`file-context`) matches the same tools as Graphify's; watch for duplicated context.

## Disable / remove
```bash
CC=~/.config/Claude/claude-code/2.1.308/f8b3641a8d36/claude
# Graphify
graphify claude uninstall && rm -rf graphify-out     # then: pipx uninstall graphifyy
# Caveman
$CC plugin disable caveman@caveman --scope project   # remove: plugin uninstall caveman@caveman --scope project; plugin marketplace remove caveman
# Claude-Mem
$CC plugin uninstall claude-mem@thedotmack --scope project; $CC plugin marketplace remove thedotmack
rm -rf ~/.claude-mem ~/.local/bin/claude-mem; npm uninstall -g --prefix ~/.local bun
```
Pre-change copies of the Claude Code settings: `~/.claude/backups/pre-tooling-20261202-170647/`.
