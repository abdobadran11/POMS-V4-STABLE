# POMS V4 STABLE — instructions for Claude / Codex / any maintainer

This repository is the **frozen, verified source archive** of POMS V4 Enterprise (office-management system of MP Mohamed Kleib). `main` and the tag `v4.2.0-rc.1` are the archive of the first Windows release candidate and **never change**; the production-readiness work lives on `release/4.2.0-rc.2` (release candidate 2). Read `STABLE.md` first: it states the build commit, the file hashes and what is (and is not) verified; `docs/RC2-REPORT-AR.md` explains what rc.2 changed and its evidence.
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
| Print centre (V4.3) | `server/print/` (`core.ts` data / numbering / finalise, `routes.ts` `/api/print/*`, `render.ts` PDF), `src/lib/printDoc.ts` (document schema, sanitiser, fields), `src/components/print/` (editor on the vendored TipTap bundle `vendor/tiptap/`), migration `0026`; doc `docs/PRINT-CENTER-AR.md` | documents are ProseMirror JSON validated by a whitelist, never HTML; the final copy is stored ONCE in the archive (`storeAutoDoc`), shown elsewhere by links; stage `bash tools/cloud/gate.sh print` |
| Spreadsheets | `server/xlsxSafe.ts` (isolated worker, container limits, `__proto__` refusal), `server/spreadsheets.ts` (`POST /api/spreadsheets/rows`) | SheetJS 0.20.3 is **vendored** in `vendor/` (checksummed; `node tools/dev/verify-vendor.mjs`) |
| Backup / restore | `server/backupCore.ts`, `backupService.ts`, `backupKeys.ts`, `backupFiles.ts`; doc `docs/BACKUP-RESTORE.md` | encrypted v2 format; key is separate from the dump; dry-run + approval binding before restore |
| Network / remote | `server/network/` (LAN, HTTPS, local CA), `server/system/security.ts` (origin classification: loopback port `PORT+400` for Tailscale-proxied requests, default deny without identity) | docs `docs/NETWORK.md` |
| System center, updates | `server/system/` (`status.ts`, `update.ts`, `package.ts`, `version.ts`, `disk.ts`, `trusted-keys.json`), `tools/update/apply-update.ts` | signed update packages (Ed25519), automatic rollback to `app.prev` |
| Robustness | `server/crashGuards.ts` (a rejected background promise is logged, process stays up) | a synchronous crash ends the process; the Windows service restarts it |
| Database | `drizzle/*.sql` (13 SQL files, 0000-0012), `scripts/migrate.ts` | never edit an applied migration; add a new one |
| Windows packaging | `windows/` | see below |
| Tests | `tests/e2e/` (API suites `test-*.mjs`/`.mts`, Chrome suites `pw-*.mjs`, runners `run-*.sh`) | each runner makes its own throw-away PostgreSQL cluster |
| Tooling | `tools/dev` (doctor, setup, scan-secrets, verify-vendor), `tools/cloud/gate.sh` (staged gate), `tools/release` (assemble/publish/docs), `tools/ui`, `tools/directory` | |
| Docs | `docs/PROJECT-MAP.md` (routes, tables, permissions; regenerate with `node tools/dev/gen-map.mjs`), `docs/SECURITY-HARDENING-V4.md`, `docs/SECURITY-REVIEW-RC2.md`, `docs/WINDOWS-TRIAL.md`, `windows/docs/guides/` (Arabic user guides), `docs/v5-readiness/` | |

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
Needs: node 24, npm, `makensis`, `7z`, `zip`, `curl`, `git` (and `pwsh`, `gpg` for the static gate's PowerShell and key-custody tests).
```bash
npm ci
bash windows/fetch-packages.sh      # downloads Node 24.24.0, PostgreSQL 18.7-2, OpenSSL 3.5.10, VC++ redist, WinSW 2.12.0 (~800 MB, not in Git) and STOPS unless every file matches windows/offline-packages.SHA256
bash windows/ci/make-ci-packages.sh # everything (installers + update .exe/.zip) signed with THROW-AWAY keys, as CI does; or:
POMS_PKG="$PWD/windows/offline-packages" bash windows/build-release.sh --no-sign   # the two installers only (no update package without a key); build-release.sh also refuses unpinned runtimes (POMS_ALLOW_UNPINNED=1 only for experiments)
```
Outputs in `windows/output/`: `POMS-Setup.exe` (server/standalone), `POMS-Client-Setup.exe`, and (only when a key is given) `POMS-Update.exe`, `POMS-Update-<version>.zip` (+ `.sha256`). A production build is signed: `--key <private.pem> --key-id poms-trial-2026-12` (see "Signing"). The build embeds `version.json` (version, commit, time), so two builds of one commit differ in those bytes only. The runtime readers (nodemailer, mailparser, PDF/OCR/Office parsers) are **pinned**: `windows/runtime/package-lock.json` is cut from `package-lock.json` by `node tools/release/make-runtime-lock.mjs` (`--check` is part of the static gate) and installed with `npm ci`; after changing a runtime dependency regenerate it.
Version lives in `package.json` (+ lock) ; the update-test workflow has `EXPECT`/`FROM` versions; release notes in `windows/release-notes-ar.md`.
Release tooling: `tools/release/publish.sh <version> --draft|--promote`, `assemble.sh`, `make-test-report.mjs`, `make-docs.mjs` (guide PDFs through headless Chrome).

## Windows runtime layout (what the installer creates)
- Program `C:\POMS` (`app`, `app.prev`, `runtime\{node,pgsql,openssl}`, `services`, `scripts`, `config\poms.env`, `logs`). Data `C:\POMS-Data` (default; chosen at install): PostgreSQL cluster, archive, `db-backups`.
- Services (WinSW): `POMS-PostgreSQL` and `POMS-App`. Ports: app 3000, HTTPS 3343 (LAN mode), PostgreSQL 5433, internal remote proxy 3400 (loopback only). Default is isolated (127.0.0.1); LAN/phone access is an admin toggle; no external access by default.
- `windows/scripts/preflight.ps1` (requirements; blocks on busy 3000/5433, low disk), `open-poms.ps1` (waits for `/api/health`, then Chrome `--app`), `backup-db.ps1` (daily task `POMS V4 Daily DB Backup` 02:00; checks the dump with `pg_restore --list`; **never deletes a backup**), `backup-policy.ps1` (optional `config\backup-policy.json`: `keep-all` default, or `archive-old` which MOVES old dumps to `db-backups\archive`, plus a SHA-256-verified secondary copy), `restore-db.ps1`, `keys-vault.ps1` (passphrase-protected vault of `poms.env` + vault keys: `-Export` / `-Import`), `uninstall.ps1` (never deletes office data).
- PowerShell 5.1 needs a **UTF-8 BOM** in `.ps1` files containing Arabic (`build-release.sh` checks the list).
- `C:\POMS\config\poms.env` holds `SESSION_SECRET` and `BACKUP_ENCRYPTION_KEY`. **Losing it makes encrypted backups unreadable.** It is not in Git: run `keys-vault.ps1 -Export` and keep the vault file offline.

## Signing (update packages)
Ed25519. The public key(s) are in `server/system/trusted-keys.json` (id `poms-trial-2026-12`). The **private key lives only outside Git** (`~/POMS-Dev/keys/` on the build computer; must be backed up offline). CI uses a throw-away key. Custody: `tools/release/keys-custody.sh backup|verify|restore` packs the key into one GnuPG-encrypted file for an offline medium and proves it still matches the trusted public key (tested with throw-away keys in `tests/e2e/test-keys-custody.sh`). Without the private key a new signed update for already-installed offices cannot be produced: generate a new key pair (`tools/release/keygen.mjs`) and ship it first as an extra trusted key (`build-release.sh --extra-trusted`).

## Known open items (rc.2 — details in `docs/RC2-REPORT-AR.md`)
- Unsigned installers (SmartScreen warning; study in `docs/CODE-SIGNING-AR.md`, no certificate purchased).
- Not verifiable in CI: real Windows 10/11 desktop, reboot, phones, printers, real Tailscale. The Windows job runs on Windows Server images (2022/2025).
- GitHub branch protection is unavailable for a private repository on the Free plan.
- The in-app / `POMS-Update.exe` update does not refresh old shortcuts: run `POMS-Setup.exe` over the existing install. Reports are generated in the browser.

## V5 readiness
`docs/v5-readiness/` (architecture, API contracts, database, permissions, design tokens, migrations, integrations, integration guide). The generated files are checked by the static gate (`npx tsx tools/dev/gen-v5-docs.mts --check`). V5 is developed elsewhere; **no V5 integration is performed in this repository**.

## Style
Match the surrounding code (naming, comment density). Reuse existing scripts/helpers. Keep reports short. Use `tools/dev/test.sh quick` (type-check) while developing and the matching suite before committing.
