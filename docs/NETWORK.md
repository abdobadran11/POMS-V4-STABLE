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
| HTTPS | Default on. Plain HTTP on the LAN only serves `/lan-setup`, `/poms-ca.crt` and `/api/health`; everything else redirects to HTTPS (so passwords are never sent in clear text). Port = app port + 343 (dev 3100 → 3443; override `POMS_LAN_HTTPS_PORT`). |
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
