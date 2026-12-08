// Control Center data + diagnostics. All values are measured on the machine at request time (no placeholders); anything that cannot be measured on this platform says so.
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { q } from '../dms/store.ts';
import { getLanController, lanAddresses, caInfo, certInfo, tlsDirPath } from '../network/lan.ts';
import { remoteProxy, remoteSettings } from './security.ts';
import { describeLow, watchedVolumes, type Volume } from './disk.ts';
import { mirrorRoot } from '../backupFiles.ts';
import { versionInfo } from './version.ts';

const run = promisify(execFile);
const IS_WIN = process.platform === 'win32';
const bootedAt = Date.now();
export const APP_DIR = () => process.env.POMS_APP_DIR || process.cwd();
const dataDir = () => process.env.OFFICE_STORAGE_DIR || path.join(process.cwd(), 'storage');

// ----------------------------------------------------------------------------------------------- recent errors (ring buffer, secrets stripped)
const errs: { at: string; level: 'error' | 'warn'; message: string }[] = [];
export const redact = (s: string) => String(s)
  .replace(/(password|passwd|pwd|secret|token|authorization|api[_-]?key|cookie)\s*[=:]\s*\S+/gi, '$1=[محجوب]')
  .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/g, 'Bearer [محجوب]')
  .replace(/\b[A-Fa-f0-9]{32,}\b/g, '[محجوب]').replace(/\b[A-Za-z0-9+/_-]{40,}={0,2}/g, '[محجوب]')
  .replace(/\b\d{14}\b/g, '[رقم-محجوب]');
let capturing = false;
export function installErrorCapture() {
  if (capturing) return; capturing = true;
  for (const level of ['error', 'warn'] as const) { const orig = console[level].bind(console); console[level] = (...a: unknown[]) => { try { errs.push({ at: new Date().toISOString(), level, message: redact(a.map((x) => (x instanceof Error ? x.message : typeof x === 'string' ? x : JSON.stringify(x))).join(' ').slice(0, 400)) }); if (errs.length > 120) errs.shift(); } catch { /* never throw from logging */ } orig(...a); }; }
}
export const recentErrors = () => errs.slice(-40).reverse();

// ----------------------------------------------------------------------------------------------- cpu / disk / sizes
let cpuPct = 0; let prev = os.cpus().map((c) => ({ ...c.times }));
const cpuTimer = setInterval(() => { const cur = os.cpus().map((c) => ({ ...c.times })); let idle = 0, total = 0; cur.forEach((c, i) => { const p = prev[i]; if (!p) return; const d = (Object.keys(c) as (keyof typeof c)[]).reduce((a, k) => a + (c[k] - p[k]), 0); total += d; idle += c.idle - p.idle; }); prev = cur; if (total > 0) cpuPct = Math.round(100 * (1 - idle / total)); }, 4000); cpuTimer.unref();

async function diskFree(p: string): Promise<{ free: number; total: number } | null> { try { const s: any = await (fs.promises as any).statfs(p); return { free: Number(s.bavail) * Number(s.bsize), total: Number(s.blocks) * Number(s.bsize) }; } catch { return null; } }
let sizeCache: { at: number; bytes: number } | null = null;
async function dirSize(dir: string, budgetMs = 1500): Promise<number> {
  if (sizeCache && Date.now() - sizeCache.at < 60000) return sizeCache.bytes;
  const t0 = Date.now(); let total = 0; const stack = [dir];
  while (stack.length && Date.now() - t0 < budgetMs) { const d = stack.pop()!; let ents: fs.Dirent[] = []; try { ents = await fs.promises.readdir(d, { withFileTypes: true }); } catch { continue; } for (const e of ents) { const f = path.join(d, e.name); if (e.isDirectory()) stack.push(f); else if (e.isFile()) { try { total += (await fs.promises.stat(f)).size; } catch { /* skip */ } } } }
  sizeCache = { at: Date.now(), bytes: total }; return total;
}
const probe = (host: string, port: number, ms = 600) => new Promise<boolean>((res) => { const s = net.connect({ host, port, timeout: ms }); s.once('connect', () => { s.destroy(); res(true); }); s.once('timeout', () => { s.destroy(); res(false); }); s.once('error', () => res(false)); });

