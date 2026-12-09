# POMS V4 STABLE — instructions for Claude / Codex / any maintainer

This repository is the **frozen, verified source archive** of POMS V4 Enterprise (office-management system of MP Mohamed Kleib) exactly as it was when the Windows release candidate `4.2.0-rc.1` was built. Read `STABLE.md` first: it states the build commit, the file hashes and what is (and is not) verified.
React 19 + Vite 8 + Tailwind 4 · Express 4 + WebSocket · PostgreSQL 18 + drizzle SQL migrations · Arabic/RTL UI · works offline on the office LAN.

## What this archive is for
1. Rebuild the Windows installers if the build computer is lost (`docs/DISASTER-RECOVERY-AR.md`).
2. Keep a reference of the code that was tested (`docs/PHASE3-FUNCTIONAL-REVIEW.md`, `windows/docs/guides/`).
3. Starting point for any later fix. **`main` here is the stable line: do not commit to it. Work on a `fix/*` branch and open a PR; never rewrite history, never delete the release tag.**

## Hard rules
- Never put real data, `.env`, database dumps, backups, citizen/employee data, API keys, or the **release signing private key** in Git or in a release. Test data is synthetic only. Scanner: `node tools/dev/scan-secrets.mjs tree HEAD` (and `range`, `history`).
- Never run the tests or a dev server against the office system (port 3443/3000 of the office PC, its PostgreSQL). Tests create throw-away PostgreSQL clusters (`tools/cloud/guard.sh` refuses to run if an office database looks reachable).
- Do not enable Tailscale / external access from tests. LAN mode is opt-in from Settings → Network.
- Permissions are enforced on the server; hidden items answer 404 and never appear in search, snippets or statistics.
- Fix failures, do not weaken tests. No force-push.
- Official browser: Google Chrome (Playwright `channel: "chrome"`, installer shortcuts use `chrome --app=`).

## Architecture (where things live)
| Area | Path | Notes |
|---|---|---|
| Web UI | `src/`, `index.html`, `public/` | React 19; strict CSP; `public/boot-guard.js` shows a fallback/Arabic error instead of a white screen and reloads once after a stale-cache update |
| API server | `server.ts`, `server/app.ts` (main routes: citizens, requests, ministries, trash, settings, notifications), `server/rbac.ts` (permissions), `server/chat.ts` (REST + WebSocket chat) | one process; HTTP on `PORT`, HTTPS in LAN mode |
| Smart archive (DMS), OCR | `server/dms/`, `server/storage.ts` | attachments under the data folder, never in the DB dump alone |
| Citizen 360, directory, lists, e-forms, search/voice | `server/c360/`, `server/directory/`, `server/lists.ts`, `server/eforms/`, `server/search/`, `server/voice/` | voice = local whisper.cpp, text only |
| Spreadsheets | `server/xlsxSafe.ts` (isolated worker, container limits, `__proto__` refusal), `server/spreadsheets.ts` (`POST /api/spreadsheets/rows`) | SheetJS 0.20.3 is **vendored** in `vendor/` (checksummed; `node tools/dev/verify-vendor.mjs`) |
| Backup / restore | `server/backupCore.ts`, `backupService.ts`, `backupKeys.ts`, `backupFiles.ts`; doc `docs/BACKUP-RESTORE.md` | encrypted v2 format; key is separate from the dump; dry-run + approval binding before restore |
| Network / remote | `server/network/` (LAN, HTTPS, local CA), `server/system/security.ts` (origin classification: loopback port `PORT+400` for Tailscale-proxied requests, default deny without identity) | docs `docs/NETWORK.md` |
| System center, updates | `server/system/` (`status.ts`, `update.ts`, `package.ts`, `version.ts`, `disk.ts`, `trusted-keys.json`), `tools/update/apply-update.ts` | signed update packages (Ed25519), automatic rollback to `app.prev` |
| Robustness | `server/crashGuards.ts` (a rejected background promise is logged, process stays up) | a synchronous crash ends the process; the Windows service restarts it |
| Database | `drizzle/*.sql` (13 SQL migrations), `scripts/migrate.ts` | never edit an applied migration; add a new one |
| Windows packaging | `windows/` | see below |
| Tests | `tests/e2e/` (API suites `test-*.mjs`/`.mts`, Chrome suites `pw-*.mjs`, runners `run-*.sh`) | each runner makes its own throw-away PostgreSQL cluster |
| Tooling | `tools/dev` (doctor, setup, scan-secrets, verify-vendor), `tools/cloud/gate.sh` (staged gate), `tools/release` (assemble/publish/docs), `tools/ui`, `tools/directory` | |
| Docs | `docs/PROJECT-MAP.md` (routes, tables, permissions; regenerate with `node tools/dev/gen-map.mjs`), `docs/SECURITY-HARDENING-V4.md`, `docs/WINDOWS-TRIAL.md`, `windows/docs/guides/` (Arabic user guides) | |

Numbering: request / citizen numbers are drawn by `nextRequestSeq` / `nextCitizenSeq` in `server/app.ts` (advisory lock; they look above live rows **and** the trash). Do not go back to `count(*)+1` / `MAX+1`.

## Run for development (synthetic data, isolated)
```bash
npm ci
npm run doctor                         # lists missing prerequisites
# Linux / Kali / WSL2 (own PostgreSQL on 55433, app on http://localhost:3100, no .env needed)
tools/dev/dev-db.sh start && tools/dev/dev-run.sh
# Windows / any machine with PostgreSQL
npm run setup -- --create-db && npm run dev      # creates a git-ignored .env with fresh random secrets
```
The first administrator is created from the sign-in screen (no default passwords exist).

