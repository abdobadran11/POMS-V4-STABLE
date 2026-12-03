// POMS Update Center (server side): look for a newer signed package on GitHub Private Releases (authorised read-only token) or take one from a local file / USB,
// verify SHA256 + Ed25519 signature + compatibility, take the mandatory backup, then hand over to the stand-alone updater (tools/update/apply-update.ts), which stops the
// service, swaps the program files, migrates, health-checks and rolls back on failure. The token and the signing PRIVATE key never ship inside the program.
import { spawn, execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { createEncryptedBackup } from '../backupService.ts';
import { q } from '../dms/store.ts';
import { getSetting, setSetting, decSecret, encSecret } from './security.ts';
import trusted from './trusted-keys.json' with { type: 'json' };
import { effectiveKeys, verifyPackage, sha256, type Manifest } from './package.ts';
import { APP_VERSION, cmpVersion } from './version.ts';

const run = promisify(execFile);
export interface UpdateSettings { repo: string; channel: 'stable' | 'prerelease'; autoCheck: boolean; windowStart: string; windowEnd: string }
export const updateSettings = () => getSetting<UpdateSettings>('update', { repo: 'abdobadran11/POMS-Enterprise', channel: 'prerelease', autoCheck: false, windowStart: '01:00', windowEnd: '05:00' });
const dataDir = () => process.env.OFFICE_STORAGE_DIR || path.join(process.cwd(), 'storage');
// updates live NEXT TO the office folder's parent data (survive program swaps): <data>/updates
export const updatesDir = () => process.env.POMS_UPDATES_DIR || path.join(dataDir(), 'updates');
const rootDir = () => process.env.POMS_ROOT || path.resolve(process.cwd(), '..');
const GH = process.env.POMS_GITHUB_API || 'https://api.github.com'; // override only for the test suites (a local fake GitHub)

// ----------------------------------------------------------------------------------------------- token (encrypted at rest, never returned)
export async function getToken(): Promise<string> { const s = await getSetting<{ enc?: string }>('update_token', {}); try { return s.enc ? decSecret(s.enc) : ''; } catch { return ''; } }
export async function setToken(t: string, by: string) { await setSetting('update_token', t ? { enc: encSecret(t), setAt: new Date().toISOString() } : {}, by); }
export const hasToken = async () => !!(await getToken());
const headers = async (accept = 'application/vnd.github+json') => { const t = await getToken(); return { Accept: accept, 'User-Agent': 'POMS-Update-Center', 'X-GitHub-Api-Version': '2022-11-28', ...(t ? { Authorization: `Bearer ${t}` } : {}) } as Record<string, string>; };

// ----------------------------------------------------------------------------------------------- check
export interface Available { available: boolean; current: string; version?: string; tag?: string; notes?: string; publishedAt?: string; sizeBytes?: number; assetId?: number; shaAssetId?: number; prerelease?: boolean; checkedAt: string; error?: string }
let lastCheck: Available | null = null; export const lastCheckResult = () => lastCheck;
const ghError = (status: number) => (status === 404 ? 'المستودع غير موجود أو لا يملك الرمز صلاحية القراءة (المستودع خاص: أضف رمز وصول للقراءة فقط).' : 'الرمز غير صالح أو منتهٍ.');
/** Releases that may be offered: not a draft, channel allowed, carrying the signed package asset, strictly newer than the installed version. Newest first. */
export function candidateReleases(rels: any[], cur: string, channel: string): { rel: any; v: string; asset: any }[] {
  const out: { rel: any; v: string; asset: any }[] = [];
  for (const rel of rels) { if (rel.draft) continue; if (rel.prerelease && channel !== 'prerelease') continue; const v = String(rel.tag_name ?? '').replace(/^v/, ''); const asset = (rel.assets ?? []).find((a: any) => a.name === `POMS-Update-${v}.zip`); if (!asset || !/^\d+\.\d+\.\d+/.test(v)) continue; if (cmpVersion(v, cur) > 0) out.push({ rel, v, asset }); }
  return out.sort((a, b) => cmpVersion(b.v, a.v));
}
export interface ReleaseInfo { tag: string; version: string; prerelease: boolean; publishedAt?: string; sizeBytes: number; hasSha: boolean; notes: string }
/** The approved releases an admin can choose from (read-only; nothing is downloaded). */
export async function listReleases(): Promise<{ current: string; releases: ReleaseInfo[]; error?: string }> {
  const cur = APP_VERSION(); const s = await updateSettings();
  try {
    const r = await fetch(`${GH}/repos/${s.repo}/releases?per_page=20`, { headers: await headers(), signal: AbortSignal.timeout(15000) });
    if (r.status === 404 || r.status === 401 || r.status === 403) return { current: cur, releases: [], error: ghError(r.status) };
    if (!r.ok) throw new Error(`GitHub ${r.status}`);
    const cands = candidateReleases((await r.json()) as any[], cur, s.channel).slice(0, 10);
    return { current: cur, releases: cands.map((c) => ({ tag: String(c.rel.tag_name), version: c.v, prerelease: !!c.rel.prerelease, publishedAt: c.rel.published_at, sizeBytes: Number(c.asset.size) || 0, hasSha: (c.rel.assets ?? []).some((a: any) => a.name === `POMS-Update-${c.v}.zip.sha256`), notes: String(c.rel.body ?? '').slice(0, 1500) })) };
  } catch (e: any) { return { current: cur, releases: [], error: `تعذر الاتصال بـ GitHub: ${String(e?.message ?? e).slice(0, 120)} (يمكن التحديث من ملف أو فلاشة بدون إنترنت).` }; }
}
/** Looks for the newest approved release, or for the one named by `tag` (which must be in the approved list: never older than the installed version). */
export async function checkForUpdate(tag?: string): Promise<Available> {
  const cur = APP_VERSION(); const s = await updateSettings(); const checkedAt = new Date().toISOString();
  try {
    const r = await fetch(`${GH}/repos/${s.repo}/releases?per_page=20`, { headers: await headers(), signal: AbortSignal.timeout(15000) });
    if (r.status === 404 || r.status === 401 || r.status === 403) { lastCheck = { available: false, current: cur, checkedAt, error: ghError(r.status) }; return lastCheck; }
    if (!r.ok) throw new Error(`GitHub ${r.status}`);
    const cands = candidateReleases((await r.json()) as any[], cur, s.channel); const best = (tag ? cands.find((c) => c.rel.tag_name === tag) : cands[0]) ?? null;
    if (!best) { lastCheck = { available: false, current: cur, checkedAt, ...(tag ? { error: 'الإصدار المطلوب غير موجود ضمن الإصدارات المعتمدة المتاحة.' } : {}) }; return lastCheck; }
    const sha = (best.rel.assets ?? []).find((a: any) => a.name === `POMS-Update-${best.v}.zip.sha256`);
    lastCheck = { available: true, current: cur, version: best.v, tag: best.rel.tag_name, notes: String(best.rel.body ?? '').slice(0, 6000), publishedAt: best.rel.published_at, sizeBytes: best.asset.size, assetId: best.asset.id, shaAssetId: sha?.id, prerelease: !!best.rel.prerelease, checkedAt };
  } catch (e: any) { lastCheck = { available: false, current: cur, checkedAt, error: `تعذر الاتصال بـ GitHub: ${String(e?.message ?? e).slice(0, 120)} (يمكن التحديث من ملف أو فلاشة بدون إنترنت).` }; }
  return lastCheck!;
}

// ----------------------------------------------------------------------------------------------- staged package
export interface Staged { file: string; version: string; sha256: string; source: string; verifiedAt: string; manifest: Pick<Manifest, 'version' | 'minFromVersion' | 'commit' | 'builtAt' | 'channel' | 'notesAr' | 'minClient'>; fileCount: number }
const stagedFile = () => path.join(updatesDir(), 'staged.json');
export const getStaged = (): Staged | null => { try { const j = JSON.parse(fs.readFileSync(stagedFile(), 'utf8')) as Staged; return fs.existsSync(j.file) ? j : null; } catch { return null; } };
export const clearStaged = () => { try { const s = getStaged(); if (s) fs.rmSync(s.file, { force: true }); fs.rmSync(stagedFile(), { force: true }); } catch { /* ignore */ } };

/** Verifies a package file (hash is compared with `expectSha` when known), then stages it. Returns the errors in Arabic when it is refused; a refused file is deleted. */
export async function stagePackage(file: string, source: string, expectSha?: string): Promise<{ ok: boolean; staged?: Staged; errors: string[] }> {
  const data = fs.readFileSync(file); const sum = sha256(data);
  if (expectSha && expectSha.toLowerCase() !== sum) { try { fs.rmSync(file, { force: true }); } catch { /* ignore */ } return { ok: false, errors: ['SHA256 للملف المحمّل لا يطابق القيمة المنشورة: الملف تالف أو معدّل.'] }; }
  const v = await verifyPackage(data, { currentVersion: APP_VERSION(), trusted: effectiveKeys((trusted as any).keys) });
  if (!v.ok || !v.manifest) { if (source !== 'file-keep') { try { if (file.startsWith(updatesDir())) fs.rmSync(file, { force: true }); } catch { /* ignore */ } } return { ok: false, errors: v.errors }; }
  fs.mkdirSync(updatesDir(), { recursive: true }); const dest = path.join(updatesDir(), `POMS-Update-${v.manifest.version}.zip`); if (path.resolve(file) !== path.resolve(dest)) fs.copyFileSync(file, dest);
  const m = v.manifest; const staged: Staged = { file: dest, version: m.version, sha256: sum, source, verifiedAt: new Date().toISOString(), manifest: { version: m.version, minFromVersion: m.minFromVersion, commit: m.commit, builtAt: m.builtAt, channel: m.channel, notesAr: m.notesAr, minClient: m.minClient }, fileCount: m.files.length };
  fs.writeFileSync(stagedFile(), JSON.stringify(staged, null, 1)); return { ok: true, staged, errors: [] };
}

export async function downloadUpdate(a: Available): Promise<{ ok: boolean; staged?: Staged; errors: string[] }> {
  if (!a.assetId || !a.version) return { ok: false, errors: ['لا يوجد تحديث لتنزيله.'] };
  const s = await updateSettings(); fs.mkdirSync(updatesDir(), { recursive: true }); const tmp = path.join(updatesDir(), `download-${crypto.randomBytes(4).toString('hex')}.part`);
  try {
    let expect = ''; if (a.shaAssetId) { const sr = await fetch(`${GH}/repos/${s.repo}/releases/assets/${a.shaAssetId}`, { headers: await headers('application/octet-stream'), redirect: 'follow', signal: AbortSignal.timeout(30000) }); if (sr.ok) expect = (await sr.text()).trim().split(/\s+/)[0] ?? ''; }
    if (!/^[a-f0-9]{64}$/i.test(expect)) return { ok: false, errors: ['لا يوجد ملف SHA256 منشور مع التحديث: لن يُنزَّل بدون قيمة للتحقق.'] };
    const r = await fetch(`${GH}/repos/${s.repo}/releases/assets/${a.assetId}`, { headers: await headers('application/octet-stream'), redirect: 'follow', signal: AbortSignal.timeout(30 * 60000) });
    if (!r.ok || !r.body) return { ok: false, errors: [`فشل التنزيل (${r.status}).`] };
    await pipeline(Readable.fromWeb(r.body as any), fs.createWriteStream(tmp));
    return await stagePackage(tmp, 'github', expect);
  } catch (e: any) { try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ } return { ok: false, errors: [`تعذر التنزيل: ${String(e?.message ?? e).slice(0, 140)}`] }; }
}

