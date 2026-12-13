// منطق الجلب ← التحقق ← التطبيق على التخزين، بلا DOM، ليُختبر مباشرة. الحجز (HOLD) لا يدخله إلا ظرف موثوق منتهٍ يغيب عنه
// معرّف الجهاز ويتجاوز الأرضية F؛ انقطاع الشبكة أو فشل الجلب وحده لا يغيّر أي حالة (العقد §6.1 و§6.3-ب).
import { MonitorError } from './codes.js';
import { processEnvelope } from './envelope.js';

const NET = new Set(['NETWORK', 'TIMEOUT', 'HTTP']);
const td = new TextDecoder();

export async function acceptBytes({ store, trust, raw, now }) {
  const [last, hold, tMax] = await Promise.all([store.getLast(), store.getHold(), store.getTMax()]);
  return processEnvelope(raw, trust, { now, last: last ? { seq: last.seq, digest: last.digest } : null, hold, tMax });
}

/** @returns {{action:'ended'|'hold'|'pending'|'ok', r}} يرمي MonitorError للرفض */
export async function applyResult({ store, record, trust, r, raw, now }) {
  if (r.kind === 'ended') {
    await store.end({ rid: record.rid, dkid: record.dkid, ended_seq: r.meta.seq, ended_digest: r.digest, reason: 'not-recipient', at: now });
    return { action: 'ended', r };
  }
  if (r.kind === 'hold') {
    await store.enterHold({ seq: r.meta.seq, digest: r.digest, expires_at: r.meta.expiresAt, since: now });
    return { action: 'hold', r };
  }
  if (r.kind === 'pending') return { action: 'pending', r };
  const activate = record.state === 'ENROLLING';
  const ok = await store.commit({ seq: r.meta.seq, digest: r.digest, env: td.decode(raw), acceptedAt: now, lastSuccessAt: now },
    { activate, tmax: Math.max(r.meta.issuedAt, Math.min(now, r.meta.issuedAt + 24 * 3600_000 + 300_000)) });
  if (!ok) throw new MonitorError('REPLAY');
  if (activate) trust.device.state = 'ACTIVE';
  return { action: 'ok', r };
}

/** جلب واحد. فشل الشبكة ⇒ {action:'offline'} بلا أي تغيير في التخزين. */
export async function runRefresh({ store, record, trust, getBytes, now }) {
  let raw;
  try { raw = await getBytes(); } catch (e) { if (NET.has(e?.code)) return { action: 'offline', code: e.code }; throw e; }
  const r = await acceptBytes({ store, trust, raw, now });
  return applyResult({ store, record, trust, r, raw, now });
}
