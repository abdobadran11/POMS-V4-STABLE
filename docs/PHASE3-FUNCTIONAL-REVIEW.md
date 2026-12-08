# Phase 3 — functional review of POMS V4 (inventory, defects found, fixes)

Branch `feature/functional-review` (from `feature/network-connectivity` at `d25a571`). All tests ran on throw-away PostgreSQL clusters with synthetic data; no office database, no port 3443/5432, no Tailscale, no Windows build.

## 1) Inventory

| Module | Exists | Existing tests | Phase 3 | Open gaps |
|---|---|---|---|---|
| Citizens (CRUD, import, public portal, Citizen 360, directory) | complete | c360 125, pw-c360 38, pw-register 56, portal 21+36 | numbering, import path, trash restore | the citizens Excel import button was changed like the ministries one but is only covered by the API test and the type check, not by a Chrome click-through |
| Requests + ministries + links | complete | pw-classic, lists 116, pw-lists 78 | numbering after deletion/concurrency, type/status validation, links lost on restore | — |
| Smart archive (DMS), scanner bridge | complete | archive 143, completion 33, pw-archive 34… | not re-tested beyond existing | scanner hardware not testable |
| Global search + voice | complete | nlu 33, search 54 (+9 voice skipped), pw-search skipped | — | voice/whisper not testable here |
| Letters + printing | complete | pw-comms | template creation was not audited (fixed); save/print/permissions tested | no server-side PDF; printing is the browser's |
| WhatsApp links, groups, templates | complete | whatsapp 45 | not re-tested | — |
| Chat (REST + WebSocket) | complete | chat 62+5 | five simultaneous WebSocket users: 20 checks | — |
| Employees + permissions | complete | admin/system suites | escalation, suspend, reset, delete, immediate effect of permission changes: tested, no defect | — |
| Manager dashboard | complete | pw-ui | totals compared with the database; closed to non-managers | — |
| Reports | client side (built from the data feed, Excel written in the browser) | pw suites | — | no server report API; no dedicated report test |
| E-forms | complete | eforms 126, pw-eforms 98+28 | — | Google service not testable |
| Backup / restore | complete | backup 39+45+17+18+23… | — | **the retention setting is stored but nothing prunes old backups** (disk grows until the owner deletes them) |
| Settings, secretariats, notifications | complete | — | audit gaps, validation, forged categories | — |
| Network, remote manager | phase 2 | network 38+17, system 118+47, remote-origin 39 | — | real Tailscale not tested |

## 2) Defects found by the tests and fixed

| # | Defect | Proving test | Fix |
|---|---|---|---|
| 1 | **Request numbers were `count(*)+1`.** After ANY deletion the next request clashed with a live number: every later request failed with "حدث خطأ أثناء معالجة البيانات". Simultaneous desks drew the same number (12 parallel requests: most failed). | `test-functional` "a request created AFTER a deletion…", "12 simultaneous requests…" | `nextRequestSeq`: one advisory lock + the draw looks above live rows **and** the trash |
| 2 | Citizen numbers were `MAX+1`: simultaneous desks clashed (3 of 24 succeeded), and a number waiting in the trash was reissued so restoring that citizen failed. | `test-multiuser` (earlier commit), `test-functional` trash/sequence checks | `nextCitizenSeq` (same lock, looks above live rows and the trash) at the three allocation sites |
| 3 | Unknown request types and statuses were stored. | "an unknown request type / status is refused" | validated against `REQUEST_TYPES` / `REQUEST_STATUSES` (400) |
| 4 | Restoring a trashed request **lost its ministry links** (dispatch status, per-ministry numbers). | "restoring it brings back the request, its history AND its ministry links" | links kept in the trash snapshot and restored |
| 5 | A restore that inserted nothing (id/number clash) still answered success and **dropped the trash item** (silent data loss). | "restoring the old record then CLASHES…" | 409, nothing removed from the trash (requests and citizens) |
| 6 | Letter-template creation and secretariat edit/deactivation were not audited. | audit checks | audit entries with actor and before/after values |
| 7 | Backup retention accepted 0, negative and absurd values. | "a backup retention of zero, negative or absurd size is refused" | 1…3650 whole days |
| 8 | Any employee could forge administrator/system notification categories (`admin_delete_alert`, `system`). | "…always a plain direct task" | staff tasks are always `direct_task`; lengths capped |
| 9 | **Spreadsheet imports (citizens, ministries) were parsed by SheetJS 0.18.5 inside the browser page** (known prototype-pollution / ReDoS flaws). | `pw-functional`, `test-functional` spreadsheet section | parsed on the server by the isolated worker (`POST /api/spreadsheets/rows`); the page no longer reads untrusted workbooks |
| 10 | A rejected background promise (about forty `void task()` calls) would end the whole server and sign everyone out. | `test-crash-guards` (control: the unguarded process dies) | `server/crashGuards.ts` logs it and keeps running (a synchronous uncaught exception still ends the process; the Windows service restarts it) |

## 3) xlsx and worker threads

- Server reads of untrusted workbooks (archive preview, directory import, and now the citizen/ministry import) go through `server/xlsxSafe.ts` (container limits, frozen prototypes, timeout, memory ceiling, plain data back). Hostile files tested: prototype-polluting sheet name, container with 2500 parts, garbage, wrong extension, empty.
- Browser-side reading is removed (defect 9). Writing spreadsheets (exports) stays in SheetJS and is not affected by the known flaws.
- The only worker is the xlsx reader; the only other thread-like component is tesseract (OCR), which already has an `errorHandler` (phase 3 security). No other worker threads exist.
- **Not done:** upgrading the package to SheetJS 0.20.x. It is not published on npm (0.18.5 is the last); it has to be downloaded from the vendor's own server (`cdn.sheetjs.com`). That download was not approved, so the dependency stays at 0.18.5, mitigated as above.

## 4) Not tested / limits

Voice (whisper), scanner hardware, Windows (installer, service, Windows 10 itself), real Tailscale and tagged devices, a phone on real Wi-Fi, five real PCs, Google e-forms service, report screens beyond the existing UI suites.

## 5) Results (local full gate `tools/cloud/gate.sh all`, GATE OK)

All suites of `run-all.sh` passed, including the new ones: functional 97, pw-functional 7 (Chrome), ws-five 20 (five simultaneous WebSocket users), crash-guards 3, multiuser 18, pw-connectivity 16. Voice was available on the development machine (search 63/63, pw-search 32/32); on GitHub Actions the voice checks are skipped. Run against the code before this phase, the same functional suite fails on defects 1, 3, 4, 5 (and 2/6/7/8 through their own checks), which is the proof that it detects them.
