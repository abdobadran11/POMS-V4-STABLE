// مشغّل المتجهات المشترك بين Node (node --test) والمتصفح (selftest.html): نفس الشيفرة ونفس الملفات.
import { processEnvelope, freshness } from './envelope.js';
import { publicTrust, parseBundle, checkBundleAgainst, provePossession } from './device.js';
import { getSuite, sha256, utf8 } from './hpke-suite.js';
import * as b64u from './b64u.js';

export async function loadManifest(loadBytes) { return JSON.parse(new TextDecoder().decode(await loadBytes('fixtures/vectors.json'))); }

/** يبني كائن الثقة لمتغيّر مسمّى. مفتاح الجهاز الاختباري (TEST-ONLY) يُستورد غير قابل للاستخراج. */
export async function buildTrust(manifest, name, opts = {}) {
  const t = manifest.trusts[name], dev = manifest.devices[t.device];
  const trust = await publicTrust({ office: manifest.office, epoch: t.epoch, ksv: t.ksv, min_seq: t.min_seq, sign_keys: t.sign_keys, revoked_kids: t.revoked, state: t.state, rid: dev.rid, dkid: dev.dkid }, opts);
  const s = getSuite();
  trust.device.key = { privateKey: await s.DeserializePrivateKey(b64u.decode(dev.sk_b64u), false), publicKey: await s.DeserializePublicKey(b64u.decode(dev.dpk)) };
  return trust;
}

/** loadBytes(relPath) => Promise<Uint8Array>; يعيد نتيجة لكل متجه: { name, expect, got, pass, state? } */
export async function runVectors(loadBytes, opts = {}) {
  const manifest = await loadManifest(loadBytes);
  const trusts = {};
  for (const k of Object.keys(manifest.trusts)) trusts[k] = await buildTrust(manifest, k, opts);
  const results = [];
  for (const v of manifest.vectors) {
    const raw = await loadBytes('fixtures/' + v.file);
    const now = Date.parse(v.now);
    let got, state, detail;
    try {
      const r = await processEnvelope(raw, trusts[v.trust], { now, last: v.last ?? null, tMax: v.t_max });
      got = r.kind;
      if (r.kind === 'ok') state = freshness(r.meta, now).state;
    } catch (e) {
      got = e && e.code ? e.code : 'EXCEPTION:' + (e && e.message);
      detail = e && e.detail;
    }
    const pass = got === v.expect && (!v.state || v.state === state) && (!v.detail || v.detail === detail);
    results.push({ name: v.name, title: v.title, expect: v.expect, got, state, detail, pass });
  }
  return results;
}

/** حالات التسجيل: تحليل الحزمة → مطابقة الطلب → فك التحدي وإثبات الحيازة (يقارن pop والرمز المتوقعين من المولّد المستقل). */
export async function runEnrollment(loadBytes) {
  const manifest = await loadManifest(loadBytes);
  const results = [];
  for (const c of manifest.enrollment) {
    const dev = manifest.devices[c.dev];
    const priv = await getSuite().DeserializePrivateKey(b64u.decode(dev.sk_b64u), false);
    const pending = { dkid: b64u.decode(dev.dkid), digest: await sha256(utf8(c.request_text)) };
    let got = 'ok', detail;
    try {
      const b = parseBundle(c.bundle_text);
      checkBundleAgainst(b, pending, { now: Date.parse(c.now), storedGen: c.stored_gen ?? 0, storedOffice: c.stored_office ?? null });
      const p = await provePossession(b, priv);
      if (p.pop !== c.pop || p.code !== c.code) got = 'POP_MISMATCH';
    } catch (e) { got = e && e.code ? e.code : 'EXCEPTION:' + (e && e.message); detail = e && e.detail; }
    results.push({ name: c.name, expect: c.expect, got, detail, pass: got === c.expect });
  }
  return results;
}