// ----------------------------------------------------------------------------------------------- windows services
export async function windowsServices(): Promise<{ supported: boolean; services: { name: string; label: string; state: string }[] }> {
  if (!IS_WIN) return { supported: false, services: [] };
  const names: [string, string][] = [['POMS-App', 'خادم POMS'], ['POMS-PostgreSQL', 'قاعدة البيانات']];
  const out = await Promise.all(names.map(async ([n, label]) => { try { const { stdout } = await run('sc.exe', ['query', n], { timeout: 5000, windowsHide: true }); const m = /STATE\s*:\s*\d+\s+(\w+)/.exec(stdout); return { name: n, label, state: m ? m[1] : 'UNKNOWN' }; } catch { return { name: n, label, state: 'NOT_INSTALLED' }; } }));
  return { supported: true, services: out };
}

// ----------------------------------------------------------------------------------------------- tailscale
export const tailscaleExe = () => { const c = IS_WIN ? ['C:\\Program Files\\Tailscale\\tailscale.exe', 'C:\\Program Files (x86)\\Tailscale\\tailscale.exe'] : ['/usr/bin/tailscale', '/usr/local/bin/tailscale']; return process.env.POMS_TAILSCALE_EXE || c.find((f) => fs.existsSync(f)) || 'tailscale'; };
export async function tailscaleStatus(): Promise<{ installed: boolean; state: string; dnsName: string; ips: string[]; httpsCertsEnabled: boolean; serving: boolean; serveTargetOk: boolean | null; error?: string }> {
  try {
    const { stdout } = await run(tailscaleExe(), ['status', '--json'], { timeout: 6000, windowsHide: true, maxBuffer: 4_000_000 }); const j = JSON.parse(stdout);
    let serving = false; let serveTargetOk: boolean | null = null;
    try {
      const sv = await run(tailscaleExe(), ['serve', 'status', '--json'], { timeout: 6000, windowsHide: true }); serving = /"Web"|"TCP"/.test(sv.stdout) && sv.stdout.trim() !== '{}';
      // every proxy target must be the dedicated remote-manager port; an older publication still pointing at the main port would bypass the remote rules for devices without an identity header
      const targets = [...sv.stdout.matchAll(/"Proxy"\s*:\s*"([^"]+)"/g)].map((m) => m[1]); if (serving && targets.length) serveTargetOk = targets.every((t) => t === `http://127.0.0.1:${remoteProxy().port}`);
    } catch { /* old CLI */ }
    return { installed: true, state: String(j.BackendState ?? 'Unknown'), dnsName: String(j.Self?.DNSName ?? '').replace(/\.$/, ''), ips: j.Self?.TailscaleIPs ?? [], httpsCertsEnabled: (j.CertDomains ?? []).length > 0, serving, serveTargetOk };
  } catch (e: any) { return { installed: e?.code !== 'ENOENT', state: e?.code === 'ENOENT' ? 'NotInstalled' : 'Error', dnsName: '', ips: [], httpsCertsEnabled: false, serving: false, serveTargetOk: null, error: e?.code === 'ENOENT' ? 'tailscale-missing' : redact(String(e?.message ?? e)).slice(0, 160) }; }
}

