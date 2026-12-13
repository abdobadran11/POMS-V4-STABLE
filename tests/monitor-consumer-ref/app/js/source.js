// جلب snapshot.json: GET فقط، بلا اعتماد، بلا cache، بسقف حجم أثناء القراءة، بمهلة. للقراءة فقط بنيويًا.
import { MonitorError } from './codes.js';
import { MAX_BYTES } from './envelope.js';
import { checkSource } from './policy.js';

export async function fetchSnapshot(url, { fetchImpl = fetch, timeoutMs = 15000, build } = {}) {
  checkSource(url, build); // قفل الصناعي/الإنتاج قبل أي طلب
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    let res;
    try {
      res = await fetchImpl(url, { method: 'GET', cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal: ctl.signal });
    } catch (e) {
      throw new MonitorError(e && e.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK');
    }
    if (!res.ok) throw new MonitorError('HTTP', String(res.status));
    const declared = Number(res.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_BYTES) throw new MonitorError('TOO_LARGE');
    const reader = res.body.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      let r;
      try { r = await reader.read(); } catch { throw new MonitorError(ctl.signal.aborted ? 'TIMEOUT' : 'NETWORK'); }
      if (r.done) break;
      total += r.value.length;
      if (total > MAX_BYTES) { ctl.abort(); throw new MonitorError('TOO_LARGE'); }
      chunks.push(r.value);
    }
    const out = new Uint8Array(total);
    let o = 0;
    for (const c of chunks) { out.set(c, o); o += c.length; }
    return out;
  } finally {
    clearTimeout(timer);
  }
}

// تراجع أسّي مع حد أدنى بين المحاولات اليدوية؛ لا polling خلفي.
export function makeLimiter({ minIntervalMs = 30_000, maxBackoffMs = 30 * 60_000 } = {}) {
  let failures = 0, nextAt = 0;
  return {
    check(now) { return now >= nextAt ? 0 : nextAt - now; },
    ok(now) { failures = 0; nextAt = now + minIntervalMs; },
    fail(now) { failures++; nextAt = now + Math.min(maxBackoffMs, minIntervalMs * 2 ** failures); },
  };
}
