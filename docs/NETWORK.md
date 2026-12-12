# LAN mode, HTTPS and phones

**Default: isolated.** The server answers on this computer only (`127.0.0.1`). Nothing is opened to the network until an administrator switches LAN mode on.

## Turn it on / off
- **In the app:** Settings → *الشبكة المحلية (LAN) والاتصال من الهاتف* (needs `settings.manage`). Takes effect within seconds, no restart. Off closes the LAN ports at once and drops LAN connections.
- **From a terminal (dev preview):** `tools/dev/lan.sh on|off|http|status|qr [port]` (writes the dev database only; `on` = LAN + HTTPS, `http` = LAN without HTTPS).
- The mode is stored in `network_settings` (migration 0008). Addresses are never stored: they are discovered at runtime.

## What "on" does
| Rule | Detail |
|---|---|
| Only private addresses | Listeners are opened on this PC's **private IPv4** addresses (10.x, 172.16–31.x, 192.168.x) of real adapters (Wi-Fi/Ethernet). Never `0.0.0.0`, never a public address, virtual adapters (docker, VPN, WSL, VM) skipped. |
| IP changes | Re-checked every 5 s. A new address gets its own listener and QR, a gone one is closed, the HTTPS certificate is re-issued for the new set (hot-swapped, no restart). |
| Source filter | Connections from non-private addresses are dropped even if a router forwards the port. |
| Database | Never exposed: only the app ports are opened. The status screen probes the DB port on each LAN address and warns if it answers. |
| Internet | Nothing is opened to the internet and the app makes no outside requests. |
| HTTPS | Default on. Plain HTTP on the LAN serves GET/HEAD setup, CA, health and server identity endpoints. Other non-API GET/HEAD requests redirect to HTTPS when available; other API calls and unsafe methods receive HTTP 503, and HTTP WebSocket upgrades are rejected. Clients must use HTTPS before sending credentials or session tokens. Port = app port + 343 (dev 3100 → 3443; override `POMS_LAN_HTTPS_PORT`). |
| Certificate | A local CA (`POMS Local CA`, 10 years) **name-constrained to private IP ranges + localhost**, so a leaked CA key cannot impersonate any internet site (tested). Server certificate 397 days, renewed automatically ≥30 days before expiry or when addresses change. Needs `openssl` on the server (Linux/dev yes; **Windows package: not tested**). Files in `POMS_TLS_DIR` (dev: `~/POMS-Dev/tls`, else `<storage>/tls`), keys mode 600, never in Git. |
| Env override | If the server is started with `HOST=0.0.0.0` (as the Windows installer does for the office server) LAN mode is not used: the screen shows "open by server setting". |

## Connecting a phone (once per phone)
1. Phone on the same Wi-Fi. In POMS Settings → Network scan the **"first time"** QR (it opens `http://<ip>:<port>/lan-setup`) and download the certificate.
2. **Android:** Settings → Security → Encryption & credentials → Install a certificate → CA certificate. **iPhone:** open the file → Install, then Settings → General → About → Certificate Trust Settings → enable *POMS Local CA*.
3. Compare the SHA-256 fingerprint on the phone with the one on the settings screen.
4. Scan the **"open the app"** QR (HTTPS) in Chrome and sign in. The microphone now works (secure context). Chrome's protections are not disabled anywhere.

PCs: same page; Windows `certutil -addstore -f Root poms-local-ca.crt` (as admin) or double-click → Install → Trusted Root.

## Monitoring
The screen lists each address (Wi-Fi/Ethernet, reachable or not, QR), the CA fingerprint and expiry, and **signed-in devices** (name, address, device, last activity, *End session* via `/api/sessions/:id/revoke`). Changes are audited (`إعدادات الشبكة`, `شهادة HTTPS`).

## API
`GET /api/network/status` (any signed-in user) · `GET /api/network/devices`, `PUT /api/network/settings {lanEnabled?, httpsEnabled?}`, `POST /api/network/regenerate-cert` (`settings.manage`) · public: `GET /poms-ca.crt`, `GET /lan-setup`.