// ----------------------------------------------------------------------------------------------- control center
export async function controlCenter(port: number) {
  const v = versionInfo(); const t0 = Date.now(); let db: any = { ok: false };
  try { const r = (await q<{ v: string; size: string; conns: string }>(`SELECT version() AS v, pg_database_size(current_database())::text AS size, (SELECT count(*) FROM pg_stat_activity WHERE datname = current_database())::text AS conns`))[0]; db = { ok: true, latencyMs: Date.now() - t0, version: r.v.split(' ').slice(0, 2).join(' '), sizeBytes: Number(r.size), connections: Number(r.conns) }; } catch (e: any) { db = { ok: false, error: redact(String(e?.message ?? e)).slice(0, 160) }; }
  const [disk, archiveBytes, svc, ts, rs, volumes] = await Promise.all([diskFree(dataDir()), dirSize(dataDir()), windowsServices(), tailscaleStatus(), remoteSettings(), watchedVolumes(dataDir(), mirrorRoot())]);
  const lan = getLanController(); const net_ = lan ? await lan.status().catch(() => null) : null;
  const jobs = await q<{ status: string; n: string }>(`SELECT status, count(*)::text AS n FROM dms_jobs GROUP BY status`).catch(() => []);
  const idx = await q<{ index_status: string; n: string }>(`SELECT index_status, count(*)::text AS n FROM dms_documents GROUP BY index_status`).catch(() => []);
  const act = await q<{ users: string; devices: string; remote: string }>(`SELECT count(DISTINCT s.employee_id)::text AS users, count(*)::text AS devices, count(*) FILTER (WHERE s.via = 'remote')::text AS remote FROM sessions s WHERE NOT s.is_revoked AND s.expires_at > now() AND s.last_active_at > now() - interval '10 minutes'`).catch(() => [{ users: '0', devices: '0', remote: '0' }]);
  const bk = await q<{ created_at: string; status: string; size_bytes: number; file_name: string }>(`SELECT created_at, status, size_bytes, file_name FROM backup_records ORDER BY created_at DESC LIMIT 1`).catch(() => []);
  const upd = await q<{ at: string; from_version: string; to_version: string; result: string }>(`SELECT at, from_version, to_version, result FROM sys_update_log ORDER BY at DESC LIMIT 1`).catch(() => []);
  const pend = await q<{ n: string }>(`SELECT count(*)::text AS n FROM sys_devices WHERE NOT approved AND revoked_at IS NULL`).catch(() => [{ n: '0' }]);
  const mem = process.memoryUsage();
  return {
    generatedAt: new Date().toISOString(),
    server: { ok: true, version: v.version, commit: v.commit, builtAt: v.builtAt, channel: v.channel, uptimeSec: Math.round(process.uptime()), startedAt: new Date(bootedAt).toISOString(), node: process.version, platform: `${os.platform()} ${os.release()}`, hostname: os.hostname(), port, pid: process.pid },
    database: db,
    network: net_ ? { mode: net_.mode, lanEnabled: net_.lanEnabled, httpsReady: net_.httpsReady, addresses: lanAddresses().map((a) => a.address), dbExposed: net_.dbExposed, tlsError: net_.tlsError } : { mode: 'unknown', lanEnabled: false, httpsReady: false, addresses: lanAddresses().map((a) => a.address), dbExposed: false, tlsError: '' },
    remote: { enabled: rs.enabled, tailscale: ts },
    services: svc,
    resources: { cpuPercent: cpuPct, load: os.loadavg(), memTotal: os.totalmem(), memFree: os.freemem(), processRss: mem.rss, heapUsed: mem.heapUsed, disk, dataDir: dataDir() },
    storage: { archiveBytes, databaseBytes: db.sizeBytes ?? null, lowSpace: volumes.some((v) => v.low), volumes },
    activity: { activeUsers: Number(act[0]?.users ?? 0), connectedDevices: Number(act[0]?.devices ?? 0), remoteSessions: Number(act[0]?.remote ?? 0), pendingDevices: Number(pend[0]?.n ?? 0) },
    backup: bk[0] ? { lastAt: bk[0].created_at, status: bk[0].status, sizeBytes: Number(bk[0].size_bytes), fileName: bk[0].file_name } : null,
    update: { current: v.version, last: upd[0] ?? null },
    indexing: { jobs: Object.fromEntries(jobs.map((j) => [j.status, Number(j.n)])), documents: Object.fromEntries(idx.map((j) => [j.index_status, Number(j.n)])) },
    errors: recentErrors(),
  };
}

// ----------------------------------------------------------------------------------------------- diagnostics
export type DiagStatus = 'ok' | 'warn' | 'fail' | 'na';
export interface DiagItem { id: string; title: string; status: DiagStatus; detail: string; help?: string }
const item = (id: string, title: string, status: DiagStatus, detail: string, help?: string): DiagItem => ({ id, title, status, detail, help });

async function chromeVersion(): Promise<string | null> {
  try {
    if (IS_WIN) { for (const k of ['HKLM\\SOFTWARE\\Google\\Chrome\\BLBeacon', 'HKCU\\SOFTWARE\\Google\\Chrome\\BLBeacon', 'HKLM\\SOFTWARE\\WOW6432Node\\Google\\Chrome\\BLBeacon']) { try { const { stdout } = await run('reg.exe', ['query', k, '/v', 'version'], { timeout: 4000, windowsHide: true }); const m = /version\s+REG_SZ\s+([\d.]+)/i.exec(stdout); if (m) return m[1]; } catch { /* next */ } } return null; }
    for (const b of ['google-chrome', 'google-chrome-stable']) { try { const { stdout } = await run(b, ['--version'], { timeout: 4000 }); const m = /([\d.]{6,})/.exec(stdout); if (m) return m[1]; } catch { /* next */ } } return null;
  } catch { return null; }
}

