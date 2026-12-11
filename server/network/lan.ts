// LAN mode (opt-in; the default is isolated: the server answers on this computer only).
// When an administrator switches it on, extra listeners are opened on this machine's PRIVATE IPv4 addresses (Wi-Fi and Ethernet) and nothing else:
//  - never 0.0.0.0, never a public address, never the database (only the app ports are opened);
//  - addresses are discovered at runtime and re-checked every few seconds, so a changed IP re-binds and re-issues the certificate by itself;
//  - connections whose source is not a private/loopback address are dropped;
//  - with HTTPS on, the plain-HTTP LAN port only serves the setup page and the CA file, and redirects everything else to HTTPS.
// HTTPS uses a small local CA that is name-constrained to private IP ranges + localhost, so even a leaked CA key cannot impersonate internet sites.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { q } from '../dms/store.ts';

const DISCOVERY_QUERY = Buffer.from('POMS-DISCOVER/1');
const DISCOVERY_REPLY = Buffer.from('POMS-REPLY/1');
const HTTP_SETUP_PATHS = new Set(['/poms-ca.crt', '/lan-setup', '/api/health', '/api/system/identity']);
const v4Number = (ip: string) => ip.split('.').reduce((value, part) => (value << 8) | Number(part), 0);

const run = promisify(execFile);
const VIRTUAL = /^(lo|docker|br-|veth|virbr|vmnet|vboxnet|vEthernet|tun|tap|wg|zt|tailscale|utun|awdl|llw|bridge)/i;

export const isPrivateV4 = (a: string) => { const p = a.split('.').map(Number); return net.isIPv4(a) && (p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168)); };
/** True for loopback and private-network sources only (anything else is dropped on the LAN listeners). */
export const isPrivateRemote = (r?: string) => { if (!r) return false; const a = r.replace(/^::ffff:/, ''); return a === '::1' || a.startsWith('127.') || isPrivateV4(a) || a.startsWith('169.254.') || /^f[cd][0-9a-f]{2}:|^fe80:/i.test(a); };
export const ifaceKind = (n: string): 'wifi' | 'ethernet' | 'other' => /wi-?fi|wlan|^wl|wireless/i.test(n) ? 'wifi' : /^(eth|en[opsx0-9]|ethernet|local area)/i.test(n) ? 'ethernet' : 'other';
export interface LanAddress { interfaceName: string; kind: 'wifi' | 'ethernet' | 'other'; address: string }
/** Private IPv4 addresses of real network adapters (Wi-Fi/Ethernet). Virtual adapters and non-private addresses are never used. */
// Network enumeration can be denied by the host or fail during an adapter change.
// Return no candidates until the next reconciliation rather than exposing an unverified address.
export function networkInterfacesSafe(): ReturnType<typeof os.networkInterfaces> {
  try { return os.networkInterfaces(); }
  catch { return {}; }
}
export function lanAddresses(): LanAddress[] {
  const out: LanAddress[] = [];
  for (const [name, addrs] of Object.entries(networkInterfacesSafe())) {
    if (VIRTUAL.test(name)) continue;
    for (const a of addrs ?? []) if (a.family === 'IPv4' && !a.internal && isPrivateV4(a.address)) out.push({ interfaceName: name, kind: ifaceKind(name), address: a.address });
  }
  return out.sort((x, y) => (x.kind === 'other' ? 1 : 0) - (y.kind === 'other' ? 1 : 0) || x.address.localeCompare(y.address));
}

export interface NetSettings { lan_enabled: boolean; https_enabled: boolean }
interface Open { proto: 'http' | 'https'; ip: string; port: number; server: http.Server | https.Server; sockets: Set<net.Socket>; certMtime: number }

const CA_CONSTRAINTS = 'critical,permitted;IP:10.0.0.0/255.0.0.0,permitted;IP:172.16.0.0/255.240.0.0,permitted;IP:192.168.0.0/255.255.0.0,permitted;IP:127.0.0.0/255.0.0.0,permitted;DNS:localhost';
export const tlsDirPath = () => process.env.POMS_TLS_DIR || path.join(process.env.OFFICE_STORAGE_DIR || process.cwd(), 'tls');
export const httpsPortNum = () => Number(process.env.POMS_LAN_HTTPS_PORT) || (Number(process.env.PORT) || 3000) + 343;
export interface TlsPaths { dir: string; ca: string; caKey: string; cert: string; key: string; meta: string }
export const tlsPaths = (dir: string): TlsPaths => ({ dir, ca: path.join(dir, 'ca.crt'), caKey: path.join(dir, 'ca.key'), cert: path.join(dir, 'server.crt'), key: path.join(dir, 'server.key'), meta: path.join(dir, 'server.json') });

