// المتحكّم V2: طلب تسجيل → حزمة → مقارنة بصمة → إثبات حيازة → (انتظار تفعيل) → قفل/فتح → جلب/تحقق/التزام ذرّي → عرض.
// للقراءة فقط: لا مسار كتابة أو أمر بعيد. حالة الجهاز ENROLLING→ACTIVE→ENDED نهائية الاتجاه (انظر store.js وenvelope.js).
import { MonitorError, MESSAGES_AR } from './codes.js';
import { freshness } from './envelope.js';
import { acceptBytes, runRefresh } from './flow.js';
import { settleEnrollment } from './enroll-clock.js';
import { MIN_PASSPHRASE, MAX_BAD_BUNDLES, createDeviceKey, buildRequest, parseBundle, checkBundleAgainst, provePossession, wrapDeviceKey, unlockDeviceKey, buildDeviceRecord, publicTrust, groupFp, fingerprintOf, bundleBody } from './device.js';
import { idbStore } from './store.js';
import { fetchSnapshot, makeLimiter } from './source.js';
import { BUILD } from './config.js';
import { checkOfficeAndSource, isSyntheticOffice } from './policy.js';
import { probe, requestPermission, showGeneric } from './notify.js';
import { h, makeFmt, chips, renderOnboard, renderLock, renderBlocked, renderEnded, renderMain, renderSettings } from './ui.js';

const AUTOLOCK_MS = 5 * 60 * 1000;
const $ = (id) => document.getElementById(id);
const store = idbStore();
const limiter = makeLimiter();
const td = new TextDecoder(), te = new TextEncoder();

let record = null;         // سجل الجهاز (مفتاح ملفوف)
let trust = null;          // في الذاكرة فقط أثناء فتح القفل
let pending = null;        // طلب تسجيل معلّق: مفتاح قابل للتصدير مؤقتًا في الذاكرة فقط (لا يُحفظ طلب لم يكتمل)
let demoMod = null;
let swReg = null;
let lockTimer = null;
let failedUnlocks = 0, unlockBlockedUntil = 0;

const vm = {
  screen: 'onboard', snap: null, fresh: null, expired: false, net: 'ok', netMessage: '', rejected: null, notice: '',
  busy: false, lastSuccessAt: null, now: Date.now(), digits: pref('digits', 'latn'), fmt: null, demo: false, canDemo: false,
  office: null, storeKind: store.kind, probe: probe(), scenarios: [], lockError: '', enroll: null, device: null, tomb: null, hold: null, enrollNotice: '',
};
vm.fmt = makeFmt(vm.digits);

function pref(k, d) { try { return localStorage.getItem('poms.monitor.ui.' + k) ?? d; } catch { return d; } }
function setPref(k, v) { try { localStorage.setItem('poms.monitor.ui.' + k, v); } catch { /* غير متاح */ } }
function toast(msg) { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 3500); }

function render() {
  vm.now = Date.now();
  if (vm.snap) {
    const f = freshness(vm.snap.meta, vm.now);
    if (f.state === 'expired') { vm.snap = null; vm.fresh = null; vm.expired = true; } else vm.fresh = f;
  }
  vm.device = record ? { state: record.state, rid: record.rid, epoch: record.epoch, ksv: record.ksv, pop_code: record.pop_code ?? null, bundle_fp: record.bundle_fp ?? null } : null;
  $('chips').replaceChildren(...chips(vm));
  const root = $('app');
  const screens = { onboard: renderOnboard, lock: renderLock, blocked: renderBlocked, ended: renderEnded };
  root.replaceChildren(...(screens[vm.screen] ?? renderMain)(vm, actions).filter(Boolean));
  if ($('settings').open) $('settings').replaceChildren(...renderSettings(vm, actions));
}

// ---- التحقق من لقطة (بايتات) ثم التزام ذرّي
async function accept(raw, { now, cached = false }) {
  const r = await acceptBytes({ store, trust, raw, now });
  if (cached && r.kind !== 'ok') throw new MonitorError('BAD_ENVELOPE', 'cached');
  return r;
}

function setSnap(r, now) {
  vm.snap = r; vm.fresh = freshness(r.meta, now); vm.expired = vm.fresh.state === 'expired';
  if (vm.expired) { vm.snap = null; vm.fresh = null; }
}

