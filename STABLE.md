# STABLE.md — what this archive is, and exactly what was verified

> **Update 2026-12-09 — release candidate 2:** the production-readiness work (backup retention fix, pinned and updated runtimes, key custody tools, new-computer restore test, V5-readiness docs) is on the branch `release/4.2.0-rc.2`; its pre-release `v4.2.0-rc.2` (tag -> build commit fbb43ba) and evidence are in `docs/RC2-REPORT-AR.md`. The sections below describe **rc.1** exactly as archived on `main` and the tag `v4.2.0-rc.1`, which are unchanged; items §5 and §6 are historical (most are closed in rc.2).


Created 2026-12-09 from the private development repository `abdobadran11/POMS-Enterprise`. Nothing in the stable line (`main`/`develop` there), the office services, or any production database was touched to make it.

## 1) Identity
| | |
|---|---|
| Version | `4.2.0-rc.1` — release **candidate** under trial on a separate Windows test machine; **not approved for production** (see §6) |
| Build commit of the delivered installers | `bcba85ad69621179bca21f9103736efd671879be` (branch `integration/v4-phase4` of POMS-Enterprise; `version.json` inside the installer says `bcba85ad6962`) |
| What the tag contains | the whole history of that branch (176 commits: `develop` 1ab4ffc + `feature/cloud-dev-setup`, `feature/network-connectivity`, `feature/functional-review`, then the phase-4 Windows work) + 2 commits made here |
| Difference build commit → tag | **documentation only**: guides 05/07/10 (`windows/docs/guides`), `README.md`, `CLAUDE.md`, `STABLE.md`, `docs/DISASTER-RECOVERY-AR.md`, `windows/offline-packages.SHA256`. Verify: `git diff --stat bcba85a v4.2.0-rc.1` |
| Release with the installers | https://github.com/abdobadran11/POMS-V4-STABLE/releases/tag/v4.2.0-rc.1 (pre-release) |
| The original DRAFT release `v4.2.0-rc.1` in POMS-Enterprise | unchanged: still a draft, no git tag there |

## 2) Delivered files (release assets) and SHA-256
| File | Bytes | SHA-256 |
|---|---|---|
| `POMS-Setup.exe` (server / standalone) | 101,351,993 | `014ab04d073b36df6bc020d67184fe26bb1dbf1d88b949f683c63be204ed9bfb` |
| `POMS-Client-Setup.exe` | 450,161 | `66d0029342b9dd121971416c1ba7256be06e00db3cdb3814cb43f83ede40d1ec` |
| `POMS-Update.exe` | 54,303,911 | `259b0df36390b523421c70e60626c85a198d3ae6815522f3d0dbcf89c9beca3e` |
| `POMS-Update-4.2.0-rc.1.zip` (Ed25519-signed, key id `poms-trial-2026-12`) | 55,297,649 | `902920fa82ee131364a08ac6bebfcad761d3ce19e7598cc5bc1e427b4e3baf77` |
Checked 2026-12-09: the local files, the hashes GitHub computed for the draft release in POMS-Enterprise, and the files uploaded here are the same bytes. PowerShell: `Get-FileHash .\POMS-Setup.exe -Algorithm SHA256`; Linux: `sha256sum -c SHA256SUMS.txt`.
The installers are **not code-signed** (Windows SmartScreen will warn).

## 3) Evidence that existed before this archive (all on GitHub Actions of POMS-Enterprise, build commit `bcba85a`)
| Check | Result | Link |
|---|---|---|
| CI: all stages + full gate | success | https://github.com/abdobadran11/POMS-Enterprise/actions/runs/48158629801 |
| Windows runner (`windows-latest`): clean install, preflight, services, backup→restore, rollback, crash recovery, Chrome renders login | success, 113 passed / 0 failed (attempt 1 had died on an npm-cache EEXIST infrastructure error and was re-run) | https://github.com/abdobadran11/POMS-Enterprise/actions/runs/48158543073 |
| Real update: published `4.1.0-trial.2` → this release's signed package, with data preserved | success, 35/35 | https://github.com/abdobadran11/POMS-Enterprise/actions/runs/48158543681 |
Limits of that evidence: the runner is Windows **Server**, not a Windows 10/11 desktop; no real reboot, SmartScreen, phones, printers or real Tailscale. The 113-check run **built its own installers in CI**; the delivered `POMS-Setup.exe` was built on the maintainer's machine (see §5): the update test did use the delivered release assets.

## 4) Verified while making this archive (2026-12-09)
| Check | Result |
|---|---|
| Secret / data scan of the tree and of every added line in the 176 commits (`tools/dev/scan-secrets.mjs`) | 0 blocking findings (tree: 531 files; history: every line added in the branch history). Review items are all synthetic test values (`2900…` national-id-shaped numbers, `0100000…` phones, test passwords in tests/CI scripts). One personal e-mail appears as git author on every commit and in one report: it is the owner's own address. |
| Files that must not be here (`.env`, `*.pem`, `*.key`, `*.dump`, `*.exe`, `*.zip`, databases, backups) | none tracked, none ever added in the history of the pushed branch (only `.env.example` with placeholders and the checksummed `vendor/xlsx-0.20.3.tgz`) |
| Tracked data | `data/directory/hawamdeya-abunomros.json`: 19 public organisations/regions with source URLs, no phones, no national ids |
| Signing material | only the **public** key is in the repo (`server/system/trusted-keys.json`); the private key is not, and never was |
| Clean rebuild | see §5 |

