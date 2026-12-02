# Windows office trial release — progress log (for resuming after an interrupted session)
Branch `feature/windows-office-trial` (worktree `~/POMS-Dev/wt/claude-windows-office-trial`), version `4.1.0-trial.1`. Spec = the user's "Complete Windows Office Trial Release" brief (24 sections).
Rules: no main / production DB / live system; signing PRIVATE key lives in `~/POMS-Dev/keys/` (never in Git/EXE); no EXE in Git; release = GitHub **pre-release** only.

## Done (committed unless noted)
- [x] Migration `0010_system_trial.sql` (devices, login log, TOTP, idempotency, settings, update log; 3 columns on sessions).
- [x] `server/system/*`: version, totp, security (device identity, remote rules, login gate, session enforcement, idempotent retries), status (control center, diagnostics, support report), package (signed update packages), update (GitHub private releases / file / USB), routes.
- [x] `tools/release/{keygen,make-update}.mjs`, `tools/update/apply-update.ts` (stand-alone updater with rollback), unit tests `tests/e2e/test-system-units.mts` (30).
## Next
- [ ] API suite `test-system.mjs` + `run-system.sh`; updater suite `test-updater.mjs`.
- [ ] UI: «مركز النظام» (control center, devices, remote access wizard, updates, diagnostics, support, my security) + connection badge + Idempotency-Key client + login 2FA step.
- [ ] Windows: installer pages (office, admin, network, remote), Server/Client/Update EXEs, openssl for LAN HTTPS, remove public tunnel, client launcher with pinned CA, build script, CI workflow on windows-latest.
- [ ] Release: tag, GitHub pre-release + SHA256, desktop folder `POMS-WINDOWS-OFFICE-TRIAL`, PDFs, final report.
