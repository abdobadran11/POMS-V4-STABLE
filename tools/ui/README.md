# tools/ui — Premium UI preview tooling (synthetic data only)

Everything here runs against a **separate synthetic database** (`poms_ui_preview`) inside the dev PostgreSQL cluster (port 55433). It never touches `poms_dev`, the live system (`:3000`) or PostgreSQL `:5432`. Output (screenshots, credentials) lives in `~/POMS-Dev/ui-preview/`, outside Git.

| Script | What it does |
|---|---|
| `preview-run.sh [port] [development\|production]` | Starts this worktree on the synthetic DB (default 3110, dev server with HMR). `production` serves the built `dist/` for load-speed measurements. Raises the login rate limit (`POMS_LOGIN_RATE_MAX`) for these preview servers only. |
| `seed-synthetic.mjs <url> [citizens] [requests]` | Creates test accounts (credentials generated at run time → `~/POMS-Dev/ui-preview/credentials.txt`, mode 600), the official ministries list, made-up citizens/requests and a few synthetic PDFs. Refuses non-local URLs and port 3000. |
| `capture.mjs <url> <dir> [label]` | Chrome (Playwright) screenshots of every screen (`CAPTURE_EXTRA=1` adds the phase-1 states): 23 views × desktop/mobile × light/dark = 92–96 PNG + `index.html` + `report.json` (console errors, external requests, 4xx, horizontal scroll). |
| `pairs.mjs <before> <after> <out.html> [regex]` | Side-by-side before/after page from two capture folders. |
| `compare.mjs <before> <after> [out.json]` | Pixel comparison of two capture folders; writes diff images. |
| `measure.mjs <url> <out.json> [label] [runs] [cpu]` | Cold-load timings (FCP/LCP/DCL/long-task time/JS bytes/heap) with a 4× CPU throttle and no cache, median of N runs. `MEASURE_NET=wifi` (10 Mbit/s, 40 ms) or `slow` adds network emulation. |
| `make-scale-db.sh <label> <N>` | Builds `poms_ui_<label>` (N citizens/requests/archive rows, 300 ministries, 30 employees) in the dev cluster; run a server on it with `POMS_PREVIEW_DB=poms_ui_50k tools/ui/preview-run.sh <port> [production]`. |
| `measure-scale.mjs <url> <out.json> [label] [cpu] [runs] [timeout] [records]` | Phase 3.5: login, dashboard, open/sort/search citizens + requests, typing INP, heap, bytes over the wire (works on old and new builds). |
| `load-test.mjs <url> <out.json> <old\|new> [users] [rounds] [records]` | Phase 3.5: N virtual users signing in and opening/searching at once. |

Typical run:

```bash
tools/ui/preview-run.sh 3110 &                      # dev preview  → http://localhost:3110  (design system: /#ui-kit)
node tools/ui/seed-synthetic.mjs http://127.0.0.1:3110
node tools/ui/capture.mjs http://127.0.0.1:3110 ~/POMS-Dev/ui-preview/after "after"
npx vite build && tools/ui/preview-run.sh 3111 production &
node tools/ui/measure.mjs http://127.0.0.1:3111 ~/POMS-Dev/ui-preview/perf-after.json "after" 7 4
```

Checks added with phase 0: `node tools/dev/check-ui-rtl.mjs` (no physical left/right utilities in `src/ui`), `node tests/e2e/test-ui-tokens.mjs` (WCAG contrast of every token pair, both themes), `tests/e2e/pw-ui.mjs` (Chrome: tokens, Modal/Drawer/Confirm/Tabs/Field behaviour, retrofit of existing modals). The first two run in `tools/dev/test.sh quick`; `pw-ui` runs inside `tests/e2e/run-c360.sh` (part of the full gate).
