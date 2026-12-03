// CI only: a pass-through to the REAL api.github.com that adds the workflow's read-only token. Needed because the app's token field only accepts classic / fine-grained personal access
// tokens, while the token a GitHub Actions run holds is a 377-character installation token with dots. Nothing is simulated: the app talks to this loopback port with its normal
// HTTP client, every response (release list, asset redirect, SHA256 file) comes unchanged from GitHub, and only GET requests for this repository are forwarded.
// usage: GH_FORWARD_TOKEN=<token> GH_FORWARD_REPO=<owner/name> node gh-forward.mjs [port]
import http from 'node:http';
import { Readable } from 'node:stream';

const token = process.env.GH_FORWARD_TOKEN; const repo = process.env.GH_FORWARD_REPO; const port = Number(process.argv[2] || 8899);
if (!token || !repo) { console.error('GH_FORWARD_TOKEN and GH_FORWARD_REPO are required'); process.exit(2); }
const allowed = new RegExp(`^/repos/${repo.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}/releases(/|\\?|$)`);
let count = 0;
http.createServer(async (req, res) => {
  if (req.method !== 'GET' || !allowed.test(req.url ?? '')) { res.writeHead(403); res.end('forwarder: only GET /repos/' + repo + '/releases* is allowed'); return; }
  try {
    const up = await fetch('https://api.github.com' + req.url, { redirect: 'manual', headers: { Accept: String(req.headers.accept ?? 'application/vnd.github+json'), 'User-Agent': 'POMS-Update-Center', 'X-GitHub-Api-Version': '2022-11-28', Authorization: `Bearer ${token}` } });
    const h = {}; for (const k of ['content-type', 'content-length', 'location']) { const v = up.headers.get(k); if (v) h[k] = v; }
    count++; console.log(`#${count} GET ${req.url.split('?')[0]} -> ${up.status}`);
    res.writeHead(up.status, h); if (up.body) Readable.fromWeb(up.body).pipe(res); else res.end();
  } catch (e) { res.writeHead(502); res.end(String(e?.message ?? e)); }
}).listen(port, '127.0.0.1', () => console.log(`forwarding http://127.0.0.1:${port} -> https://api.github.com (${repo}, GET releases only)`));
