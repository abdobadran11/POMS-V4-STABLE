# V5 readiness — what a future module needs to know about V4

Status: **documentation only.** No V5 code is integrated, no V5 repository was read or changed, and V4's design was not touched. Parallel V5 development (ChatGPT/Codex) continues in its own repositories; this folder is the contract it can integrate against, when the owner decides to.

| Document | Kind | Content |
|---|---|---|
| [ARCHITECTURE.md](ARCHITECTURE.md) | written | processes, layers, request lifecycle, storage, background work, network, Windows runtime |
| [API-CONTRACTS.md](API-CONTRACTS.md) | **generated** | every HTTP route with authentication, permissions, request schema, source line |
| [DATABASE.md](DATABASE.md) | **generated** | every table and column after the SQL migrations |
| [PERMISSIONS.md](PERMISSIONS.md) | **generated** | permission catalogue, roles, defaults, which route enforces which key |
| [DESIGN-TOKENS.md](DESIGN-TOKENS.md) | **generated** | colour/motion tokens (light + dark), fonts, shared component kit |
| [MIGRATIONS.md](MIGRATIONS.md) | **generated** | migration inventory and rules |
| [INTEGRATIONS.md](INTEGRATIONS.md) | written | every external system V4 talks to (and what it never talks to) |
| [V5-INTEGRATION-GUIDE.md](V5-INTEGRATION-GUIDE.md) | written | how to add a module without breaking V4, the review checklist, open decisions for the owner |

Generated files are rebuilt with `npx tsx tools/dev/gen-v5-docs.mts` and **checked by the static gate** (`--check` fails when code and documents diverge), so they stay true.
Narrative design rules: `docs/ui/04-DESIGN-SYSTEM.md`. Security model: `docs/SECURITY-HARDENING-V4.md`. Backup model: `docs/BACKUP-RESTORE.md`. Network model: `docs/NETWORK.md`.
