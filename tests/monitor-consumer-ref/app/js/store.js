// تخزين محلي V2 (IndexedDB): سجل الجهاز (مفتاح ملفوف) + checkpoint/آخر ظرف مشفّر كما ورد + مقبرة (tombstone) للانتهاء.
// كل كتابة حرجة في معاملة واحدة. الحالة ENDED نهائية: لا commit بعدها، ولا قراءة للقطة، ويُعاد إكمال المسح عند كل إقلاع.
import { MonitorError } from './codes.js';

const same = (cur, rec) => !cur || rec.seq > cur.seq || (rec.seq === cur.seq && rec.digest === cur.digest);

export function memoryStore() {
  let device = null, last = null, tomb = null, floor = 0, tmax = 0, hold = null, genFloor = null;
  return {
    kind: 'memory',
    async getDevice() { return device ? structuredClone(device) : null; },
    async putDevice(r) { device = structuredClone(r); last = null; tomb = null; floor = 0; tmax = 0; hold = null; genFloor = null; },
    async getHold() { return hold ? structuredClone(hold) : null; },
    async getGenFloor() { return genFloor ? structuredClone(genFloor) : null; },
    async getLast() { return last ? structuredClone(last) : null; },
    async getTombstone() { return tomb ? structuredClone(tomb) : null; },
    async getTMax() { return tmax; },
    async commit(rec, { activate = false, tmax: t = 0 } = {}) {
      if (!device || device.state === 'ENDED' || rec.seq <= floor || !same(last, rec)) return false;
      if (hold && rec.seq <= Math.max(last?.seq ?? 0, hold.seq)) return false;
      last = structuredClone(rec); hold = null; // الخروج من الحجز فقط بظرف seq > F (§6.3-ب)
      if (activate && device.state === 'ENROLLING') { device.state = 'ACTIVE'; device.pop_code = null; delete device.enroll_deadline; delete device.enroll_since; delete device.clock_seen; }
      tmax = Math.max(tmax, t);
      return true;
    },
    // حجز: يُحذف الظرف واللقطة المخزَّنان فقط؛ المفتاح وlast_seq/last_digest/tmax لا تُمسّ، و`hold.seq` يتصاعد فقط
    async enterHold(h) {
      if (!device || device.state !== 'ACTIVE') return false;
      hold = hold ? { ...hold, seq: Math.max(hold.seq, h.seq), digest: h.seq > hold.seq ? h.digest : hold.digest, expires_at: h.seq > hold.seq ? h.expires_at : hold.expires_at } : { ...h };
      if (last) last = { seq: last.seq, digest: last.digest, env: null, acceptedAt: last.acceptedAt, lastSuccessAt: last.lastSuccessAt };
      return true;
    },
    // مهلة ENROLLING: تُمسح أسرار الطلب والمفتاح ويبقى gen الأعلى فقط (أرضية بلا أسرار) — معاملة واحدة
    async expireEnrollment() {
      if (!device || device.state !== 'ENROLLING') return false;
      genFloor = { office: device.office, gen: device.gen };
      device = null; last = null; tomb = null; floor = 0; tmax = 0; hold = null;
      return true;
    },
    async touchEnrollClock(t) { if (device && device.state === 'ENROLLING') device.clock_seen = Math.max(device.clock_seen ?? 0, t); },
    async touchTime(t) { tmax = Math.max(tmax, t); },
    async resetTMax(t) { tmax = t; },
    async touch(ms) { if (last) last.lastSuccessAt = ms; },
    // الخطوة A: مقبرة + ENDED + رفع الأرضية (ذري). الخطوة B: مسح المفتاح واللقطة (قابلة للتكرار).
    async end(t) {
      if (!device) return false;
      tomb = structuredClone(t); device.state = 'ENDED'; floor = Math.max(floor, t.ended_seq); hold = null;
      return this.finishEnd();
    },
    async finishEnd() { if (device && device.state === 'ENDED') { device.key = null; device.kdf = null; device.pop_code = null; last = null; } return true; },
    async wipe() { device = null; last = null; tomb = null; floor = 0; tmax = 0; hold = null; genFloor = null; },
  };
}

const DB = 'poms-monitor-v2';
function open() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => { for (const n of ['device', 'state', 'meta']) r.result.createObjectStore(n); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(new MonitorError('STORAGE'));
  });
}
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(new MonitorError('STORAGE')); });
const done = (tx) => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = tx.onabort = () => rej(new MonitorError('STORAGE')); });
const rw = (d, stores) => { try { return d.transaction(stores, 'readwrite', { durability: 'strict' }); } catch { return d.transaction(stores, 'readwrite'); } };