## Test
```bash
bash tools/cloud/gate.sh list          # stages and durations
bash tools/cloud/gate.sh static        # type-check, vendor check, RTL/UI tokens, secret scan (~2 min)
bash tools/cloud/gate.sh security backup eforms c360 archive completion network connectivity functional system search bundle   # one stage at a time (never in parallel in one checkout)
bash tools/cloud/gate.sh all           # whole gate, about an hour (CI: .github/workflows/ci.yml, manual `workflow_dispatch full_gate=true`)
```
Needs PostgreSQL 18 binaries and Chrome. Voice suites are skipped when whisper models are absent (`POMS_SKIP_VOICE=1`). Windows behaviour is tested on `windows-latest` by `.github/workflows/windows-trial.yml` (`windows/ci/test-trial.ps1`, 113 checks on the RC) and `windows-update-real.yml` (real previous-release → new update).

## Build the Windows installers (Linux host)
Needs: node 24, npm, `makensis`, `7z`, `zip`, `curl`, `git`.
```bash
npm ci
bash windows/fetch-packages.sh                         # downloads Node 24.22.3, PostgreSQL 18.4-1, OpenSSL 3.5.4, VC++ redist, WinSW 2.12.0 (~800 MB, not in Git)
curl -fL https://raw.githubusercontent.com/winsw/winsw/v2.12.0/LICENSE.txt -o windows/offline-packages/winsw/LICENSE.txt   # the build also needs the WinSW licence text
( cd windows/offline-packages && sha256sum -c ../offline-packages.SHA256 )   # Node, OpenSSL, VC++ and the WinSW licence must be OK; PostgreSQL zip and WinSW exe are EXPECTED to differ today, see STABLE.md §5
POMS_PKG="$PWD/windows/offline-packages" bash windows/build-release.sh --no-sign   # CI/test build: the two installers only (no update package without a key)
bash windows/ci/make-ci-packages.sh                                                  # everything (installers + update .exe/.zip) signed with THROW-AWAY keys, as CI does
```
Outputs in `windows/output/`: `POMS-Setup.exe` (server/standalone), `POMS-Client-Setup.exe`, and (only when a key is given) `POMS-Update.exe`, `POMS-Update-<version>.zip` (+ `.sha256`). A production build is signed: `--key <private.pem> --key-id poms-trial-2026-12` (see "Signing"). The build embeds `version.json` (version, commit, time) and resolves the unpinned runtime readers (nodemailer, mailparser) from npm at build time, so two builds of the same commit are functionally equal but **not byte-identical** (STABLE.md §5 lists every difference found).
Version lives in `package.json` (+ lock) ; the update-test workflow has `EXPECT`/`FROM` versions; release notes in `windows/release-notes-ar.md`.
Release tooling: `tools/release/publish.sh <version> --draft|--promote`, `assemble.sh`, `make-test-report.mjs`, `make-docs.mjs` (guide PDFs through headless Chrome).

## Windows runtime layout (what the installer creates)
- Program `C:\POMS` (`app`, `app.prev`, `runtime\{node,pgsql,openssl}`, `services`, `scripts`, `config\poms.env`, `logs`). Data `C:\POMS-Data` (default; chosen at install): PostgreSQL cluster, archive, `db-backups`.
- Services (WinSW): `POMS-PostgreSQL` and `POMS-App`. Ports: app 3000, HTTPS 3343 (LAN mode), PostgreSQL 5433, internal remote proxy 3400 (loopback only). Default is isolated (127.0.0.1); LAN/phone access is an admin toggle; no external access by default.
- `windows/scripts/preflight.ps1` (requirements; blocks on busy 3000/5433, low disk), `open-poms.ps1` (waits for `/api/health`, then Chrome `--app`), `backup-db.ps1` (daily task `POMS V4 Daily DB Backup` 02:00), `restore-db.ps1`, `uninstall.ps1` (never deletes office data).
- PowerShell 5.1 needs a **UTF-8 BOM** in `.ps1` files containing Arabic (`build-release.sh` checks the list).
- `C:\POMS\config\poms.env` holds `SESSION_SECRET` and `BACKUP_ENCRYPTION_KEY`. **Losing it makes encrypted backups unreadable.** It is not in Git; keep an offline copy.

## Signing (update packages)
Ed25519. The public key(s) are in `server/system/trusted-keys.json` (id `poms-trial-2026-12`). The **private key lives only outside Git** (`~/POMS-Dev/keys/` on the build computer; must be backed up offline). CI uses a throw-away key. Without the private key a new signed update for already-installed offices cannot be produced: generate a new key pair (`tools/release/keygen.mjs`) and ship it first as an extra trusted key (`build-release.sh --extra-trusted`).

## Known open items (from the RC review — see `STABLE.md`)
- **Production blocker:** the daily DB backup task keeps only the newest 30 `poms-*.dump` files and deletes older ones (`windows/scripts/backup-db.ps1 -Keep 30`). Owner decision required before production.
- EXE is unsigned (SmartScreen warning). Real Windows 10/11 desktop trial, reboot, phones, printers, real Tailscale: not yet verified. The retention setting is stored but not enforced. Reports are client-side.
- The in-app / `POMS-Update.exe` update does not refresh old shortcuts: run `POMS-Setup.exe` over the existing install.

## Style
Match the surrounding code (naming, comment density). Reuse existing scripts/helpers. Keep reports short. Use `tools/dev/test.sh quick` (type-check) while developing and the matching suite before committing.
