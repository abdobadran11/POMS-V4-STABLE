# POMS V4 — حالة فرع التطوير

آخر تحديث 2026-12-13 على `codex/v4.3-core`. نقطة الاستلام `c149bd0`، ونسخة Codex السابقة محفوظة في `backup/codex-local-7b92161`.

| المرحلة | حالة الاعتماد |
|---|---|
| T01 وT02 | اعتمد المركز الأساس البرمجي وقياس النشاط. اختبارات Windows الفعلية ما زالت معلقة. |
| T03 المأموريات، T04 المتابعة، T05 التقارير | نفّذها Claude وراجعها Codex. القرار للمركز بعد معالجة الملاحظات أدناه. |
| T06 عقد Monitor V2 | المراجعة الثالثة وتجربة المستهلك على فرع Monitor المعزول. تجميد العقد والناشر والربط الحي معلّقة. |
| T06 ناشر المونيتور (فرع `claude/v4.3-publisher`) | منفَّذ ومختبر ببيانات صناعية وبشيفرة المستهلك الفعلية؛ لا رفع حي. [التفاصيل](T06-PUBLISHER-AR.md). الترحيل 0023. |
| T09 وT10 | تنتظران الاعتماد. |
| تبسيط الواجهة (فرع `claude/v4.3-ui-simplify`) | قائمة من 8 بنود، «ملف وارد/صادر جديد»، مفتاح `showLegacyUi`، «حول البرنامج». [التفاصيل](UI-SIMPLIFY-AR.md) |

[ملاحظات المراجعة والتجربة المستقلة](T03-T05-CODEX-REVIEW-AR.md) · [نتيجة CI للمصدر المختبر في T05](https://github.com/abdobadran11/POMS-V4-STABLE/actions/runs/49125542789)

## سجل 2 ديسمبر وما قبله

السطور التالية سجل تاريخي للفروع والإصدارات المذكورة فيها. الحالة الحالية أعلاه.

## Done and merged into develop
- Dev environment (worktrees, dev DB :55433, gate `tools/dev/check.sh`), Smart Archive (DMS), scanner bridge, plugin `poms`, auto-runner, global + voice search.
- **LAN mode** (default isolated): admin toggle in Settings → Network or `tools/dev/lan.sh on|off`; private-IP listeners only, IP re-detected every 5 s, HTTPS with a name-constrained local CA, QR codes, devices/sessions list. `server/network/*`, `drizzle/0008`, `docs/NETWORK.md`.
- **Mic button** never dead: clickable, shows the exact Arabic reason (admin off / engine or model missing / not HTTPS / unreachable) + button to the voice settings.
- **Voice text clean-up** `server/voice/post.ts`: spoken numbers → digits, ministry snapping after وزارة/هيئة…, hallucination/prompt-echo dropped, citizen names never rewritten; context prompt from the office's own top ministries. User always edits the text before searching.
- **Auto Mode**: POMS-only rules live in `~/POMS-Dev/claude-project-settings.json` (outside Git, backup in `~/POMS-Dev/settings-backup/`), copied to `.claude/settings.local.json` of each worktree and by `new-feature.sh` for new ones. `$defaults` kept; global settings untouched. Pre-push hook blocks pushing it.

## Tests (all green before merge)
whatsapp 45 · auth 28 · chat 62+5 · ui 20 · archive 143 · ui-archive 25 · completion 33 · pw-archive 34 · nlu 33 · search 63 · pw-search 32 · post 20 · network 38 · pw-network 17. Run: `tests/e2e/run-all.sh`, or one suite (`run-search.sh`, `run-network.sh`, `run-archive.sh`).

## Citizen 360 + Service Directory (branch feature/citizen360-directory)
See `docs/CITIZEN360-DIRECTORY.md` and `data/directory/README.md`. Migration 0009 (next free: 0010). Dev directory seeded with 31 organisations / 19 regions from public sources (none officially verified; NOT a complete census). Tests: `tests/e2e/run-c360.sh`.

## Voice models (this VM: 8 cores, no AVX)
Egyptian dialect, 3 long clips (25–29 s), prompt on: base WER 0.84 (noisy 1.00), 0.8× real time, 180 MB · small WER 0.70 (noisy 0.90), 3.6× real time, 370 MB. Short commands (6 s): base ≈5 s, small ≈19 s. **Default stays base**; choose small in Settings on stronger CPUs. No recordings of real office commands exist yet: record with `tools/voice/record-set.html` and run `tools/voice/bench.mts`.

## Not tested / limits
Real phone (CA install, phone microphone), real microphone, Windows (openssl for the certificate, whisper-cli.exe in installer), AVX machines, other Wi-Fi/VPN setups. Voice accuracy on hard dialect is low (WER 0.7–0.8). CA is installed per device by hand. `HOST=0.0.0.0` deployments bypass LAN mode.

## Next (not started; needs the user's go-ahead)
Admin dashboard · record office commands and re-benchmark · Windows packaging of the voice engine/openssl · release (needs backup + approval).

## Windows office trial — 4.1.0-trial.1 (branch feature/windows-office-trial, merged into develop, tag `v4.1.0-trial.1`, GitHub PRE-release)
See `docs/WINDOWS-TRIAL.md`. Installers (Server / Client / Update + signed update package), Control Center, devices & sessions, Tailscale remote access (off by default, 2FA + approved device), Update Center with rollback, diagnostics, idempotent retries, system theme, unified registration, lazy-loaded sections.
Tests: Linux gate all green (system-units 33, system 110, pw-system 42, updater 23 + all earlier suites); **real Windows (GitHub Actions windows-latest): install, services, HTTPS LAN with bundled openssl, client pinning, in-app update, POMS-Update.exe, rollbacks (crash + migration), uninstall keeps data, reinstall, 5 concurrent users: 82 checks passed, 0 failed.**
Not covered: real office PC / Windows 10 itself, real remote access from an outside network (needs a Tailscale account), microphone/scanner, Authenticode signing (no certificate: EXE are unsigned, SmartScreen warns; update packages ARE signed with Ed25519, private key in ~/POMS-Dev/keys/ outside Git).
Release flow: `windows/build-release.sh --key <pem> --key-id <id>` -> `tools/release/publish.sh <version>` (GitHub pre-release) -> `tools/release/assemble.sh` (Desktop folder POMS-WINDOWS-OFFICE-TRIAL). CI: `.github/workflows/windows-trial.yml` (build + clean-Windows test), `release-windows.yml` (reusable unsigned build).
Migration 0010 taken (next free: 0011).
