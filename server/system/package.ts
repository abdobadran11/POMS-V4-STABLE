// Update package format + verification. Pure Node (no app imports) so the same code runs inside the server AND inside the stand-alone updater (tools/update/apply-update.ts).
// A package is a ZIP: manifest.json, manifest.sig (Ed25519 over the exact manifest.json bytes) and payload files under app/ scripts/ docs/.
// Trust: only keys listed in trusted-keys.json (public keys shipped with the program) are accepted. SHA256 detects damage, the signature proves origin: they are checked separately.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { cmpVersion } from './version.ts';

export interface PackageFile { path: string; sha256: string; size: number }
export interface Manifest { format: 1; name: 'POMS Enterprise'; version: string; minFromVersion: string; commit: string; builtAt: string; channel: string; keyId: string; notesAr: string; minClient: string; migrationsLatest: string; files: PackageFile[] }
export interface TrustedKey { id: string; publicKeyPem: string }
export const ALLOWED_ROOTS = ['app/', 'scripts/', 'docs/'];
export const sha256 = (b: Buffer | string) => crypto.createHash('sha256').update(b).digest('hex');
const safeRel = (p: string) => !!p && !p.includes('\\') && !p.startsWith('/') && !/(^|\/)\.\.(\/|$)/.test(p) && !/^[a-zA-Z]:/.test(p) && !p.includes('\0') && ALLOWED_ROOTS.some((r) => p.startsWith(r));

export interface VerifyResult { ok: boolean; manifest?: Manifest; zip?: JSZip; errors: string[]; signatureOk: boolean; hashesOk: boolean }
export async function verifyPackage(data: Buffer, o: { currentVersion: string; trusted: TrustedKey[]; allowDowngrade?: boolean }): Promise<VerifyResult> {
  const errors: string[] = []; let signatureOk = false; let hashesOk = false;
  let zip: JSZip; try { zip = await JSZip.loadAsync(data); } catch { return { ok: false, errors: ['الملف ليس حزمة تحديث صالحة (ZIP تالف).'], signatureOk, hashesOk }; }
  const mfEntry = zip.file('manifest.json'); const sigEntry = zip.file('manifest.sig');
  if (!mfEntry || !sigEntry) return { ok: false, errors: ['الحزمة بلا manifest.json أو manifest.sig: غير موقّعة.'], signatureOk, hashesOk };
  let mfBytes: Buffer; let sig: Buffer; try { mfBytes = await mfEntry.async('nodebuffer'); sig = Buffer.from((await sigEntry.async('string')).trim(), 'base64'); } catch { return { ok: false, errors: ['الحزمة تالفة (تعذر قراءة manifest).'], signatureOk, hashesOk }; }
  let manifest: Manifest; try { manifest = JSON.parse(mfBytes.toString('utf8')); } catch { return { ok: false, errors: ['manifest.json تالف.'], signatureOk, hashesOk }; }
  // signature first: nothing inside an unsigned manifest is trusted
  const key = o.trusted.find((k) => k.id === manifest.keyId);
  if (!key) errors.push('مفتاح التوقيع غير موثوق: الحزمة ليست من المطوّر المعتمد.');
  else { try { signatureOk = crypto.verify(null, mfBytes, crypto.createPublicKey(key.publicKeyPem), sig); } catch { signatureOk = false; } if (!signatureOk) errors.push('توقيع الحزمة غير صحيح: تم تعديلها أو لم توقّع بالمفتاح المعتمد.'); }
  if (!signatureOk) return { ok: false, manifest, errors, signatureOk, hashesOk };
  if (manifest.format !== 1 || manifest.name !== 'POMS Enterprise' || !Array.isArray(manifest.files)) errors.push('صيغة الحزمة غير مدعومة.');
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(String(manifest.version))) errors.push('رقم الإصدار في الحزمة غير صالح.');
  else {
    if (!o.allowDowngrade && cmpVersion(manifest.version, o.currentVersion) <= 0) errors.push(`الإصدار ${manifest.version} ليس أحدث من الإصدار الحالي ${o.currentVersion}.`);
    if (manifest.minFromVersion && cmpVersion(o.currentVersion, manifest.minFromVersion) < 0) errors.push(`هذه الحزمة تتطلب إصداراً حالياً ${manifest.minFromVersion} أو أحدث (الحالي ${o.currentVersion}). ثبّت الإصدارات الوسيطة أولاً.`);
  }
  // every payload file must be listed, safe, of the right size and hash; nothing unlisted may ride along
  const listed = new Set<string>(); let bad = 0;
  for (const f of manifest.files ?? []) {
    if (!safeRel(f.path)) { errors.push(`مسار غير آمن في الحزمة: ${String(f.path).slice(0, 80)}`); bad++; continue; }
    listed.add(f.path); const e = zip.file(f.path); if (!e) { errors.push(`ملف ناقص: ${f.path}`); bad++; continue; }
    let b: Buffer; try { b = await e.async('nodebuffer'); } catch { errors.push(`ملف تالف أو معدّل: ${f.path}`); bad++; continue; }
    if (b.length !== f.size || sha256(b) !== f.sha256) { errors.push(`ملف تالف أو معدّل: ${f.path}`); bad++; }
    if (bad >= 8) break;
  }
  if (!bad) { for (const name of Object.keys(zip.files)) if (!zip.files[name].dir && name !== 'manifest.json' && name !== 'manifest.sig' && !listed.has(name)) { errors.push(`ملف غير مدرج في الـmanifest: ${name.slice(0, 80)}`); break; } }
  hashesOk = bad === 0 && !errors.some((e) => e.startsWith('ملف غير مدرج'));
  return { ok: errors.length === 0, manifest, zip, errors, signatureOk, hashesOk };
}

/** Writes the payload under `destRoot` (roots app/, scripts/, docs/). Paths were validated by verifyPackage; the resolved path is re-checked here (defence in depth). */
export async function extractPayload(zip: JSZip, manifest: Manifest, destRoot: string, onlyRoot?: string): Promise<number> {
  let n = 0; const base = path.resolve(destRoot);
  for (const f of manifest.files) {
    if (onlyRoot && !f.path.startsWith(onlyRoot)) continue;
    const target = path.resolve(base, f.path); if (!target.startsWith(base + path.sep)) throw new Error(`مسار خارج المجلد: ${f.path}`);
    fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, await zip.file(f.path)!.async('nodebuffer')); n++;
  }
  return n;
}

export function loadTrustedKeys(file: string): TrustedKey[] { try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(j.keys) ? j.keys : []; } catch { return []; } }

/** Production builds trust ONLY the keys compiled into the program. Test/dev runs (NODE_ENV not "production") may add a throw-away key through POMS_TEST_TRUSTED_KEYS so the suites can sign their own packages. */
export function effectiveKeys(builtIn: TrustedKey[]): TrustedKey[] {
  const f = process.env.POMS_TEST_TRUSTED_KEYS;
  if (!f || process.env.NODE_ENV === 'production') return builtIn;
  return [...builtIn, ...loadTrustedKeys(f)];
}
