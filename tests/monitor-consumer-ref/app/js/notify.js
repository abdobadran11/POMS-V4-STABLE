// الإشعارات: فحص القدرات الفعلي + إشعار محلي عام (بلا أي رقم). لا ادعاء بوجود push خلفي.
// ما لا يمكن قياسه من الصفحة (وصول push فعليًا على الجهاز) يُسجَّل "غير مختبر" ولا يُفترض.
export function probe(w = globalThis) {
  const nav = w.navigator ?? {};
  const ua = nav.userAgent ?? '';
  const ios = /iPhone|iPad|iPod/.test(ua) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
  const standalone = !!(w.matchMedia && w.matchMedia('(display-mode: standalone)').matches) || nav.standalone === true;
  const sw = 'serviceWorker' in nav;
  const reg = w.ServiceWorkerRegistration?.prototype;
  const r = {
    secureContext: !!w.isSecureContext,
    serviceWorker: sw,
    notificationApi: 'Notification' in w,
    permission: 'Notification' in w ? w.Notification.permission : 'unsupported',
    pushManager: !!(w.PushManager && reg && 'pushManager' in reg),
    periodicSync: !!(reg && 'periodicSync' in reg),
    backgroundSync: !!(reg && 'sync' in reg),
    standalone, ios,
    ed25519Native: null, // يُملأ لاحقًا من اختبار importKey
  };
  // iOS/iPadOS: Web Push متاح فقط للتطبيق المثبّت على الشاشة الرئيسية (16.4+). في تبويب Safari لا push.
  r.pushUsable = r.secureContext && r.serviceWorker && r.pushManager && r.notificationApi && (!ios || standalone);
  r.verdict = !r.secureContext ? 'no-secure-context'
    : !r.notificationApi ? 'no-notification-api'
      : ios && !standalone ? 'ios-needs-install'
        : !r.pushManager ? 'no-push-manager'
          : r.permission === 'denied' ? 'denied'
            : r.permission === 'granted' ? 'granted-no-sender' : 'can-request';
  return r;
}

export const VERDICT_AR = {
  'no-secure-context': 'غير متاح: الصفحة ليست في سياق آمن (HTTPS).',
  'no-notification-api': 'غير متاح: المتصفح لا يدعم الإشعارات.',
  'ios-needs-install': 'على iPhone/iPad يلزم تثبيت التطبيق على الشاشة الرئيسية أولًا.',
  'no-push-manager': 'المتصفح يدعم الإشعارات المحلية فقط، لا Push.',
  denied: 'الإذن مرفوض من إعدادات الجهاز.',
  'granted-no-sender': 'الإذن ممنوح. لا يوجد مرسل Push معتمد بعد، لذلك لن تصل إشعارات والتطبيق مغلق.',
  'can-request': 'يمكن طلب الإذن. لا يوجد مرسل Push معتمد بعد.',
};

export async function requestPermission(w = globalThis) {
  if (!('Notification' in w)) return 'unsupported';
  try { return await w.Notification.requestPermission(); } catch { return w.Notification.permission; }
}

export const GENERIC = { title: 'POMS Monitor', body: 'يوجد تحديث جديد. افتح التطبيق للاطلاع.' };

/** إشعار محلي عام: نص ثابت لا يتأثر بالبيانات. يُستدعى فقط بعد اعتماد لقطة جديدة والصفحة مخفية. */
export async function showGeneric(reg) {
  if (!reg || globalThis.Notification?.permission !== 'granted') return false;
  await reg.showNotification(GENERIC.title, {
    body: GENERIC.body, tag: 'poms-update', lang: 'ar', dir: 'rtl',
    icon: './icons/icon-192.png', badge: './icons/badge-96.png', data: {},
  });
  return true;
}
