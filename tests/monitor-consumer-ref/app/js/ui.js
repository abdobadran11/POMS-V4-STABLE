// عرض الواجهة. كل النصوص تدخل DOM عبر textContent فقط (بلا إدراج HTML) فلا يمكن لمحتوى اللقطة تنفيذ شيفرة.
import { METRICS, derive } from './metrics.js';
import { MESSAGES_AR } from './codes.js';
import { VERDICT_AR } from './notify.js';

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}

export function makeFmt(digits = 'latn') {
  const loc = digits === 'arab' ? 'ar-EG' : 'ar-EG-u-nu-latn';
  const num = new Intl.NumberFormat(loc);
  const dt = new Intl.DateTimeFormat(loc, { dateStyle: 'medium', timeStyle: 'short' });
  const d = new Intl.DateTimeFormat(loc, { dateStyle: 'long', timeZone: 'UTC' });
  const rtf = new Intl.RelativeTimeFormat(loc, { numeric: 'auto' });
  return {
    num: (n) => num.format(n),
    dateTime: (ms) => dt.format(new Date(ms)),
    date: (s) => d.format(new Date(s + 'T00:00:00Z')),
    ago(ms, now) {
      const s = Math.max(0, Math.round((now - ms) / 1000));
      if (s < 45) return 'الآن';
      if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute');
      if (s < 86400) return rtf.format(-Math.round(s / 3600), 'hour');
      return rtf.format(-Math.round(s / 86400), 'day');
    },
    hours(min) {
      const hh = Math.floor(min / 60), mm = min % 60;
      return hh === 0 ? `${num.format(mm)} د` : `${num.format(hh)} س${mm ? ` ${num.format(mm)} د` : ''}`;
    },
  };
}

const GRAN_AR = { day: 'يومي', week: 'أسبوعي', month: 'شهري', year: 'سنوي' };

export function banner(kind, title, text) {
  return h('div', { class: `banner ${kind}`, role: kind === 'error' || kind === 'expired' ? 'alert' : 'status' },
    h('span', { class: 'dot', 'aria-hidden': 'true' }), h('div', null, h('strong', null, title), text ? h('span', null, text) : null));
}

export function chips(vm) {
  const out = [h('span', { class: 'chip' }, 'قراءة فقط')];
  if (vm.demo) out.push(h('span', { class: 'chip demo' }, 'بيانات صناعية'));
  return out;
}

const copyBtn = (getText) => h('button', { onclick: async (e) => { try { await navigator.clipboard.writeText(getText()); e.target.textContent = 'تم النسخ'; } catch { e.target.textContent = 'حدّد النص وانسخه يدويًا'; } } }, 'نسخ');