export function idbStore() {
  let dbp = null;
  const db = () => (dbp ??= open());
  const get = async (store, key) => { const d = await db(); return (await req(d.transaction(store).objectStore(store).get(key))) ?? null; };
  return {
    kind: 'indexeddb',
    getDevice: () => get('device', 'main'),
    getLast: () => get('state', 'last'),
    getTombstone: () => get('meta', 'tomb'),
    getHold: () => get('meta', 'hold'),
    getGenFloor: () => get('meta', 'genfloor'),
    async getTMax() { return (await get('meta', 'tmax')) ?? 0; },
    async putDevice(r) {
      const d = await db(); const tx = rw(d, ['device', 'state', 'meta']);
      tx.objectStore('device').put(r, 'main'); tx.objectStore('state').clear(); tx.objectStore('meta').clear();
      await done(tx);
    },
    async commit(rec, { activate = false, tmax: t = 0 } = {}) {
      const d = await db(); const tx = rw(d, ['device', 'state', 'meta']);
      const dv = tx.objectStore('device'), st = tx.objectStore('state'), me = tx.objectStore('meta');
      const [dev, cur, floor, tm] = await Promise.all([req(dv.get('main')), req(st.get('last')), req(me.get('floor')), req(me.get('tmax'))]);
      const hold = await req(me.get('hold'));
      if (!dev || dev.state === 'ENDED' || rec.seq <= (floor ?? 0) || !same(cur, rec) || (hold && rec.seq <= Math.max(cur?.seq ?? 0, hold.seq))) { tx.abort(); try { await done(tx); } catch { /* متوقع */ } return false; }
      st.put(rec, 'last'); me.delete('hold'); // الخروج من الحجز فقط بظرف seq > F (§6.3-ب)
      if (activate && dev.state === 'ENROLLING') { dev.state = 'ACTIVE'; dev.pop_code = null; delete dev.enroll_deadline; delete dev.enroll_since; delete dev.clock_seen; dv.put(dev, 'main'); }
      me.put(Math.max(tm ?? 0, t), 'tmax');
      await done(tx);
      return true;
    },
    async enterHold(h) {
      const d = await db(); const tx = rw(d, ['device', 'state', 'meta']);
      const dev = await req(tx.objectStore('device').get('main')), me = tx.objectStore('meta'), st = tx.objectStore('state');
      if (!dev || dev.state !== 'ACTIVE') { tx.abort(); try { await done(tx); } catch { /* متوقع */ } return false; }
      const cur = await req(me.get('hold')), last = await req(st.get('last'));
      const higher = !cur || h.seq > cur.seq;
      me.put(cur ? { ...cur, seq: Math.max(cur.seq, h.seq), digest: higher ? h.digest : cur.digest, expires_at: higher ? h.expires_at : cur.expires_at } : { ...h }, 'hold');
      if (last) st.put({ seq: last.seq, digest: last.digest, env: null, acceptedAt: last.acceptedAt, lastSuccessAt: last.lastSuccessAt }, 'last');
      await done(tx);
      return true;
    },
    async expireEnrollment() {
      const d = await db(); const tx = rw(d, ['device', 'state', 'meta']);
      const dv = tx.objectStore('device'), dev = await req(dv.get('main'));
      if (!dev || dev.state !== 'ENROLLING') { tx.abort(); try { await done(tx); } catch { /* متوقع */ } return false; }
      dv.clear(); tx.objectStore('state').clear(); const me = tx.objectStore('meta'); me.clear(); me.put({ office: dev.office, gen: dev.gen }, 'genfloor');
      await done(tx);
      return true;
    },
    async touchEnrollClock(t) {
      const d = await db(); const tx = rw(d, ['device']); const dv = tx.objectStore('device'); const dev = await req(dv.get('main'));
      if (dev && dev.state === 'ENROLLING') { dev.clock_seen = Math.max(dev.clock_seen ?? 0, t); dv.put(dev, 'main'); }
      await done(tx);
    },
    async touchTime(t) { const d = await db(); const tx = rw(d, ['meta']); const me = tx.objectStore('meta'); me.put(Math.max((await req(me.get('tmax'))) ?? 0, t), 'tmax'); await done(tx); },
    async resetTMax(t) { const d = await db(); const tx = rw(d, ['meta']); tx.objectStore('meta').put(t, 'tmax'); await done(tx); },
    async touch(ms) {
      const d = await db(); const tx = rw(d, ['state']); const st = tx.objectStore('state');
      const cur = await req(st.get('last')); if (cur) { cur.lastSuccessAt = ms; st.put(cur, 'last'); }
      await done(tx);
    },
    async end(t) {
      const d = await db(); const tx = rw(d, ['device', 'meta']);
      const dv = tx.objectStore('device'), me = tx.objectStore('meta');
      const dev = await req(dv.get('main')); if (!dev) { tx.abort(); try { await done(tx); } catch { /* متوقع */ } return false; }
      dev.state = 'ENDED'; dv.put(dev, 'main'); me.delete('hold'); me.put(t, 'tomb'); me.put(Math.max((await req(me.get('floor'))) ?? 0, t.ended_seq), 'floor');
      await done(tx);
      return this.finishEnd();
    },
    async finishEnd() {
      const d = await db(); const tx = rw(d, ['device', 'state']);
      const dv = tx.objectStore('device'); const dev = await req(dv.get('main'));
      if (dev && dev.state === 'ENDED') { dev.key = null; dev.kdf = null; dev.pop_code = null; dv.put(dev, 'main'); tx.objectStore('state').clear(); }
      await done(tx);
      return true;
    },
    async wipe() { const d = await db(); const tx = rw(d, ['device', 'state', 'meta']); for (const n of ['device', 'state', 'meta']) tx.objectStore(n).clear(); await done(tx); },
  };
}
