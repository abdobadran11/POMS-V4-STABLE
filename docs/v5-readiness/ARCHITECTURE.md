# V4 architecture (as built in 4.2.0-rc.2)

## 1) Shape
One Node.js process (`server.ts`, Express 4 + `ws`) serves the built React client (`dist/`, strict CSP, Brotli/gzip) and the JSON API, and talks to one PostgreSQL 18 database. On Windows the process runs as the service `POMS-App` and PostgreSQL as `POMS-PostgreSQL` (WinSW). There is no message broker, no cache server, no external service required: V4 works offline on the office LAN.

```
Chrome (PC / phone) ──HTTP(S)──► server.ts ──► createPomsApp (server/app.ts)
                                  │              ├─ auth, sessions, RBAC (server/rbac.ts)
 optional LAN HTTPS (3343)        │              ├─ core routes: citizens, requests, ministries, trash, settings, notifications, audit
 optional Tailscale (loopback     │              └─ modules registered with registerXRoutes(app, ctx)
 proxy PORT+400, default OFF)     │                    chat(+WS) dashboard lists eforms dms search voice c360 directory
                                  │                    spreadsheets health corr network system
                                  └──► PostgreSQL (pg Pool, drizzle for typed tables, raw SQL for DMS/c360/directory)
                                       files: <data>\office (archive, attachments, .system_db: encrypted backups, keys)
```

## 2) Request lifecycle
1. Origin/CORS check, JSON parse (size limits), security headers (CSP, no external origins).
2. `requireAuth`: bearer token or session cookie → signed token verified → session row loaded (not revoked, not expired) → employee loaded (active). Remote (Tailscale) sessions are accepted only through the dedicated loopback proxy port and only while remote access is ON; a request without a trusted identity is denied (`server/system/security.ts`).
3. `requirePerm('<area>.<action>')`: the employee's effective permissions (role defaults ± per-employee grants). Hidden items answer 404, never 403 with data, and never appear in search, snippets or statistics.
4. Handler validates the body (zod schemas), runs SQL in a transaction when it writes, writes an **audit log** entry (actor, action, target, before/after), may create **notifications**, may emit WebSocket events.
5. Errors are sanitized (`{ error }` with an Arabic message, never raw SQL). Background promise rejections are logged by `server/crashGuards.ts`; the process stays up.

## 3) Data
- Schema owned by `drizzle/*.sql` (MIGRATIONS.md); applied at start-up by `scripts/migrate.ts`. 83 tables (DATABASE.md).
- Deleting = moving to `trash_items` with a JSON snapshot (restore re-creates rows and links; numbering functions look above live rows **and** the trash). Request and citizen numbers come from `nextRequestSeq` / `nextCitizenSeq` (advisory locks).
- Files (archive, attachments) live under the office folder, referenced by relative paths resolved inside the office root (no path traversal). Large files stream; documents are classified/OCR'd by a background worker (`server/dms/jobs.ts`; OCR with Tesseract + Arabic data bundled, offline).
- Spreadsheet import/export: **reading** untrusted workbooks happens only on the server in an isolated worker (`server/xlsxSafe.ts`, SheetJS 0.20.3 vendored); the browser never parses them.

## 4) Background work (all in-process, none external)
automated backup scheduler (`server/backupService.ts`), DMS worker, chat retention (off by default), disk free-space watch (`server/system/disk.ts`, warns, never deletes), session heartbeat, update checks (only when the manager asks).

## 5) Security boundaries
Passwords scrypt (N=32768, V3 hashes upgraded on login); login rate limit per IP and per-account lockout; sessions revocable by an administrator (open WebSockets are closed within a minute); backups AES-256-GCM with a key separate from the dump; update packages Ed25519-signed with a pinned public key (`server/system/trusted-keys.json`), hash-listed, zip-slip safe, downgrade-guarded, automatic rollback; e-forms vault key ring; strict CSP, no CDN. Details and the test inventory: `docs/SECURITY-HARDENING-V4.md`.

## 6) Client
React 19 + Vite 8 + Tailwind 4, RTL-first, Cairo + IBM Plex Mono self-hosted. Screens are lazy-loaded in `src/App.tsx` (`src/components/<area>/`), shared kit in `src/ui` (DESIGN-TOKENS.md). `public/boot-guard.js` prevents a white screen (explicit Arabic message + recovery buttons, one automatic reload after a stale-cache update). Reports and Excel export are generated in the browser from the server data feed.

## 7) Windows runtime
`C:\POMS` (program, `app`/`app.prev`, bundled Node 24, PostgreSQL 18, OpenSSL, `scripts`, `config\poms.env`, `logs`) and a data folder (default `C:\POMS-Data`: `pgdata`, `office`, `db-backups`). Ports 3000 (HTTP), 3343 (LAN HTTPS), 5433 (PostgreSQL, loopback), 3400 (internal remote proxy, loopback). Installer = NSIS (`POMS-Setup.exe`) with a read-only pre-flight; update = signed package, pre-update dump, health check, rollback. Backup policy (never deletes): `windows/scripts/backup-policy.ps1`. Secrets custody: `windows/scripts/keys-vault.ps1`.