/** Creates (once) the name-constrained local CA and (re)issues the server certificate whenever the IP set changed or the certificate nears expiry. */
const certJobs = new Map<string, ReturnType<typeof issueCerts>>();
export function ensureCerts(dir: string, ips: string[], force = false) {
  const key = path.resolve(dir);
  const pending = certJobs.get(key);
  const job = (pending ? pending.then(() => issueCerts(dir, ips, force)) : issueCerts(dir, ips, force))
    .finally(() => { if (certJobs.get(key) === job) certJobs.delete(key); });
  certJobs.set(key, job);
  return job;
}
async function issueCerts(dir: string, ips: string[], force: boolean): Promise<{ ok: boolean; changed: boolean; error?: string }> {
  const t = tlsPaths(dir); const san = [...new Set(['localhost', '127.0.0.1', ...ips.filter(isPrivateV4)])].sort();
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    let meta: { san?: string[]; notAfter?: number } = {}; try { meta = JSON.parse(fs.readFileSync(t.meta, 'utf8')); } catch { /* first run */ }
    if (!force && fs.existsSync(t.caKey) && fs.existsSync(t.cert) && fs.existsSync(t.key) && fs.existsSync(t.ca) && JSON.stringify(meta.san) === JSON.stringify(san) && (meta.notAfter ?? 0) - Date.now() > 30 * 86400000) return { ok: true, changed: false };
    const ssl = (args: string[]) => run(process.env.POMS_OPENSSL || 'openssl', args, { cwd: dir, timeout: 30000 });
    const hasCaKey = fs.existsSync(t.caKey);
    const hasCa = fs.existsSync(t.ca);
    if (hasCaKey !== hasCa) throw new Error('office CA certificate/key pair is incomplete');
    if (!hasCa) {
      const pendingKey = path.join(dir, 'ca.pending.key');
      await ssl(['genrsa', '-out', pendingKey, '3072']);
      await ssl(['req', '-x509', '-new', '-key', pendingKey, '-sha256', '-days', '3650', '-subj', '/CN=POMS Local CA/O=POMS', '-addext', 'basicConstraints=critical,CA:TRUE,pathlen:0', '-addext', 'keyUsage=critical,keyCertSign,cRLSign', '-addext', `nameConstraints=${CA_CONSTRAINTS}`, '-out', t.ca]);
      fs.renameSync(pendingKey, t.caKey);
    }
    if (!fs.existsSync(t.key)) await ssl(['genrsa', '-out', t.key, '2048']);
    const csr = path.join(dir, 'server.csr'); const ext = path.join(dir, 'ext.cnf');
    await ssl(['req', '-new', '-key', t.key, '-subj', '/CN=POMS Server/O=POMS', '-out', csr]);
    fs.writeFileSync(ext, `subjectAltName=${san.map((s) => (/^[0-9.]+$/.test(s) ? `IP:${s}` : `DNS:${s}`)).join(',')}\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n`);
    await ssl(['x509', '-req', '-in', csr, '-CA', t.ca, '-CAkey', t.caKey, '-CAcreateserial', '-out', t.cert, '-days', '397', '-sha256', '-extfile', ext]);
    fs.rmSync(csr, { force: true }); fs.rmSync(ext, { force: true });
    for (const f of [t.caKey, t.key]) fs.chmodSync(f, 0o600);
    fs.writeFileSync(t.meta, JSON.stringify({ san, notAfter: new crypto.X509Certificate(fs.readFileSync(t.cert)).validToDate.getTime() }));
    return { ok: true, changed: true };
  } catch (e: any) { return { ok: false, changed: false, error: e?.code === 'ENOENT' ? 'openssl-missing' : String(e?.message ?? e).slice(0, 200) }; }
}
export function caInfo(dir: string) {
  try { const x = new crypto.X509Certificate(fs.readFileSync(tlsPaths(dir).ca)); return { present: true, sha256: x.fingerprint256, notAfter: x.validTo, subject: x.subject.replace(/\n/g, ', ') }; } catch { return { present: false as const }; }
}
export function certInfo(dir: string) {
  try { const x = new crypto.X509Certificate(fs.readFileSync(tlsPaths(dir).cert)); return { present: true, notAfter: x.validTo, san: x.subjectAltName ?? '', trusted: x.verify(new crypto.X509Certificate(fs.readFileSync(tlsPaths(dir).ca)).publicKey) }; } catch { return { present: false as const }; }
}
const probe = (host: string, port: number, ms = 800) => new Promise<boolean>((res) => { const s = net.connect({ host, port, timeout: ms }); s.once('connect', () => { s.destroy(); res(true); }); s.once('timeout', () => { s.destroy(); res(false); }); s.once('error', () => res(false)); });