export function renderOnboard(vm, act) {
  if (vm.build?.profile === 'production' && !vm.build.liveEnabled) {
    return [h('section', { class: 'card' }, h('h2', null, 'الربط الحي غير مفعّل'),
      h('p', { class: 'muted' }, 'هذا الإصدار لا يقبل تسجيل أجهزة ولا يتصل بأي مصدر بيانات حتى يعتمد المالك التفعيل.'))];
  }
  const en = vm.enroll;
  const err = h('div', { class: 'err', role: 'alert' }, en?.error ?? '');
  const timeoutNote = !en && vm.enrollNotice ? banner('error', vm.enrollNotice) : null;
  const guard = (fn) => async (e) => { err.textContent = ''; const btn = e.currentTarget; btn.disabled = true; try { await fn(); } catch (x) { err.textContent = MESSAGES_AR[x.code] ?? 'تعذّر الإجراء.'; btn.disabled = false; } };
  if (!en) {
    const p1 = h('input', { id: 'pass1', type: 'password', autocomplete: 'new-password', minlength: 12 });
    const p2 = h('input', { id: 'pass2', type: 'password', autocomplete: 'new-password' });
    return [timeoutNote, h('section', { class: 'card' },
      h('h2', null, 'تسجيل هذا الجهاز (حضوريًا مع مسؤول النظام)'),
      vm.build?.profile === 'synthetic' ? h('p', { class: 'small', role: 'note' }, 'إصدار تجريبي صناعي: يقبل مكتبًا صناعيًا فقط ولا يتصل بأي مصدر حقيقي.') : null,
      h('p', { class: 'muted' }, 'التطبيق يعرض مؤشرات إدارية مجمّعة غير شخصية للقراءة فقط. سيُنشأ مفتاح خاص بهذا الجهاز لا يغادره، وتحميه عبارة المرور أدناه. ثم تعرض طلب التسجيل على مسؤول النظام وتقارن البصمات بحضور المالك.'),
      h('label', { for: 'pass1' }, 'عبارة المرور المحلية (12 حرفًا على الأقل)'), p1,
      h('label', { for: 'pass2' }, 'أعد كتابة العبارة'), p2, err,
      h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: guard(() => act.startEnrollment(p1.value, p2.value)) }, 'إنشاء طلب التسجيل')),
      h('p', { class: 'small muted' }, 'لا تُرسل العبارة إلى أي جهة، وإن فُقدت فلا استرداد لها؛ يلزم تسجيل جديد. تُحفظ عبارة قوية لأنها الحماية الوحيدة للمفتاح إن فُقد الهاتف.'))];
  }
  const reqBox = h('textarea', { id: 'req', readonly: true, spellcheck: 'false', 'aria-label': 'طلب التسجيل', dir: 'ltr' }); reqBox.value = en.requestText;
  const bundle = h('textarea', { id: 'bundle', spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', placeholder: '{"schema":"poms.monitor.enroll.v2", …}', 'aria-label': 'ملف التسجيل', dir: 'ltr' });
  const out = [h('section', { class: 'card' },
    h('h2', null, '1) طلب التسجيل'),
    h('p', { class: 'muted' }, 'سلّم هذا النص لمسؤول النظام (QR أو نسخ ولصق) أمام المالك. لا يحمل أي سر.'),
    reqBox, h('div', { class: 'actions' }, copyBtn(() => en.requestText)),
    h('p', { class: 'small' }, 'بصمة مفتاح هذا الجهاز (قارنها بما تعرضه لوحة الناشر):'), h('p', { class: 'fp', dir: 'ltr' }, en.deviceFp))];
  if (en.step === 'bundle') {
    out.push(h('section', { class: 'card' }, h('h2', null, '2) ملف التسجيل'),
      h('p', { class: 'muted' }, 'ألصق ملف التسجيل الذي أصدره المسؤول لهذا الطلب. صلاحيته 15 دقيقة فقط.'),
      bundle, err,
      h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: guard(() => act.submitBundle(bundle.value)) }, 'تحقق من الملف'), h('button', { onclick: act.cancelEnrollment }, 'إلغاء')),
      vm.canDemo ? h('div', { class: 'demo-console' }, h('p', { class: 'small muted' }, 'محاكاة لوحة الناشر (صناعي فقط): تصدر الحزمة للطلب أعلاه وتعرض البصمة ورمز التأكيد المتوقع كما ستراها على شاشة الناشر.'),
        h('div', { class: 'actions' }, h('button', { onclick: async (e) => {
          err.textContent = '';
          try { const r = await act.issueDemoBundle(en.requestText); bundle.value = r.text; e.target.parentElement.parentElement.querySelector('.sim').textContent = `بصمة الحزمة عند الناشر: ${r.fingerprint}\nرمز التأكيد المتوقع: ${r.expectedCode}`; }
          catch { err.textContent = 'تعذّرت المحاكاة.'; }
        } }, 'إصدار الحزمة (محاكاة)')), h('pre', { class: 'sim small', dir: 'ltr' })) : null));
  } else {
    out.push(h('section', { class: 'card' }, h('h2', null, '3) مقارنة البصمة'),
      h('p', { class: 'muted' }, 'قارن البصمة التالية بما تعرضه لوحة الناشر حرفًا بحرف. إن اختلفت فلا تتابع.'),
      h('p', { class: 'fp', dir: 'ltr' }, en.bundleFp), err,
      h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: guard(() => act.confirmBundle()) }, 'البصمة تطابق شاشة الناشر'), h('button', { class: 'danger', onclick: act.cancelEnrollment }, 'لا تطابق: إلغاء'))));
  }
  return out;
}

