# Windows office-trial release (4.1.0-trial.x)

Branch `feature/windows-office-trial`. Everything here is for a **trial inside the office**, not a production release. main and the live system are untouched.

## Deliverables (built by `windows/build-release.sh`, never committed to Git)
| File | What |
|---|---|
| `POMS-Server-Setup.exe` | Server / Standalone installer: bundled Node, PostgreSQL 18, OpenSSL, WinSW services, Arabic RTL wizard (14 screens), post-install self test |
| `POMS-Client-Setup.exe` | Employee PC: verified Chrome shortcut, pinned server id + office CA fingerprint, offline discovery, settings dialog |
| `POMS-Update.exe` | Embeds a signed update package + the updater; updates an existing server in place |
| `POMS-Update-<ver>.zip` | The signed package used by the in-app Update Center (GitHub Private Releases / USB) |
| `POMS-Release.zip` | All of the above + SHA256SUMS + PDFs |

## Architecture
- **Services:** `POMS-PostgreSQL` (localhost only) and `POMS-App` (WinSW, automatic start, restart on failure, rolling logs). Program in `C:\POMS`, data/archive/db-backups in the chosen data folder, secrets in `C:\POMS\config` (ACL: SYSTEM + Administrators).
- **Network:** the server listens on 127.0.0.1; LAN mode (installer choice, Control Center) opens private-IP listeners + local HTTPS (name-constrained CA issued with the bundled `openssl.exe`). Firewall rule: ports 3000 and 3343 on Private/Domain profiles only; PostgreSQL is never opened.
- **Remote access:** `server/system/security.ts`. Tailscale `serve` (tailnet only, never Funnel) → requests arrive from loopback with `Tailscale-User-Login`. Server rules: feature enabled + `remote.access` permission + TOTP enrolled **in the office** + approved device (random cookie token, hashed) + session bound to its origin. Off by default.
- **Smart connection:** `src/lib/api.ts` retries network failures with one `Idempotency-Key` per operation (server `sys_idempotency`), never reports success before the server answers; `ConnectionBadge` shows the real state; the Client launcher refuses a server whose id/certificate differs from the pinned one.
- **Update Center** (also embedded in Settings → «تحديث البرنامج» for `system.manage`; same `UpdatesTab` component; `GET /api/update/releases` lists the approved releases, `POST /api/update/download {tag}` stages the chosen one, never an older version): `server/system/{package,update}.ts` + `tools/update/apply-update.ts`. Package = ZIP(manifest.json, manifest.sig Ed25519, files). Verification: trusted key (compiled in), per-file SHA256, version greater than current, compatibility (`minFromVersion`), no extra/unsafe paths. Apply: mandatory encrypted backup + `pg_dump`, stop service, swap `app/` (previous kept as `app.prev`), migrate, start, health check (version must match), automatic rollback of program and database. The signing PRIVATE key stays in `~/POMS-Dev/keys/` (never in Git, EXE or CI artifacts). `POMS_TEST_TRUSTED_KEYS` is honoured only when `NODE_ENV` is not `production`.
- **Control Center / Diagnostics / Support:** `server/system/status.ts`, `src/components/system/SystemCenter.tsx`; every number is measured; the exported report is redacted.

## Tests
`tests/e2e/run-system.sh` (units 33, API 118, Chrome 47, updater 23) + the existing suites (`run-all.sh`). Windows: `.github/workflows/windows-trial.yml` + `windows/ci/test-trial.ps1` run the real installers on a clean `windows-latest` runner.

## Release 4.1.0-trial.1
GitHub pre-release `v4.1.0-trial.1` (private repository). SHA256 of every asset is in the release notes and in `SHA256SUMS.txt`. The CI Windows run that tested these installers (built with a throw-away CI key; the production build trusts only the real key) ended with 82 checks passed, 0 failed.

## Not covered
Real office hardware, Windows 10 specifically, real remote access from an outside network (needs a Tailscale account), scanner, microphone, SmartScreen behaviour, Authenticode signing (no certificate).