async function showCached() {
  vm.hold = await store.getHold();
  const last = await store.getLast();
  vm.lastSuccessAt = last?.lastSuccessAt ?? null;
  // حاجز (أ): علَم الحجز يُفحص قبل أي قراءة لقطة، فلا يُعاد التحقق من ظرف مخزَّن ولا يُرسم رقم (§6.3-ب). حاجز (ب): الظرف محذوف أصلًا.
  if (vm.hold || !last || !last.env) { vm.snap = null; vm.fresh = null; vm.expired = false; return; }
  try {
    // إعادة تحقق كاملة من الظرف المشفّر المحفوظ (توقيع + HPKE + AES-GCM) في كل فتح، لا نثق بالتخزين.
    setSnap(await accept(te.encode(last.env), { now: Date.now(), cached: true }), Date.now());
  } catch (e) {
    vm.snap = null; vm.fresh = null; vm.expired = e.code === 'EXPIRED';
    if (!vm.expired) vm.rejected = e.code ?? 'BAD_ENVELOPE';
  }
}

async function afterEnded() {
  record = await store.getDevice(); vm.tomb = await store.getTombstone();
  trust = null; vm.snap = null; vm.fresh = null; vm.rejected = null; vm.screen = 'ended';
  if ($('settings').open) $('settings').close();
}

async function refresh(opts = {}) {
  if (vm.busy || !trust) return;
  const wait = opts.skipLimit ? 0 : limiter.check(Date.now());
  if (wait > 0) { toast(MESSAGES_AR.RATE_LIMITED); return; }
  if (await enrollExpired()) return;
  vm.busy = true; vm.rejected = null; vm.notice = ''; render();
  try {
    const now = Date.now();
    // التجربة الصناعية: يُجرى طلب شبكة حقيقي لمرساة fixtures (ليعمل مسار offline كما في الإنتاج) ثم تُولَّد اللقطة محليًا للجهاز الحالي
    const demoFetch = async (u, o) => { const res = await fetch(u, o); return res.ok ? new Response(await demoMod.scenarioBytes(record, 'normal', now)) : res; };
    const getBytes = async () => opts.bytes ?? await fetchSnapshot(record.source_url, demoMod ? { fetchImpl: demoFetch } : {});
    const out = await runRefresh({ store, record, trust, getBytes, now });
    if (out.action === 'offline') { // فشل الجلب وحده لا يغيّر الحالة: يبقى العرض حسب الحداثة/الحجز المخزَّنين
      limiter.fail(Date.now()); vm.net = 'offline'; vm.netMessage = MESSAGES_AR[out.code]; return;
    }
    vm.net = 'ok'; vm.netMessage = '';
    if (out.action === 'ended') { await afterEnded(); return; }
    if (out.action === 'hold') { vm.hold = await store.getHold(); vm.snap = null; vm.fresh = null; vm.expired = false; limiter.ok(Date.now()); return; }
    if (out.action === 'pending') { vm.notice = 'بانتظار تفعيل الجهاز: لم يظهر هذا الجهاز بعد في قائمة المستلمين.'; limiter.ok(Date.now()); return; }
    if (record.state === 'ENROLLING') record = await store.getDevice();
    vm.hold = await store.getHold();
    vm.lastSuccessAt = Date.now();
    setSnap(out.r, now);
    limiter.ok(Date.now());
    if (document.hidden) showGeneric(swReg).catch(() => {});
  } catch (e) {
    limiter.fail(Date.now());
    vm.rejected = e?.code ?? 'BAD_ENVELOPE';
  } finally {
    vm.busy = false; render();
  }
}

/** مهلة التسجيل: تُقيَّم قبل أي معالجة ظرف؛ عند الانتهاء يعود الجهاز لبداية التسجيل برسالة. */
async function enrollExpired() {
  if (record?.state !== 'ENROLLING') return false;
  const r = await settleEnrollment(store);
  if (!r.expired) return false;
  record = null; trust = null; resetEnroll(); vm.snap = null; vm.fresh = null; vm.rejected = null; vm.hold = null; vm.office = null; vm.demo = false;
  vm.enrollNotice = MESSAGES_AR[r.code]; vm.screen = 'onboard';
  if ($('settings').open) $('settings').close();
  render();
  return true;
}

// ---- التسجيل
const resetEnroll = () => { pending = null; vm.enroll = null; };