export function renderEnded(vm, act) {
  return [h('section', { class: 'card' }, h('h2', null, 'انتهى وصول هذا الجهاز'),
    h('p', { class: 'err', role: 'alert' }, MESSAGES_AR.DEVICE_ENDED),
    h('p', { class: 'muted small' }, 'مُسح المفتاح واللقطات المحفوظة من هذا الجهاز. لا يُجلب شيء ولا تُعرض بيانات. التسجيل من جديد يتم حضوريًا بمفتاح جديد.'),
    vm.tomb ? h('p', { class: 'small muted' }, `رقم آخر لقطة: ${vm.fmt.num(vm.tomb.ended_seq)}`) : null,
    h('div', { class: 'actions' }, h('button', { class: 'danger', onclick: act.forget }, 'مسح السجل وبدء تسجيل جديد')))];
}

export function renderBlocked(vm, act) {
  return [h('section', { class: 'card' }, h('h2', null, 'الإصدار لا يسمح بهذا التسجيل'),
    h('p', { class: 'err', role: 'alert' }, MESSAGES_AR[vm.blocked] ?? 'غير مسموح.'),
    h('p', { class: 'muted small' }, 'لا يُجلب أي شيء ولا تُعرض بيانات. امسح بيانات الجهاز ثم سجّل بملف مناسب لهذا الإصدار.'),
    h('div', { class: 'actions' }, h('button', { class: 'danger', onclick: act.forget }, 'مسح بيانات هذا الجهاز')))];
}

export function renderLock(vm, act) {
  const pass = h('input', { id: 'pass', type: 'password', autocomplete: 'current-password', 'aria-label': 'عبارة المرور' });
  const err = h('div', { class: 'err', role: 'alert' }, vm.lockError ?? '');
  const go = h('button', { class: 'primary', onclick: async () => { go.disabled = true; try { await act.unlock(pass.value); } finally { go.disabled = false; } } }, 'فتح');
  pass.addEventListener('keydown', (e) => { if (e.key === 'Enter') go.click(); });
  return [h('section', { class: 'card' },
    h('h2', null, 'التطبيق مقفل'),
    h('p', { class: 'muted' }, 'أدخل عبارة المرور لفتح المؤشرات. لا تُعرض أرقام والتطبيق مقفل.'),
    h('label', { for: 'pass' }, 'عبارة المرور'), pass, err,
    h('div', { class: 'actions' }, go, h('button', { class: 'danger', onclick: act.forget }, 'نسيت العبارة / مسح الجهاز')))];
}

function kpi(fmt, m, value, suppressed) {
  if (value === null) {
    return h('div', { class: 'kpi hidden' }, h('span', { class: 'label' }, m.label),
      h('span', { class: 'value' }, 'مخفي'), h('span', { class: 'unit' }, suppressed ? 'أقل من حد الإفصاح' : 'غير متاح'));
  }
  return h('div', { class: 'kpi' }, h('span', { class: 'label' }, m.label),
    h('span', { class: 'value' }, m.minutes ? fmt.hours(value) : fmt.num(value)),
    h('span', { class: 'unit' }, m.minutes ? `${fmt.num(value)} دقيقة` : m.unit));
}