// ----------------------------------------------------------------------------------------------- apply
export interface ApplyOutcome { ok: boolean; error?: string; backupId?: string; launched?: string }
export async function applyStaged(actor: { uid: string; fullName: string }, source = 'يدوي'): Promise<ApplyOutcome> {
  const st = getStaged(); if (!st) return { ok: false, error: 'لا توجد حزمة جاهزة للتثبيت.' };
  // re-verify right before use (the file may have been replaced since staging)
  const again = await verifyPackage(fs.readFileSync(st.file), { currentVersion: APP_VERSION(), trusted: effectiveKeys((trusted as any).keys) });
  if (!again.ok) { clearStaged(); return { ok: false, error: `فشل التحقق النهائي: ${again.errors[0]}` }; }
  let backupId = ''; try { const b: any = await createEncryptedBackup({ backupType: 'manual', actorUid: actor.uid, actorName: actor.fullName, notes: `نسخة إلزامية قبل التحديث إلى ${st.version}` }); backupId = String(b?.id ?? b?.backup?.id ?? ''); } catch (e: any) { return { ok: false, error: `توقف التحديث: تعذر إنشاء النسخة الاحتياطية الإلزامية (${String(e?.message ?? e).slice(0, 120)}).` }; }
  const launched = await launchUpdater(st.file, backupId); if (!launched.ok) return { ok: false, error: launched.error, backupId };
  await q(`INSERT INTO sys_update_log (id, from_version, to_version, source, result, detail, backup_ref, actor) VALUES ($1,$2,$3,$4,'started',$5,$6,$7)`, [crypto.randomUUID(), APP_VERSION(), st.version, `${st.source}/${source}`, 'تم تسليم الحزمة لمنفّذ التحديث', backupId, actor.fullName]).catch(() => undefined);
  return { ok: true, backupId, launched: launched.how };
}

