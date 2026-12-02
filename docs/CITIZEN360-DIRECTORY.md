# Citizen 360 · Service Directory · Health services · Correspondence
Migration `0009_citizen360_directory.sql` (additive; no table dropped; `requests.org_id` added with default ''). Code: `server/c360`, `server/directory` (importer, routes, health, corr), UI `src/components/c360`. Tests: `tests/e2e/run-c360.sh` (API + Chrome, part of `run-all.sh`).

## Extending without code (all data-driven)
- **New classification / custom field:** Citizen 360 → *إعدادات التصنيفات* (needs `c360.settings`): kind text/number/date/single/multi, required, sensitive, own view/edit permission, order, enable/disable. It appears at once in the file, filters, statistics, search, export. Categories or options that hold data cannot be deleted (disable them). Age group is computed from the birth date (edit its ranges via option meta).
- **New sector / organisation type / region (governorate → village) / service type / channel / status / custom organisation field / health service kind:** Directory → *الإدارة والقوائم* (needs `directory.manage`).
- **New organisations:** the form, or *استيراد وتصدير* (xlsx/csv/json: map columns → preview → apply; duplicates by normalised name+region+parent; existing records only get empty fields filled; differing values become *conflicts* to review; every batch can be rolled back). Seed: `tools/directory/seed.sh [file.json]` (dev DB).
- **Ministries** stay in their table and are mirrored automatically into the directory (`ministry_id` link), so nothing is duplicated.

## Privacy / security rules enforced on the server
Categories flagged *sensitive* (marital, orphan status, needs) or with their own permission are invisible to others in lists, filters, statistics, exports, profile and timeline (a filter on a hidden category is ignored, a statistic on it answers 400). Family links show relatives only with recorded consent. Sensitive reads, exports and health-request reads are audited. National ID → birth date/gender is only a *suggestion* the user confirms; nothing else is inferred. Card QR = app link with the file number only. Documents shown in tabs/timelines are filtered by the archive ACL and confidentiality. Statistics are aggregate planning tools; categories must never be used for political/electoral targeting or discrimination in services.
## Health services
No medical decisions or prioritisation. Availability records need *source*, as-of time and the employee, are never overwritten (history kept), and anything older than 24 h is flagged *needs re-confirmation*.
## Correspondence
Outgoing / incoming sections list **approved** archive documents with original number/date, organisation, request, citizen, replies (many incoming replies per outgoing letter). Suggestions (direction, organisation, request, citizen from OCR text) never link anything until a person approves; same-content files are reported (the archive already stores one blob per SHA-256). Bulk import of old archives: Smart Archive folder import, then classify in the pending queue.

## Unified registration (Citizen 360 is the citizens screen)
- Sidebar: one entry «المواطنون (Citizen 360)». The old list (edit / import / export / ID-card view) is kept as the tab «السجل التقليدي»; `#citizens` and search results still reach it. No second store: both read `citizens`.
- `RegisterWizard` (`src/components/c360/RegisterWizard.tsx`) is the only registration form: opened from the Citizen 360 button, the legacy tab, the dashboard quick action. Stages: basic data → social → address → services → documents & review. Data is kept while moving between stages.
- Core data goes through the unchanged `POST /api/citizens` (ID-card images, NID uniqueness 409, audit, folders); birth date / area / classifications follow via `/api/c360/citizens/:id/profile|values` and stay optional (a failure there never loses the registration).
- Every active category the user may edit is rendered from the settings: group «الأساسية» → stage 1, a group whose name mentions احتياج/خدمات (or key `needs`) → stage 4, any other group → stage 2. A new category appears in the form, file, search, filters and statistics without code. A category marked required blocks only the final submit.
- `GET /api/c360/dup-check`: same national ID blocks, same phone / same normalized name only warns.
- `citizens.view` implies `c360.view` and `citizens.create` implies `c360.edit` (server + client). Statistics, export, sensitive data and settings remain separate permissions.
- Tests: `tests/e2e/pw-register.mjs` (Chrome: wizard, new category, duplicates, ID image, hub/legacy/dashboard/statistics, receptionist permissions, phone width).

## System theme and deep links
- One light/dark theme for the whole app (`src/context/ThemeContext.tsx`, key `poms_theme`; old `poms_c3_dark` / `dms_dark` are migrated once). The toggle lives in the top bar (and on the login / portal screens); Citizen 360 pages do not repeat it; the archive toolbar and the search panel keep theirs, bound to the same state.
- Dark mode is screen-only (`@media screen`): printing stays white. Letter paper (`.print-sheet`) stays white with dark ink; QR images get a white frame (scanners need a light quiet zone); no CSS filter is applied to images, so ID-card photos keep their pixels.
- Registration number in the legacy list opens the unified file inside Citizen 360. `CitizenProfile` takes `initialTab`; deep link `#c360/<file-number>/<tab>` (basic, social, docs, timeline, card, …).
- Tests: `tests/e2e/pw-theme.mjs` (contrast scan per screen in light and dark, QR, paper, print, persistence) and the added checks in `pw-register.mjs`.