export function renderMain(vm, act) {
  const f = vm.fmt, now = vm.now;
  const out = [];
  const fr = vm.fresh;
  if (vm.hold) {
    // حجز: لا لقطة ولا أرقام مهما كان الاتصال (§6.3-ب)؛ المفتاح قائم، والمخرج الوحيد ظرف حديث صالح أو مسح الجهاز يدويًا
    out.push(banner('expired', 'الوصول موقوف مؤقتًا', MESSAGES_AR.HOLD));
  } else if (vm.snap && fr) {
    if (fr.state === 'fresh') out.push(banner('fresh', 'البيانات محدّثة', `آخر إصدار ${f.ago(vm.snap.meta.issuedAt, now)}.`));
    else out.push(banner('stale', 'بيانات قديمة', `آخر إصدار ${f.ago(vm.snap.meta.issuedAt, now)}. الأرقام أدناه لم تُحدَّث منذ ذلك الحين.`));
  } else if (vm.expired) {
    out.push(banner('expired', 'انتهت صلاحية البيانات', 'لا تُعرض الأرقام بعد انتهاء صلاحيتها. اتصل بالشبكة وحدّث للحصول على لقطة جديدة.'));
  } else if (!vm.busy) {
    out.push(banner('info', 'لا توجد لقطة موثّقة بعد', 'اضغط تحديث لجلب أول لقطة.'));
  }
  if (vm.net === 'offline') out.push(banner('offline', 'غير متصل', `${vm.netMessage ?? ''}${vm.lastSuccessAt ? ` آخر نجاح ${f.ago(vm.lastSuccessAt, now)}.` : ''}`));
  if (vm.rejected) out.push(banner('error', 'تم رفض لقطة وصلت', `${MESSAGES_AR[vm.rejected] ?? 'لقطة غير صالحة.'} لم يُعرض أي محتوى منها${vm.snap ? '، ويُعرض آخر محتوى موثّق' : ''}.`));
  if (vm.notice) out.push(banner('info', vm.notice));
  if (vm.device?.state === 'ENROLLING' && vm.device.pop_code) {
    out.push(h('section', { class: 'card' }, h('h2', null, 'بانتظار تفعيل الجهاز'),
      h('p', { class: 'muted' }, 'أعطِ مسؤول النظام رمز التأكيد التالي ليفعّل الجهاز، ثم اضغط تحديث.'),
      h('p', { class: 'popcode', dir: 'ltr' }, vm.device.pop_code),
      h('p', { class: 'small muted' }, `بصمة الحزمة المقبولة: ${vm.device.bundle_fp}`)));
  }

  if (vm.snap) {
    const { payload } = vm.snap;
    const w = payload.window;
    out.push(h('section', { class: 'card' }, h('div', { class: 'window' },
      h('span', { class: 'muted' }, `الفترة (${GRAN_AR[w.granularity]})`),
      h('b', null, w.granularity === 'day' ? f.date(w.from) : `${f.date(w.from)} ← ${f.date(w.to_exclusive)}`)),
    h('p', { class: 'small muted' }, `التوقيت: ${w.timezone}. إجمالي المكتب فقط، بلا أسماء أو تفاصيل فردية.`)));
    out.push(h('div', { class: 'grid' }, METRICS.map((m) => kpi(f, m, payload.totals[m.key], payload.suppressed.includes(m.key)))));
    const d = derive(payload.totals);
    out.push(h('div', { class: 'section-title' }, 'مؤشرات محسوبة'));
    out.push(h('div', { class: 'grid' },
      h('div', { class: d.backlog_delta === null ? 'kpi hidden' : 'kpi' }, h('span', { class: 'label' }, 'صافي تغيّر المتراكم'),
        h('span', { class: 'value' }, d.backlog_delta === null ? 'غير متاح' : h('bdi', { dir: 'ltr' }, (d.backlog_delta > 0 ? '+' : '') + f.num(d.backlog_delta))),
        h('span', { class: 'unit' }, 'واردة − مغلقة')),
      h('div', { class: d.active_share_pct === null ? 'kpi hidden' : 'kpi' }, h('span', { class: 'label' }, 'نسبة النشاط'),
        h('span', { class: 'value' }, d.active_share_pct === null ? 'غير متاح' : f.num(d.active_share_pct) + '٪'),
        h('span', { class: 'unit' }, 'نشاط ÷ (نشاط + خمول)'))));
  }

  out.push(h('div', { class: 'actions' },
    h('button', { class: 'primary', disabled: vm.busy, onclick: act.refresh }, vm.busy ? 'جارٍ التحديث…' : 'تحديث'),
    h('button', { onclick: act.openSettings }, 'الإعدادات والإشعارات'),
    h('button', { onclick: act.lock }, 'قفل'),
    vm.rejected === 'CLOCK_UNTRUSTED' ? h('button', { onclick: act.resetClock }, 'صحّحتُ ساعة الجهاز') : null));
  out.push(h('div', { class: 'foot' },
    vm.lastSuccessAt ? `آخر تحديث ناجح: ${f.dateTime(vm.lastSuccessAt)}` : 'لم يتم تحديث ناجح بعد',
    vm.snap ? ` · رقم اللقطة ${f.num(vm.snap.meta.seq)}` : ''));
  return out;
}