async function launchUpdater(zip: string, backupId: string): Promise<{ ok: boolean; how?: string; error?: string }> {
  if (process.platform === 'win32') {
    const root = rootDir(); const node = path.join(root, 'runtime', 'node', 'node.exe'); const script = path.join(root, 'scripts', 'apply-update.mjs');
    if (!fs.existsSync(script) || !fs.existsSync(node)) return { ok: false, error: 'منفّذ التحديث غير موجود في مجلد التثبيت (scripts\\apply-update.mjs). أعد تثبيت البرنامج ثم حاول مجدداً.' };
    // a scheduled task (run once, on demand; it deletes itself as the updater's first action) running as SYSTEM: it survives the stop of the POMS-App service (a child process of the service would be killed with it)
    const name = `POMS-Update-${Date.now()}`; const cmd = `"${node}" "${script}" --package "${zip}" --root "${root}" --backup "${backupId}" --task "${name}"`;
    try { await run('schtasks.exe', ['/Create', '/TN', name, '/SC', 'ONSTART', '/RU', 'SYSTEM', '/RL', 'HIGHEST', '/TR', cmd, '/F'], { windowsHide: true, timeout: 20000 }); await run('schtasks.exe', ['/Run', '/TN', name], { windowsHide: true, timeout: 20000 }); return { ok: true, how: 'schtasks' }; }
    catch (e: any) { return { ok: false, error: `تعذر تشغيل منفّذ التحديث: ${String(e?.message ?? e).slice(0, 140)}` }; }
  }
  const cmd = process.env.POMS_UPDATER_CMD; if (!cmd) return { ok: false, error: 'التحديث التلقائي مدعوم على Windows فقط (بيئة التطوير: اضبط POMS_UPDATER_CMD).' };
  const child = spawn('sh', ['-c', cmd], { detached: true, stdio: 'ignore', env: { ...process.env, POMS_UPDATE_PACKAGE: zip, POMS_UPDATE_BACKUP: backupId } }); child.unref(); return { ok: true, how: 'spawn' };
}