export async function diagnostics(opts: { port: number; userAgent: string; clientVersion?: string }): Promise<{ generatedAt: string; version: string; items: DiagItem[]; summary: { ok: number; warn: number; fail: number; na: number } }> {
  const items: DiagItem[] = []; const v = versionInfo(); const dd = dataDir();
  // database
  try { const t = Date.now(); await q('SELECT 1'); items.push(item('db', 'اتصال قاعدة البيانات', 'ok', `يعمل (${Date.now() - t} م.ث)`)); } catch (e: any) { items.push(item('db', 'اتصال قاعدة البيانات', 'fail', redact(String(e?.message ?? e)).slice(0, 160), 'تأكد من تشغيل خدمة POMS-PostgreSQL ثم أعد تشغيل خدمة POMS-App.')); }
  // server self
  const selfOk = await probe('127.0.0.1', opts.port); items.push(item('server', 'اتصال السيرفر', selfOk ? 'ok' : 'fail', selfOk ? `المنفذ ${opts.port} يستجيب` : `المنفذ ${opts.port} لا يستجيب`, 'أعد تشغيل خدمة POMS-App من مركز التحكم أو من خدمات Windows.'));
  // client
  const ua = opts.userAgent || ''; const cm = /Chrome\/([\d.]+)/.exec(ua); const edge = /Edg\//.test(ua);
  items.push(item('client', 'اتصال العميل والمتصفح المستخدم الآن', cm && !edge ? (Number(cm[1].split('.')[0]) >= 110 ? 'ok' : 'warn') : 'warn', cm ? `${edge ? 'Microsoft Edge (غير معتمد رسمياً)' : 'Google Chrome ' + cm[1]}` : 'متصفح غير معروف', 'استخدم Google Chrome محدّثاً (المتصفح المعتمد).'));
  if (opts.clientVersion) { const c = opts.clientVersion; items.push(item('compat', 'توافق إصدار العميل والسيرفر', c === v.version || c.split('-')[0].split('.').slice(0, 2).join('.') === v.version.split('-')[0].split('.').slice(0, 2).join('.') ? 'ok' : 'warn', `العميل ${c} · السيرفر ${v.version}`, 'حدّث برنامج العميل إلى نفس إصدار السيرفر.')); }
  else items.push(item('compat', 'توافق إصدار العميل والسيرفر', 'ok', `السيرفر ${v.version} · أدنى عميل مدعوم ${v.minClient}`));
  // ports + exposure
  const lan = getLanController(); const st = lan ? await lan.status().catch(() => null) : null;
  items.push(item('ports', 'المنافذ وتعريض قاعدة البيانات', st?.dbExposed ? 'fail' : 'ok', st?.dbExposed ? 'قاعدة البيانات ظاهرة على الشبكة المحلية!' : 'قاعدة البيانات غير معروضة على الشبكة', 'اضبط listen_addresses = 127.0.0.1 وأعد تشغيل PostgreSQL.'));
  // https
  const ci = caInfo(tlsDirPath()); const ce = certInfo(tlsDirPath());
  if (!st?.lanEnabled) items.push(item('https', 'HTTPS والشهادات المحلية', 'na', 'وضع الشبكة المحلية متوقف (الجهاز معزول)'));
  else if (st.tlsError) items.push(item('https', 'HTTPS والشهادات المحلية', 'fail', st.tlsError === 'openssl-missing' ? 'أداة openssl غير موجودة' : st.tlsError, 'أعد تثبيت البرنامج أو أعد توليد الشهادة من الإعدادات ← الشبكة.'));
  else { const days = ce.present && (ce as any).notAfter ? Math.round((new Date((ce as any).notAfter).getTime() - Date.now()) / 86400000) : null; items.push(item('https', 'HTTPS والشهادات المحلية', ce.present ? (days !== null && days < 30 ? 'warn' : 'ok') : 'warn', ce.present ? `الشهادة صالحة${days !== null ? ` ${days} يوماً` : ''} · بصمة المرجع ${ci.present ? String((ci as any).sha256 ?? '').slice(0, 17) + '…' : '—'}` : 'لا توجد شهادة بعد', 'جدد الشهادة من الإعدادات ← الشبكة.')); }
  // vpn
  const rs = await remoteSettings(); const ts = await tailscaleStatus();
  items.push(rs.enabled ? item('vpn', 'اتصال VPN (Tailscale)', ts.installed && ts.state === 'Running' && ts.serving && ts.serveTargetOk !== false ? 'ok' : 'fail', ts.installed ? `الحالة ${ts.state}${ts.serving ? '' : ' · نشر HTTPS غير مفعّل'}${ts.serveTargetOk === false ? ' · النشر قديم ويشير إلى المنفذ الرئيسي: عطّل الوصول عن بُعد ثم فعّله من جديد' : ''}` : 'Tailscale غير مثبت', 'افتح مركز النظام ← الوصول عن بُعد واتبع معالج الإعداد.') : item('vpn', 'اتصال VPN (Tailscale)', 'na', 'الوصول عن بُعد معطّل (الإعداد الافتراضي)'));
  // windows services
  const sv = await windowsServices(); items.push(sv.supported ? item('services', 'خدمات Windows', sv.services.every((s) => s.state === 'RUNNING') ? 'ok' : 'fail', sv.services.map((s) => `${s.label}: ${s.state}`).join(' · '), 'شغّل الخدمات من services.msc أو أعد التثبيت (البيانات تبقى).') : item('services', 'خدمات Windows', 'na', 'يعمل خارج Windows (بيئة تطوير)'));
  // chrome
  const cv = await chromeVersion(); items.push(item('chrome', 'إصدار Google Chrome على هذا الجهاز', cv ? (Number(cv.split('.')[0]) >= 110 ? 'ok' : 'warn') : 'warn', cv ? `Google Chrome ${cv}` : 'لم يُعثر على Google Chrome على جهاز السيرفر', 'ثبّت Google Chrome (المتصفح المعتمد).'));
  // disk
  for (const v of (await watchedVolumes(dd, mirrorRoot())).filter((x) => x.id === 'backups')) items.push(item('backup_disk', 'مساحة قرص النسخ الاحتياطية', v.critical ? 'fail' : v.low ? 'warn' : 'ok', `المتبقي ${(v.free / 1e9).toFixed(1)} جيجابايت من ${(v.total / 1e9).toFixed(0)}`, 'افرغ مساحة أو انقل النسخ الاحتياطية إلى قرص أكبر. لا يحذف POMS أي نسخة تلقائيًا.'));
  const df = await diskFree(dd); items.push(df ? item('disk', 'مساحة التخزين', df.free < 2e9 ? 'fail' : df.free < Math.max(5e9, df.total * 0.05) ? 'warn' : 'ok', `المتبقي ${(df.free / 1e9).toFixed(1)} جيجابايت من ${(df.total / 1e9).toFixed(0)}`, 'افرغ مساحة أو انقل الأرشيف إلى قرص أكبر.') : item('disk', 'مساحة التخزين', 'na', 'تعذر قياس المساحة'));
  // permissions
  try { fs.mkdirSync(dd, { recursive: true }); const f = path.join(dd, `.diag-${crypto.randomBytes(4).toString('hex')}`); fs.writeFileSync(f, 'x'); fs.unlinkSync(f); items.push(item('perms', 'صلاحيات الملفات والمجلدات', 'ok', 'مجلد البيانات قابل للكتابة')); } catch (e: any) { items.push(item('perms', 'صلاحيات الملفات والمجلدات', 'fail', `لا يمكن الكتابة في مجلد البيانات (${e?.code ?? 'خطأ'})`, 'امنح حساب الخدمة صلاحية التحكم الكامل على مجلد البيانات.')); }
  // integrity
  try {
    const mf = path.join(APP_DIR(), 'integrity.json');
    if (!fs.existsSync(mf)) items.push(item('integrity', 'سلامة ملفات البرنامج', 'na', 'لا يوجد ملف سلامة (نسخة تطوير)'));
    else { const j = JSON.parse(fs.readFileSync(mf, 'utf8')) as { files: { path: string; sha256: string }[] }; const bad: string[] = []; for (const f of j.files) { const p = path.join(APP_DIR(), f.path); try { if (crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') !== f.sha256) bad.push(f.path); } catch { bad.push(f.path); } if (bad.length >= 5) break; } items.push(bad.length ? item('integrity', 'سلامة ملفات البرنامج', 'fail', `ملفات تالفة أو ناقصة: ${bad.join('، ')}`, 'أعد تثبيت البرنامج فوق النسخة الحالية (البيانات لا تُمس).') : item('integrity', 'سلامة ملفات البرنامج', 'ok', `${j.files.length} ملفاً مطابقاً`)); }
  } catch (e: any) { items.push(item('integrity', 'سلامة ملفات البرنامج', 'warn', redact(String(e?.message ?? e)).slice(0, 120))); }
  // optional services
  try { const vs = await q<{ voice_enabled: boolean }>('SELECT voice_enabled FROM search_settings LIMIT 1').catch(() => []); const sttMod = await import('../voice/stt.ts'); const bin = sttMod.whisperBin(); items.push(item('optional', 'الخدمات الاختيارية (البحث الصوتي / OCR)', 'ok', `البحث الصوتي: ${vs[0]?.voice_enabled ? (bin ? 'جاهز' : 'مفعّل لكن المحرك غير موجود') : 'متوقف'} · OCR: ${fs.existsSync(path.join(APP_DIR(), 'node_modules', '@tesseract.js-data')) || IS_WIN === false ? 'مدعوم' : 'يحتاج مكونات التشغيل'}`)); } catch { items.push(item('optional', 'الخدمات الاختيارية (البحث الصوتي / OCR)', 'warn', 'تعذر فحصها')); }
  const summary = { ok: 0, warn: 0, fail: 0, na: 0 }; for (const i of items) summary[i.status]++;
  return { generatedAt: new Date().toISOString(), version: v.version, items, summary };
}

/** Support/diagnostic report: statuses and counters only. No passwords, tokens, keys, citizen data or document contents; every string is passed through redact(). */
export async function supportReport(opts: { port: number; userAgent: string }) {
  const d = await diagnostics({ port: opts.port, userAgent: opts.userAgent }); const c = await controlCenter(opts.port); const v = versionInfo();
  const counts = await q<{ citizens: string; requests: string; docs: string; employees: string }>(`SELECT (SELECT count(*) FROM citizens)::text AS citizens, (SELECT count(*) FROM requests)::text AS requests, (SELECT count(*) FROM dms_documents)::text AS docs, (SELECT count(*) FROM employees)::text AS employees`).catch(() => [{ citizens: '?', requests: '?', docs: '?', employees: '?' }]);
  const report = {
    kind: 'POMS diagnostics report', generatedAt: new Date().toISOString(), note: 'يحتوي على حالات وأعداد فقط — بلا كلمات مرور أو مفاتيح أو بيانات مواطنين أو محتوى مستندات.',
    version: { ...v }, platform: c.server.platform, node: c.server.node, uptimeSec: c.server.uptimeSec,
    checks: d.items.map((i) => ({ id: i.id, title: i.title, status: i.status, detail: redact(i.detail) })), summary: d.summary,
    resources: { cpuPercent: c.resources.cpuPercent, memTotal: c.resources.memTotal, memFree: c.resources.memFree, disk: c.resources.disk }, storage: { archiveBytes: c.storage.archiveBytes, databaseBytes: c.storage.databaseBytes },
    network: { mode: c.network.mode, httpsReady: c.network.httpsReady, interfaces: c.network.addresses.length, dbExposed: c.network.dbExposed }, remote: { enabled: c.remote.enabled, tailscale: c.remote.tailscale.state },
    services: c.services.services, counts: Object.fromEntries(Object.entries(counts[0]).map(([k, x]) => [k, Number(x)])), lastBackup: c.backup ? { at: c.backup.lastAt, status: c.backup.status } : null, lastUpdate: c.update.last,
    recentErrors: c.errors.slice(0, 20).map((e) => ({ at: e.at, level: e.level, message: redact(e.message) })),
  };
  return report;
}