## 5) Clean rebuild from a fresh clone (done, with differences)
Procedure: fresh `git clone`, `npm ci`, `windows/fetch-packages.sh` (official download sources), `windows/build-release.sh --no-sign` (≈ 8 minutes) and `windows/ci/make-ci-packages.sh` (throw-away signing keys, all artifacts incl. update `.zip`/`.exe`). Both completed with exit 0.
Compared with the delivered `POMS-Setup.exe` (extracted with 7-Zip): **same 3,760 files; 27 differ; the compiled application (`app/server/*.js`, `dist/`, `drizzle/`) is byte-identical.** The 27 differences, all explained:
| Difference | Cause | Impact |
|---|---|---|
| `services/poms-app.exe` (WinSW) | the delivered installer embeds a WinSW binary with sha256 `99baa112…bcb7` (a version string `2.14.1.0`), whereas `fetch-packages.sh` today downloads the official v2.12.0 (`05b82d46…a0da`, 18,243,033 bytes vs 18,844,475). Which one is "right" was not determined. | **Provenance gap**: the 113-check CI run used the freshly downloaded 2.12.0; the delivered EXE contains the other. Extract the exact one with `7z e POMS-Setup.exe services/poms-app.exe`. Worth an owner decision before production. |
| `app/server/node_modules/nodemailer` (10.6.3 → 10.6.5), `mailparser` (3.15.2 → 3.15.3) and their lock files | `windows/prepare-runtime.sh` resolves these runtime readers from npm without a lock file | build is **not reproducible over time**; a rebuild picks up newer patch versions. Fix later: pin them. |
| `app/server/package.json` | contains the absolute build path of `vendor/xlsx-0.20.3.tgz` | cosmetic |
| `app/version.json`, `app/integrity.json` | build time and commit hash are embedded | expected |
| `scripts/preflight.ps1`, `scripts/open-poms.ps1` | the delivered build copied the LF version; a fresh clone checks `*.ps1` out with CRLF (`.gitattributes`: `*.ps1 text eol=crlf`) | content identical apart from line endings; both have the UTF-8 BOM PowerShell 5.1 needs |
| `downloads/POMS-Client-Setup.exe` | contains the scripts above | follows from the rows above |
Third-party inputs (`windows/offline-packages.SHA256` = the files used for the delivered build): Node 24.22.3, OpenSSL 3.5.4, VC++ redistributable and the WinSW licence matched after a fresh download. The PostgreSQL 18.4-1 zip differs as a file (`4ef3dac7…` local, 348,457,534 bytes vs `7effe34c…` today, 337,444,127 bytes) but **all 22,043 entries have identical CRCs** (only the zip container differs).

## 6) Not verified / open (do not hide these)
1. **Production blocker م1:** the daily task `POMS V4 Daily DB Backup` keeps the newest 30 `poms-*.dump` and deletes the older ones (`windows/scripts/backup-db.ps1`, `-Keep 30`). It contradicts "never delete a backup automatically". Not changed here (stable archive). Needs the owner's decision.
2. The release candidate has **not yet been installed** on a separate Windows 10/11 test machine by the owner (checklist prepared outside this repo); no real reboot, SmartScreen, phone-over-Wi-Fi, printer or Tailscale test.
3. Unsigned installers; WinSW provenance gap and unpinned runtime readers (§5).
4. SheetJS 0.20.3 (vendored) was verified by its official source URL, license and reproducible pinning but **not cross-checked against an independent mirror** (the vendor's git host blocks automated download and the GitHub mirror lacks the tag).
5. Backup retention *setting* is stored but not enforced; reports are generated in the browser; the in-app / `POMS-Update.exe` update does not refresh old shortcuts (run `POMS-Setup.exe` over the install).
6. The restore paths for a brand-new computer (`docs/DISASTER-RECOVERY-AR.md` ب-1/ب-2/ب-3) were written from the code and the existing tests; they were **not rehearsed end to end** on Windows.
7. The signing private key and `poms.env` of each office are outside GitHub on purpose; they must be backed up offline by the owner.

## 7) Contents excluded on purpose
`.env*` (except `.env.example`), keys/certificates, database dumps and backups, office storage and attachments, citizens' and employees' data, `node_modules`, `dist`, build outputs, third-party runtime archives (~800 MB; re-downloaded by `windows/fetch-packages.sh`), and every `.exe`/`.zip` (the installers are release assets, not Git content). `.gitignore` and the repo's pre-push guard (`.githooks`) enforce this.