export interface LanOptions { app: http.RequestListener; attach: (s: http.Server) => void; port: number; bindHost: string; httpsPort: number; tlsDir: string; dbPort: number; intervalMs?: number }
export function createLanController(o: LanOptions) {
  const open = new Map<string, Open>(); const errors = new Map<string, string>(); let settings: NetSettings = { lan_enabled: false, https_enabled: true };
  let discovery: dgram.Socket | undefined;
  let busy = false; let timer: NodeJS.Timeout | null = null; let httpsReady = false; let tlsError = ''; let lastSig = '';
  const loopback = ['127.0.0.1', 'localhost', '::1'].includes(o.bindHost); const t = tlsPaths(o.tlsDir);
  const creds = () => ({ cert: fs.readFileSync(t.cert), key: fs.readFileSync(t.key), minVersion: 'TLSv1.2' as const });
  const mtime = () => { try { return fs.statSync(t.cert).mtimeMs; } catch { return 0; } };

  async function loadSettings() { try { const r = (await q<NetSettings>('SELECT lan_enabled, https_enabled FROM network_settings WHERE id = 1'))[0]; if (r) settings = r; } catch { settings = { lan_enabled: false, https_enabled: true }; } }
  function wrap(proto: 'http' | 'https', ip: string): http.RequestListener {
    if (proto === 'https') return o.app;
    return (req, res) => { // plain HTTP on the LAN: setup page + CA + health only; everything else goes to HTTPS (when it is ready)
      const p = (req.url ?? '/').split('?')[0];
      if (!settings.https_enabled || ((req.method === 'GET' || req.method === 'HEAD') && HTTP_SETUP_PATHS.has(p))) return o.app(req, res);
      if (!open.has(`https:${ip}`) || (req.method !== 'GET' && req.method !== 'HEAD') || p.startsWith('/api/')) {
        res.writeHead(503, { 'Cache-Control': 'no-store' }); res.end(); return;
      }
      res.writeHead(302, { Location: `https://${ip}:${o.httpsPort}${req.url ?? '/'}`, 'Cache-Control': 'no-store' }); res.end();
    };
  }
  async function openOne(proto: 'http' | 'https', ip: string, port: number) {
    const key = `${proto}:${ip}`;
    try {
      const server = proto === 'https' ? https.createServer(creds(), wrap(proto, ip)) : http.createServer(wrap(proto, ip)); const sockets = new Set<net.Socket>();
      server.on('connection', (s) => { if (!isPrivateRemote(s.remoteAddress)) { s.destroy(); return; } sockets.add(s); s.once('close', () => sockets.delete(s)); });
      server.on('clientError', (_e, s) => { try { s.destroy(); } catch { /* gone */ } }); o.attach(server as http.Server);
      if (proto === 'http') {
        const handlers = server.listeners('upgrade');
        server.removeAllListeners('upgrade');
        server.on('upgrade', (req, socket, head) => {
          if (settings.https_enabled || !handlers.length) { socket.destroy(); return; }
          for (const handler of handlers) handler.call(server, req, socket, head);
        });
      }
      await new Promise<void>((res, rej) => { server.once('error', rej); server.listen(port, ip, () => { server.off('error', rej); server.on('error', () => undefined); res(); }); });
      open.set(key, { proto, ip, port, server, sockets, certMtime: mtime() }); errors.delete(key);
    } catch (e: any) { errors.set(key, String(e?.code ?? e?.message ?? e)); }
  }
  function closeOne(key: string) { const l = open.get(key); if (!l) return; open.delete(key); for (const s of l.sockets) s.destroy(); l.server.close(); }

  function stopDiscovery() {
    const socket = discovery;
    discovery = undefined;
    socket?.close();
  }

  function syncDiscovery() {
    if (![...open.values()].some((listener) => listener.proto === 'https')) { stopDiscovery(); return; }
    if (discovery) return;
    const socket = dgram.createSocket('udp4');
    discovery = socket;
    socket.on('error', (error) => {
      if (discovery === socket) {
        errors.set('discovery', error.message);
        stopDiscovery();
      }
    });
    socket.on('message', (message, remote) => {
      if (discovery !== socket || !message.equals(DISCOVERY_QUERY) || !isPrivateV4(remote.address)) return;
      const source = v4Number(remote.address);
      const sameSubnet = Object.values(networkInterfacesSafe()).flat().some((adapter) => {
        if (!adapter || !open.has(`https:${adapter.address}`)) return false;
        const mask = v4Number(adapter.netmask);
        return mask !== 0 && (source & mask) === (v4Number(adapter.address) & mask);
      });
      if (sameSubnet) socket.send(DISCOVERY_REPLY, remote.port, remote.address, () => {});
    });
    socket.bind(o.port, () => { if (discovery === socket) errors.delete('discovery'); });
  }

  async function reconcile(force = false) {
    if (busy) return; busy = true;
    try {
      await loadSettings(); const want = new Map<string, { proto: 'http' | 'https'; ip: string; port: number }>(); httpsReady = false;
      if (loopback && settings.lan_enabled) {
        const addrs = lanAddresses();
        if (settings.https_enabled && addrs.length) { const r = await ensureCerts(o.tlsDir, addrs.map((a) => a.address), force); httpsReady = r.ok; tlsError = r.error ?? ''; } else tlsError = '';
        for (const a of addrs) { want.set(`http:${a.address}`, { proto: 'http', ip: a.address, port: o.port }); if (httpsReady) want.set(`https:${a.address}`, { proto: 'https', ip: a.address, port: o.httpsPort }); }
      }
      for (const k of [...open.keys()]) if (!want.has(k)) closeOne(k);
      for (const [k, w] of want) {
        const cur = open.get(k);
        if (!cur) await openOne(w.proto, w.ip, w.port);
        else if (cur.proto === 'https' && cur.certMtime !== mtime()) { try { (cur.server as https.Server).setSecureContext(creds()); cur.certMtime = mtime(); } catch { /* keep the old one */ } }
      }
      syncDiscovery();
      const sig = [...open.keys()].sort().join(',') + `|${settings.lan_enabled}|${settings.https_enabled}`; if (sig !== lastSig) { lastSig = sig; console.log(`[POMS LAN] ${settings.lan_enabled ? 'on' : 'off'} · ${[...open.keys()].sort().join(' ') || 'no LAN listeners'}`); }
    } finally { busy = false; }
  }
  const self = {
    start() { void reconcile(); timer = setInterval(() => void reconcile(), o.intervalMs ?? 5000); timer.unref(); },
    stop() { if (timer) clearInterval(timer); stopDiscovery(); for (const k of [...open.keys()]) closeOne(k); },
    reconcile,
    /** URLs that are really listening right now (HTTPS preferred); used by the legacy network-info endpoint. */
    activeUrls() { return lanAddresses().filter((a) => open.has(`https:${a.address}`) || (!settings.https_enabled && open.has(`http:${a.address}`))).map((a) => { const s = open.has(`https:${a.address}`); const u = s ? `https://${a.address}:${o.httpsPort}` : `http://${a.address}:${o.port}`; return { interfaceName: a.interfaceName, address: a.address, appUrl: u, portalUrl: `${u}/register` }; }); },
    async status() {
      await loadSettings(); const addrs = lanAddresses(); const dir = o.tlsDir;
      const interfaces = await Promise.all(addrs.map(async (a) => {
        const httpActive = open.has(`http:${a.address}`); const httpsActive = open.has(`https:${a.address}`); const httpUrl = `http://${a.address}:${o.port}`; const httpsUrl = `https://${a.address}:${o.httpsPort}`;
        const [reachHttp, reachDb] = await Promise.all([httpActive ? probe(a.address, o.port) : Promise.resolve(false), probe(a.address, o.dbPort)]);
        return { ...a, httpActive, httpsActive, httpUrl, httpsUrl, openUrl: httpsActive ? httpsUrl : httpActive && !settings.https_enabled ? httpUrl : null, caUrl: `${httpUrl}/poms-ca.crt`, setupUrl: `${httpUrl}/lan-setup`, reachable: reachHttp, dbExposed: reachDb };
      }));
      return { mode: !loopback ? 'open' : settings.lan_enabled ? 'lan' : 'isolated', lanEnabled: settings.lan_enabled, httpsEnabled: settings.https_enabled, httpsReady, tlsError, bindHost: o.bindHost, port: o.port, httpsPort: o.httpsPort, hostname: os.hostname(), localUrl: `http://localhost:${o.port}`,
        interfaces, errors: Object.fromEntries(errors), ca: caInfo(dir), cert: certInfo(dir), dbExposed: interfaces.some((i) => i.dbExposed), openHost: !loopback };
    },
  };
  current = self; return self;
}
export type LanController = ReturnType<typeof createLanController>;
let current: LanController | null = null;
export const getLanController = () => current;