/** The updater writes <data>/updates/last-result.json when it finishes; the new (or restored) server records it in sys_update_log at start-up. */
export async function importUpdateResult() {
  const f = path.join(updatesDir(), 'last-result.json'); if (!fs.existsSync(f)) return;
  try {
    const j = JSON.parse(fs.readFileSync(f, 'utf8')) as { id: string; ok: boolean; from: string; to: string; result: string; detail: string; backup: string };
    await q(`INSERT INTO sys_update_log (id, from_version, to_version, source, result, detail, backup_ref, actor) VALUES ($1,$2,$3,'updater',$4,$5,$6,'منفّذ التحديث') ON CONFLICT (id) DO NOTHING`, [j.id || crypto.randomUUID(), j.from, j.to, j.result, String(j.detail ?? '').slice(0, 800), j.backup ?? '']);
    fs.mkdirSync(path.join(updatesDir(), 'results'), { recursive: true }); fs.renameSync(f, path.join(updatesDir(), 'results', `${j.id || Date.now()}.json`));
    if (j.ok) clearStaged();
  } catch { /* leave it for the next start */ }
}
export const updateLog = () => q(`SELECT id, at, from_version AS "from", to_version AS "to", source, result, detail, backup_ref AS backup, actor FROM sys_update_log ORDER BY at DESC LIMIT 50`);

// ----------------------------------------------------------------------------------------------- schedule
export interface Schedule { version: string; runAt: string; by: string }
export const getSchedule = () => getSetting<Partial<Schedule>>('update_schedule', {});
export const setSchedule = (s: Schedule | null, by: string) => setSetting('update_schedule', s ?? {}, by);
export function startUpdateScheduler(log: (m: string) => void) {
  const t = setInterval(async () => {
    try { const s = await getSchedule(); if (!s.runAt || !s.version) return; if (Date.now() < new Date(s.runAt).getTime()) return; await setSchedule(null, 'scheduler'); const st = getStaged(); if (!st || st.version !== s.version) { log(`[POMS update] scheduled ${s.version} but staged package differs`); return; } const r = await applyStaged({ uid: 'system', fullName: s.by ?? 'جدولة' }, 'مجدول'); log(`[POMS update] scheduled apply: ${r.ok ? 'started' : r.error}`); } catch (e: any) { log(`[POMS update] scheduler: ${e?.message ?? e}`); }
  }, 60000); t.unref();
}
export const inWindow = (start: string, end: string, at = new Date()) => { const m = at.getHours() * 60 + at.getMinutes(); const p = (s: string) => { const [h, mm] = s.split(':').map(Number); return h * 60 + (mm || 0); }; const a = p(start), b = p(end); return a <= b ? m >= a && m < b : m >= a || m < b; };
