# External systems V4 talks to

| System | Direction | Why | Default | Notes |
|---|---|---|---|---|
| **Google Sheets API** (`sheets.googleapis.com`, `oauth2.googleapis.com`, scope `spreadsheets.readonly`) | outbound HTTPS | e-forms: read form responses from a Google Sheet the office owns | off until a service account is added in Settings | credentials stored encrypted (`ef_credentials`, vault key ring); read-only scope; restored backups never overwrite a rotated credential |
| **GitHub API** (`api.github.com`) | outbound HTTPS | System Center → Updates: list releases, download the signed package | only when the manager opens/starts an update | token optional (private repo); package is verified by SHA-256 **and** Ed25519 before use; no automatic install |
| **WhatsApp** (`wa.me`, `chat.whatsapp.com`) | **links only** | open a chat/group in the user's own WhatsApp | links stored in the office's group list | no WhatsApp API, no message content leaves V4 |
| **Tailscale** | local CLI/loopback | optional remote access for the manager | **OFF**; the installer never installs or starts it | origin classified by a dedicated loopback port; deny without identity |
| **Scanner bridge** (`tools/scan-bridge`) | local | scan documents into the archive | optional | runs on the PC with the scanner |
| **whisper.cpp** (`server/voice`) | local process | voice search (text only, audio never stored) | needs models outside the repo; skipped when absent | commands are search/navigate/filter only |
| **Tesseract OCR** | in-process | Arabic/English OCR of scans | bundled language data, offline | |
| **PostgreSQL 18** | local TCP | the database | `127.0.0.1:5433` on Windows | superuser password only in `config\poms.env` (ACL: SYSTEM + Administrators) |

V4 sends **no telemetry**, loads **no scripts/fonts/styles from a CDN** (CSP enforces it), and never calls V5. Anything V5 adds must appear in this table with the same columns before it is accepted.