const actions = {
  async startEnrollment(pass, pass2) {
    if (pass !== pass2) throw new MonitorError('BAD_PASSPHRASE', 'mismatch');
    if (typeof pass !== 'string' || pass.length < MIN_PASSPHRASE) throw new MonitorError('WEAK_PASSPHRASE');
    const k = await createDeviceKey();
    const req = await buildRequest(k.dpk);
    pending = { ...k, ...req, pass, bad: 0, startedAt: Date.now(), bundle: null };
    vm.enroll = { step: 'bundle', requestText: req.text, deviceFp: groupFp(k.dkid.slice(0, 16)), bundleFp: null, error: '' };
    render();
  },
  async submitBundle(text) {
    if (!pending) throw new MonitorError('BAD_REQUEST');
    try {
      const b = parseBundle(text);
      checkOfficeAndSource(b.office, b.source_url); // قفل النموذج الصناعي: لا تسجيل حقيقي
      const gf = record ? null : await store.getGenFloor();
      checkBundleAgainst(b, pending, { now: Date.now(), storedGen: record?.gen ?? gf?.gen ?? 0, storedOffice: record?.office ?? gf?.office ?? null });
      pending.bundle = b;
      vm.enroll = { ...vm.enroll, step: 'confirm', bundleFp: await fingerprintOf(bundleBody(b)), error: '' };
    } catch (e) {
      pending.bad++;
      if (pending.bad >= MAX_BAD_BUNDLES) { resetEnroll(); vm.screen = 'onboard'; render(); throw new MonitorError('ENROLL_STALE', 'too-many'); }
      throw e;
    }
    render();
  },
  async confirmBundle() {
    if (!pending?.bundle) throw new MonitorError('BAD_REQUEST');
    const b = pending.bundle;
    const pop = await provePossession(b, pending.privateKey);
    const wrapped = await wrapDeviceKey(pending.privateKey, pending.pass, { office: b.office, rid: b.rid });
    const rec = await buildDeviceRecord(b, wrapped, { dpk: pending.dpk, pop });
    await store.putDevice(rec);
    const pass = pending.pass;
    resetEnroll();
    record = rec; trust = await publicTrust(rec); trust.device.key = await unlockDeviceKey(rec, pass);
    await afterUnlock();
  },
  cancelEnrollment() { resetEnroll(); render(); },
  async issueDemoBundle(requestText) { return (await import('./demo.js')).issueBundle(requestText); },
  async unlock(pass) {
    const wait = unlockBlockedUntil - Date.now();
    if (wait > 0) { vm.lockError = `انتظر ${Math.ceil(wait / 1000)} ثانية قبل المحاولة التالية.`; render(); return; }
    try {
      const key = await unlockDeviceKey(record, pass);
      trust = await publicTrust(record); trust.device.key = key;
      failedUnlocks = 0; vm.lockError = '';
      await afterUnlock();
    } catch (e) {
      failedUnlocks++;
      unlockBlockedUntil = Date.now() + Math.min(60_000, 1000 * 2 ** Math.min(failedUnlocks, 6));
      vm.lockError = MESSAGES_AR[e.code] ?? 'تعذّر الفتح.'; render();
    }
  },
  refresh: () => refresh(),
  lock() { lock(); },
  async resetClock() { const l = await store.getLast(); await store.resetTMax(l ? Date.parse(JSON.parse(l.env).issued_at) : 0); vm.rejected = null; await refresh({ skipLimit: true }); },
  openSettings() { vm.probe = probe(); vm.probe.ed25519Native = ed25519Native; const d = $('settings'); d.replaceChildren(...renderSettings(vm, actions)); if (!d.open) d.showModal(); },
  closeSettings() { $('settings').close(); },
  async askPermission() { await requestPermission(); vm.probe = probe(); vm.probe.ed25519Native = ed25519Native; render(); },
  async testNotify() { const ok = await showGeneric(swReg).catch(() => false); toast(ok ? 'أُرسل إشعار تجريبي عام.' : 'تعذّر إظهار الإشعار.'); },
  setDigits(v) { vm.digits = v; setPref('digits', v); vm.fmt = makeFmt(v); render(); },
  async forget() {
    if (!confirm('سيُمسح التسجيل وكل ما حُفظ على هذا الجهاز. متابعة؟')) return;
    await store.wipe(); record = null; trust = null; resetEnroll(); vm.snap = null; vm.fresh = null; vm.rejected = null; vm.expired = false;
    vm.demo = false; vm.office = null; vm.lastSuccessAt = null; vm.tomb = null; vm.hold = null; vm.enrollNotice = '';
    if ($('settings').open) $('settings').close();
    await boot();
  },
  async runScenario(s) { $('settings').close(); await refresh({ skipLimit: true, bytes: await demoMod.scenarioBytes(record, s.name) }); },
  async resetDemo() { await actions.forget(); },
};