## Tests
`tests/e2e/run-network.sh` (API: isolation, toggle, redirect, CA, name constraints, IP-change re-issue, DB not exposed, shut-off; Chrome: settings screen, QR, HTTPS). Needs a real phone for: installing the CA on Android/iOS and recording from the phone's microphone.

## Connection health and failure messages
- **Header badge** (every screen): besides connected / not connected it now says **why** — `device` (this device has no network), `server` (the device is online but the office server does not answer: stopped, or off the network), `database` (the server answers but PostgreSQL does not). The text is on the badge, the advice (e.g. "do not repeat saving, tell the administrator") in its tooltip. The cause comes from one real `/api/health` check (`probeHealth` in `src/lib/connection.ts`); a reply that is not POMS's own JSON (proxy page, captive portal) counts as "server unreachable". It re-checks every 15 s (3 s while failing) and at once when the browser reports the network back.
- **Settings → Network** shows a strip with the server and database state (and the answer time), and an explicit **error card with a retry button** when the status cannot be loaded (it used to render nothing). The card distinguishes server unreachable / database not responding / only this screen failing.
- Tests: `tests/e2e/run-connectivity.sh` (Chrome part `pw-connectivity.mjs` simulates each failure in the browser; no service is stopped).

## Five employees at the same time
`tests/e2e/test-multiuser.mjs`: five employees sign in at once from five kinds of device (Windows, Android, iPhone, Linux); 60 parallel identity reads never cross sessions; a 200-request permission matrix holds under load; 24 simultaneous citizen registrations from three desks all succeed with unique numbers; the audit log names the right actor; the administrator ends one device and the other four continue.
**Bug found and fixed by this test:** registration numbers were `MAX(seq)+1`, so desks registering at the same instant computed the same number and all but one failed on the unique key (the employee saw only "حدث خطأ أثناء معالجة البيانات"). The three allocation sites (office registration, import, citizen portal) now take a transaction-scoped advisory lock first (`lockCitizenSequence` in `server/app.ts`).
Not covered: chat WebSocket with five clients, and real five-PC load over Wi-Fi.

## Remote manager (Tailscale) — security review (nothing was enabled for it)
Good, and covered by `test-system.mjs`: off by default; uses `tailscale serve` (tailnet only) and **never Funnel** (asserted); no port forwarding; the app only listens on loopback behind it; 2FA + device approval + the `remote.access` permission per employee; a remote session is bound to its origin (a LAN token is useless remotely and vice versa) and dies when remote access is switched off; failed codes are rate limited; the database and the admin screens are never opened directly.
**Fixed (was an open risk):** a request used to count as *remote* only when it arrived on loopback **with** the `Tailscale-User-Login` header. Tailscale does not set identity headers for **tagged devices**, so such a request looked *local* and skipped the second factor and device approval (reproduced: with the old rule a correct password alone signed in through the remote proxy).
- `tailscale serve` now forwards to a **dedicated loopback-only port** (`POMS_REMOTE_PORT`, default app port + 400, bound to 127.0.0.1 only — never the LAN). A request is *remote* because of that port (`originOf`, `server/system/security.ts`), not because of a header.
- **Deny by default:** on the remote port a request without a well-formed identity (tagged device, header missing, malformed or forged-looking) is refused for every route, for sign-in, for existing sessions and for the chat WebSocket (`remote_identity_missing`). Other proxy-looking headers (`X-Forwarded-*`) are not an identity.
- The header on the main port can only make things *stricter* (loopback + header = remote rules; a malformed header is refused), never looser.
- Enabling remote access refuses when the remote port could not be opened; the diagnostics flag a publication made by an older version that still points at the main port ("disable and re-enable remote access" — one click in Control Center re-publishes to the new port). **After updating a machine that already uses remote access, do that once.**
- Still advisable: do not tag/share devices into the office tailnet and restrict the tailnet policy (ACL) to the manager's named devices.
- Tests: `tests/e2e/test-remote-origin.mjs` (39 checks, run by `run-system.sh`, no Tailscale needed) and the whole `test-system.mjs` remote flow now goes through the dedicated port. Not verified: a real Tailscale/tagged device (needs a tailnet).