const yn = (v) => h('span', { class: v === null ? 'na' : v ? 'yes' : 'no' }, v === null ? 'غير مختبر' : v ? 'نعم' : 'لا');

export function renderSettings(vm, act) {
  const p = vm.probe;
  const rows = [
    ['سياق آمن (HTTPS/localhost)', yn(p.secureContext)], ['Service Worker (العمل دون اتصال)', yn(p.serviceWorker)],
    ['واجهة Notification', yn(p.notificationApi)], ['حالة الإذن', h('span', null, p.permission)],
    ['PushManager', yn(p.pushManager)], ['Periodic Background Sync', yn(p.periodicSync)],
    ['مثبّت على الشاشة الرئيسية', yn(p.standalone)], ['iOS / iPadOS', yn(p.ios)],
    ['Ed25519 أصلي في المتصفح', yn(p.ed25519Native)],
    ['وصول Push فعلي مع إغلاق التطبيق', yn(null)],
  ];
  const kids = [
    h('div', { class: 'head' }, h('h2', { id: 'settings-title' }, 'الإعدادات والإشعارات'), h('button', { onclick: act.closeSettings, 'aria-label': 'إغلاق' }, 'إغلاق')),
    h('h3', null, 'الإشعارات'),
    h('p', { class: 'small' }, VERDICT_AR[p.verdict]),
    h('p', { class: 'small muted' }, 'الإشعار عام دائمًا ("يوجد تحديث جديد") ولا يحمل أي رقم. لا يوجد إشعار فوري مضمون؛ عند عدم توفر Push يُحدَّث التطبيق عند فتحه وتظهر تنبيهات داخله.'),
    h('div', { class: 'actions' },
      h('button', { disabled: p.permission === 'granted' || p.permission === 'denied' || !p.notificationApi, onclick: act.askPermission }, 'السماح بالإشعارات'),
      h('button', { disabled: p.permission !== 'granted', onclick: act.testNotify }, 'إشعار تجريبي عام')),
    h('table', { class: 'matrix' }, h('tbody', null, rows.map(([k, v]) => h('tr', null, h('th', null, k), h('td', null, v))))),
    h('h3', { class: 'section-title' }, 'العرض'),
    h('label', { for: 'digits' }, 'شكل الأرقام'),
    (() => {
      const s = h('select', { id: 'digits', onchange: (e) => act.setDigits(e.target.value) },
        h('option', { value: 'latn' }, '0 1 2 3 (لاتينية)'), h('option', { value: 'arab' }, '٠ ١ ٢ ٣ (هندية)'));
      s.value = vm.digits; return s;
    })(),
    h('h3', { class: 'section-title' }, 'الجهاز'),
    h('p', { class: 'small muted' }, `المكتب: ${vm.office ?? '—'} · التخزين: ${vm.storeKind}`),
    vm.device ? h('p', { class: 'small muted', dir: 'ltr' }, `حالة الجهاز: ${vm.device.state} · ksv ${vm.device.ksv} · rid ${vm.device.rid.slice(0, 6)}…`) : null,
    h('div', { class: 'actions' }, h('button', { class: 'danger', onclick: act.forget }, 'مسح بيانات هذا الجهاز')),
  ];
  if (vm.demo) {
    kids.push(h('h3', { class: 'section-title' }, 'سيناريوهات التجربة الصناعية'));
    kids.push(h('p', { class: 'small muted' }, 'تمرّ كل لقطة عبر مسار التحقق الحقيقي بساعة محاكاة. شغّلها بالتسلسل لرؤية رفض التكرار.'));
    for (const s of vm.scenarios) {
      kids.push(h('div', { class: 'scenario' }, h('div', null, s.title, h('small', null, s.expect.startsWith('ok') ? `متوقع: قبول${s.expect.length > 2 ? ' ' + s.expect.slice(2) : ''}` : s.expect === 'ENDED' ? 'متوقع: انتهاء وصول الجهاز' : `متوقع: رفض (${s.expect})`)),
        h('button', { onclick: () => act.runScenario(s) }, 'تشغيل')));
    }
    kids.push(h('div', { class: 'actions' }, h('button', { onclick: act.resetDemo }, 'إعادة ضبط التجربة')));
  }
  return kids;
}
