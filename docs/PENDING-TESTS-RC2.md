# rc.2: pending tests and remaining issues (saved 2026-12-09, work paused by the owner)

Status: `v4.2.0-rc.2` is published as a PRE-RELEASE for trial on a separate Windows 10/11 test machine only (tag -> build commit fbb43ba). Not approved for production. No code, release or office service changes while paused. No V5 integration.

## Pending tests (NOT passed, not counted as passed)
| Test | Why pending | How to resume |
|---|---|---|
| `POMS-Setup.exe` (rc.2) run OVER a live rc.1 installation, no uninstall | Never proven in CI. Test written (`windows/ci/test-setup-over.ps1`); GitHub refused to start the job (Actions billing / spending limit) | After the owner fixes billing: push a commit containing `[update-setup]` to branch `ci/update-real` (merge `release/4.2.0-rc.2` first) |
| Update Center downloads rc.2 from GitHub (published pre-release) | Same billing block (run 48422173582, job did not start) | Same push with `[update-github]` |
| Guide 12 on a real Windows 10/11 machine (clean install, update from rc.1, uninstall/reinstall, zip update) | The owner runs it | Owner sends the filled guide, `fp-before/after.txt`, logs |
| Guide 11: reboot, phone, printer, second PC, SmartScreen | Needs real devices | Owner |

## Remaining issues
- Critical: none known (but no real Windows 10/11 evidence for rc.2).
- Medium: unsigned installers (SmartScreen; study in `docs/CODE-SIGNING-AR.md`, nothing bought); in-app / zip update does not refresh runtimes or shortcuts; one unexplained intermittent full-gate failure (run 48385156546); GitHub Actions billing/spending limit blocks all CI; Actions artifact quota full (old repo artifacts expire 2026-12-15); no branch protection on the Free plan; 7-day session without inactivity timeout; rc.1 installs default to the old update repository (set it once, guide 05); over-install may leave no `app.prev` / `pre-update-*.dump`.
- Minor: 11 moderate npm advisories in build/preview tooling; `ci/update-real` CI branch exists in this repository; scratch folder `~/POMS-Dev/stable-verify` (3.6 GB) not deleted.

Untouched: `main` (41149e9), tag `v4.2.0-rc.1`, old repository, office services, production data, V5 repositories. Billing and spending limits were not changed and nothing was purchased.