async function afterUnlock() {
  checkOfficeAndSource(record.office, record.source_url); // لا جلب لسجل لا يناسب هذا الإصدار
  vm.office = record.office;
  vm.screen = 'main';
  demoMod = null; vm.demo = false;
  if (isSyntheticOffice(record.office) && BUILD.profile === 'synthetic') {
    demoMod = await import('./demo.js');
    vm.demo = true; vm.scenarios = demoMod.SCENARIOS.map((s) => ({ name: s.name, title: s.title, expect: s.expect }));
  }
  await showCached();
  render();
  armAutoLock();
  await refresh({ skipLimit: true });
}

function lock() {
  trust = null; vm.snap = null; vm.fresh = null; vm.rejected = null; vm.screen = 'lock'; vm.lockError = '';
  if ($('settings').open) $('settings').close();
  render();
}
let armed = false;
function armAutoLock() {
  if (armed) return; armed = true;
  document.addEventListener('visibilitychange', () => {
    clearTimeout(lockTimer);
    if (document.hidden) { if (trust) lockTimer = setTimeout(lock, AUTOLOCK_MS); }
    else if (trust) { render(); if (Date.now() - (vm.lastSuccessAt ?? 0) > 5 * 60_000) refresh(); }
  });
  window.addEventListener('online', () => trust && refresh());
}

let ed25519Native = null;
async function detectEd() {
  try { await crypto.subtle.importKey('raw', new Uint8Array(32), { name: 'Ed25519' }, false, ['verify']); ed25519Native = true; }
  catch (e) { ed25519Native = e?.name === 'DataError' ? true : false; }
}

async function boot() {
  record = await store.getDevice();
  vm.canDemo = BUILD.profile === 'synthetic'; vm.blocked = null; vm.build = BUILD;
  vm.hold = record?.state === 'ACTIVE' ? await store.getHold() : null; // حاجز الإخفاء بعد إعادة الفتح دون شبكة
  if (record?.state === 'ENROLLING') { const r = await settleEnrollment(store); if (r.expired) { record = null; vm.enrollNotice = MESSAGES_AR[r.code]; } else record = await store.getDevice(); } // قبل أي شبكة
  if (!record) { vm.screen = 'onboard'; vm.office = null; vm.demo = false; }
  else if (record.state === 'ENDED') { // الحالة نهائية: يُكمل المسح (قابل للتكرار) دون أي شبكة أو معالجة لقطات
    await store.finishEnd(); record = await store.getDevice(); vm.tomb = await store.getTombstone(); vm.office = record.office; vm.screen = 'ended';
  } else {
    try { checkOfficeAndSource(record.office, record.source_url); } catch (e) { vm.blocked = e.code; }
    vm.office = record.office; vm.demo = isSyntheticOffice(record.office) && BUILD.profile === 'synthetic';
    vm.screen = vm.blocked ? 'blocked' : 'lock';
  }
  render();
}

(async function main() {
  if (!globalThis.crypto?.subtle) { $('app').replaceChildren(h('section', { class: 'card' }, h('p', { class: 'err' }, MESSAGES_AR.UNSUPPORTED_BROWSER))); return; }
  await detectEd();
  vm.probe.ed25519Native = ed25519Native;
  if ('serviceWorker' in navigator) {
    try { swReg = await navigator.serviceWorker.register('./sw.js', { scope: './' }); } catch { /* يعمل دون SW */ }
  }
  setInterval(() => { if (record?.state === 'ENROLLING' && !vm.busy) enrollExpired(); else if (vm.screen === 'main' && !vm.busy) render(); }, 30_000); // تحديث "منذ ..." وانتقال fresh→stale→expired دون جلب
  await boot();
})();
