# Guide: integrating a future (V5) module into V4 — **not executed now**

This guide exists so that integration, when the owner decides to do it, is mechanical and safe. Nothing here has been applied; no V5 repository was read or modified. The V4 design (tokens, components, layout, RTL, fonts) is frozen: modules **adopt** it, they do not redesign it.

## 0) Decisions the owner must take first (not mine to assume)
1. **One database or two?** Recommended: V5 modules use the same PostgreSQL server, **new tables only** (prefix `<module>_`), created by new migration files. Alternative: a separate database with an API between them (more isolation, more moving parts, second backup to manage).
2. **Identity:** recommended single sign-on = V4's sessions and employees; a module never keeps its own users or passwords.
3. **Release unit:** modules ship inside the V4 installer/update package (one signed package) rather than as separate services. A separate service would need its own Windows service, port, firewall rule, backup coverage and update path (not provided today).
4. **Data ownership of citizens:** modules read citizens through V4's API/permissions (`c360.*`, `citizens.*`); they do not copy national ids into their own tables.

## 1) Server: the module contract
A module is one file exporting `registerXRoutes(app, ctx)` (see `server/c360/routes.ts`, `server/dms/routes.ts` for real examples), called once from `createPomsApp` in `server/app.ts`. `ctx` is the only thing a module receives: `requireAuth`, `requirePerm`, `asyncHandler`, `getClientIp`, `getUserAgent`, `verifyToken`, `isAllowedOrigin`.
- Every route: `requireAuth` + `requirePerm('<module>.<action>')`. A route without a permission is a defect unless public by design (and then it must say so in the review).
- Validate every body with zod; return `{ error: '<Arabic message>' }` with 4xx; never return SQL errors.
- Items the user may not see: answer **404**; exclude them from lists, counts, search hits, exports and statistics.
- Write an **audit entry** for every state change (actor, action, target, before/after).
- Deletes go to the trash pattern (`trash_items` snapshot) unless the data is derived.
- Long work (OCR, imports) runs in a worker or queue, with limits (file size, parallelism) like `server/xlsxSafe.ts` / `server/spreadsheets.ts`; never parse untrusted files in the request thread or in the browser.
- No outbound network call without an entry in INTEGRATIONS.md; no CDN; no telemetry.
- Never bind a new listener to `0.0.0.0` (LAN mode owns listeners: `server/network/lan.ts`).

## 2) Permissions
Add keys to `ALL_ENTERPRISE_PERMISSIONS` in `server/rbac.ts` (`<module>.view|create|edit|delete|export|manage`), decide default grants per role in `ROLE_DEFAULT_PERMS` (default: nobody but `super_admin` until an administrator grants it), then regenerate PERMISSIONS.md. Test that an employee **without** the key gets 403/404 on every route and sees nothing in search.

## 3) Database
New numbered file in `drizzle/` (next number after the last in MIGRATIONS.md); never edit an applied file; never alter V4 tables from a module (add a side table keyed by the V4 id instead). New tables holding personal data must be covered by the backup (see `docs/BACKUP-RESTORE.md` "new tables and backup policy": a table is backed up unless explicitly excluded, and secret-looking columns must be declared). Migrations must be idempotent enough to survive the updater's rollback path (a failed migration rolls the whole update back; test with `windows/ci` migrate-failure scenario).

## 4) Client
Screen in `src/components/<module>/`, lazy-loaded in `src/App.tsx`, navigation entry gated by the same permission as the API. Use only `src/ui` components and `--ui-*` tokens (DESIGN-TOKENS.md): no new hex colours (checked by `tests/e2e/test-ui-tokens.mjs`), no new fonts, RTL checked by `tools/dev/check-ui-rtl.mjs`. Printing stays black-on-white. Mobile width must work (phones use the same client).

## 5) Search, notifications, chat
Searchable content: `registerProvider({ name, label, section, allowed, search })` in `server/search/engine.ts`; `allowed` must call `hasPermission` and `search` must filter by what the employee may see. Notifications and chat use the existing tables and APIs; staff tasks are always the `direct_task` category (employees cannot forge administrative categories).

## 6) Tests required before a module is accepted
1. A suite under `tests/e2e/` with its own throw-away PostgreSQL cluster (copy `run-functional.sh`), synthetic data only, registered in `tools/cloud/gate.sh` and `.github/workflows/ci.yml`.
2. Permission matrix test (allowed / denied / hidden).
3. A Chrome (`pw-*.mjs`) test of the main flow on desktop and phone width.
4. Backup → restore round trip including the module's tables.
5. `gate.sh static` and the full gate green; `node tools/dev/scan-secrets.mjs tree HEAD` clean.
6. If the module adds server dependencies that are loaded at run time on Windows: regenerate the runtime lock (`node tools/release/make-runtime-lock.mjs`) and check the Windows job.

## 7) Packaging and release
Module code goes into the normal build; the update package carries it; the installer is unchanged. Version bump follows V4's (`package.json`). Release notes list the module and its migration. A release candidate is built only after the Windows job (clean install, update from the previous release, rollback, restore) is green.

## 8) What must never happen
Editing the stable tag or `main` of POMS-V4-STABLE; sharing the signing key with another repository; reading V4's database from another process with its own credentials; copying citizen data into module tables or logs; weakening a V4 test to make a module pass.
