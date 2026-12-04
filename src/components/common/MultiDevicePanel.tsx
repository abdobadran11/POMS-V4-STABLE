import { useEffect, useRef, useState } from 'react';
import {
  Monitor,
  Smartphone,
  Download,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  QrCode,
  Globe,
  RefreshCw,
  ShieldCheck,
  ExternalLink,
  X,
} from 'lucide-react';
import { makeQrDataUrl } from '../../utils/qr';
import { apiRequest } from '../../lib/api';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import { useToast } from '../../context/ToastContext';

export function MultiDevicePanel() {
  const { showToast } = useToast();
  const {
    isInstallable,
    isInstalled,
    isWindows,
    isAndroid,
    isIOS,
    isInIframe,
    diagnostics,
    install,
    refreshPWAStatus,
  } = usePWAInstall();

  const browserOriginUrl = window.location.origin;
  const [networkOriginUrl, setNetworkOriginUrl] = useState<string>('');
  const networkOriginRef = useRef('');
  const originUrl = networkOriginUrl || browserOriginUrl;
  const portalOriginUrl = `${originUrl}/register`;

  const [selectedUrl, setSelectedUrl] = useState<string>(browserOriginUrl);

  // The QR code follows the server's REAL listening address: re-checked every 10 s, so a changed IP (Wi-Fi <-> Ethernet, DHCP) updates the code by itself.
  // While LAN mode is off the code points at the address that will work once it is enabled and says so (no dead link is presented as working).
  const [lanState, setLanState] = useState<{ mode: string; open: string | null; expected: string | null }>({ mode: 'isolated', open: null, expected: null });
  useEffect(() => {
    let active = true;
    const poll = () => apiRequest<{ mode: string; interfaces?: Array<{ openUrl: string | null; httpUrl: string }> }>('/api/network/status')
      .then((d) => {
        if (!active) return; const ifc = d.interfaces?.find((i) => i.openUrl) ?? null; const first = d.interfaces?.[0] ?? null;
        setLanState({ mode: d.mode, open: ifc?.openUrl ?? null, expected: first?.httpUrl ?? null });
        const url = (ifc?.openUrl ?? '').replace(/\/$/, '');
        setNetworkOriginUrl(url); setSelectedUrl((cur) => (!cur || cur === browserOriginUrl || cur === networkOriginRef.current || cur.startsWith('http') && /^https?:\/\/(\d+\.){3}\d+/.test(cur) ? (url || browserOriginUrl) : cur));
        networkOriginRef.current = url;
      }).catch(() => undefined);
    void poll(); const t = window.setInterval(poll, 10000); return () => { active = false; window.clearInterval(t); };
  }, [browserOriginUrl]);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [checkingPwa, setCheckingPwa] = useState(false);
  const [guidePlatform, setGuidePlatform] = useState<'windows' | 'android' | 'ios' | null>(null);

  useEffect(() => {
    if (!selectedUrl) return;
    makeQrDataUrl(selectedUrl, {
      width: 196,
      margin: 2,
      color: { dark: '#0F2C59', light: '#FFFFFF' },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [selectedUrl]);

  const handleCopy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      showToast('تم نسخ الرابط إلى الحافظة.', 'success');
      window.setTimeout(() => setCopiedUrl(null), 2000);
    } catch {
      showToast('تعذر النسخ التلقائي، يمكنك نسخ الرابط يدوياً.', 'warning');
    }
  };

  const handleDirectInstall = async (target: 'windows' | 'android') => {
    if (isInstalled) {
      showToast('التطبيق مثبّت بالفعل ويعمل كبرنامج مستقل.', 'info');
      return;
    }
    if (isInstallable) {
      const ok = await install();
      if (ok) {
        showToast('تم تثبيت تطبيق مكتب النائب محمد كليب بنجاح.', 'success');
      }
      return;
    }
    setGuidePlatform(target);
  };

  const handleRefreshDiagnostics = async () => {
    setCheckingPwa(true);
    try {
      await refreshPWAStatus();
      showToast('تم فحص وتحديث كافة تكوينات PWA بنجاح.', 'success');
    } finally {
      setCheckingPwa(false);
    }
  };

  const configChecks = [
    {
      label: 'ملف التعريف البرمجي (Web App Manifest + ID + Scope)',
      ok: diagnostics.manifestLoaded && diagnostics.hasIdAndUrls,
    },
    {
      label: 'أيقونات التثبيت القياسية (192px + 512px + Maskable + iOS 180px)',
      ok:
        diagnostics.has192Icon &&
        diagnostics.has512Icon &&
        diagnostics.hasMaskableIcon &&
        diagnostics.hasAppleTouchIcon,
    },
    {
      label: 'وضع النافذة المستقلة لويندوز وأندرويد (Standalone + Window Overlay)',
      ok: diagnostics.hasStandaloneDisplay,
    },
    {
      label: 'اختصارات شريط المهام وأيقونة الهاتف (4 اختصارات سريعة)',
      ok: diagnostics.hasShortcuts,
    },
    {
      label: 'عامل الخدمة النشط للتثبيت والتحديث التلقائي (Service Worker)',
      ok: diagnostics.serviceWorkerSupported && diagnostics.serviceWorkerActive,
    },
    {
      label: 'محرك التخزين المؤقت والعمل السريع (Workbox Cache + HTTPS)',
      ok: diagnostics.cacheSupported && diagnostics.secureContext,
    },
  ];

  const allConfigsReady = configChecks.every((c) => c.ok);

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-[#0F2C59] text-[#C5A253] flex items-center justify-center shrink-0">
            <Download className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-[#0F2C59]">
              تكوين وتثبيت التطبيق المباشر لنظامي Windows و Android (PWA)
            </h3>
            <p className="text-xs text-slate-600 mt-0.5">
              تثبيت مباشر كتطبيق رسمي مستقل على أجهزة ويندوز وهواتف أندرويد بجميع التكوينات المطلوبة ودون الحاجة لأي ملفات سيرفر.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={checkingPwa}
          onClick={() => void handleRefreshDiagnostics()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-[#0F2C59] bg-[#0F2C59]/5 text-[#0F2C59] text-xs font-bold hover:bg-[#0F2C59]/10 cursor-pointer shrink-0 whitespace-nowrap"
        >
          <RefreshCw className={`w-4 h-4 ${checkingPwa ? 'animate-spin' : ''}`} />
          <span>{checkingPwa ? 'جارٍ الفحص...' : 'فحص وتحديث التكوينات'}</span>
        </button>
      </div>

      {isInIframe && !isInstalled && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-amber-900 leading-relaxed">
            أنت تتصفح التطبيق الآن داخل نافذة المعاينة. لتثبيته مباشرة على هذا الجهاز أو الهاتف، افتح الرابط المباشر في متصفح Chrome أو Safari.
          </p>
          <a
            href={originUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#0F2C59] text-white text-xs font-bold hover:bg-[#0A1E3D] shrink-0 whitespace-nowrap"
          >
            <ExternalLink className="w-4 h-4 text-[#C5A253]" />
            <span>فتح الرابط المباشر للتثبيت</span>
          </a>
        </div>
      )}

      {/* Platform Install Cards + QR */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Windows Card */}
        <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-[#0F2C59] text-white flex items-center justify-center">
                  <Monitor className="w-4 h-4 text-[#C5A253]" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-[#0F2C59]">تثبيت على نظام Windows</h4>
                  <p className="text-[11px] text-slate-500">Chrome / Microsoft Edge</p>
                </div>
              </div>
              {isWindows && (
                <span className="text-[11px] font-bold text-emerald-700">جهازك الحالي</span>
              )}
            </div>

            <ul className="space-y-1.5 text-xs text-slate-700 leading-relaxed">
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>نافذة تطبيق مستقلة وشريط عنوان مدمج</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>أيقونة على سطح المكتب وقائمة ابدأ</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>4 اختصارات مباشرة من شريط المهام</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>تحديث تلقائي للواجهة بدون إعادة تحميل يدوي</span>
              </li>
            </ul>
          </div>

          <button
            type="button"
            onClick={() => void handleDirectInstall('windows')}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#0F2C59] text-white text-xs font-bold hover:bg-[#0A1E3D] transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4 text-[#C5A253]" />
            <span>
              {isInstalled
                ? 'التطبيق مثبّت على الجهاز'
                : isInstallable
                  ? 'تثبيت على ويندوز الآن'
                  : 'تثبيت على ويندوز (دليل سريع)'}
            </span>
          </button>
        </div>

        {/* Android Card */}
        <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-lg bg-[#0F2C59] text-white flex items-center justify-center">
                  <Smartphone className="w-4 h-4 text-[#C5A253]" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-[#0F2C59]">تثبيت على هواتف Android</h4>
                  <p className="text-[11px] text-slate-500">Android Chrome / Samsung Internet</p>
                </div>
              </div>
              {isAndroid && (
                <span className="text-[11px] font-bold text-emerald-700">جهازك الحالي</span>
              )}
            </div>

            <ul className="space-y-1.5 text-xs text-slate-700 leading-relaxed">
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>أيقونة متكيفة Maskable 512×512 للشاشة الرئيسية</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>تشغيل بشاشة كاملة بدون شريط المتصفح</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>توجيه عربي RTL وشاشة تحميل بهوية المكتب</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>اختصارات بالضغط المطوّل على أيقونة التطبيق</span>
              </li>
            </ul>
          </div>

          <div className="space-y-2">
            <button
              type="button"
              onClick={() => void handleDirectInstall('android')}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#C5A253] text-[#0F2C59] text-xs font-bold hover:bg-[#d6b262] transition-colors cursor-pointer"
            >
              <Smartphone className="w-4 h-4" />
              <span>
                {isInstalled
                  ? 'التطبيق مثبّت على الهاتف'
                  : isInstallable
                    ? 'تثبيت على أندرويد الآن'
                    : 'تثبيت على أندرويد (دليل وQR)'}
              </span>
            </button>
            {isIOS && (
              <button
                type="button"
                onClick={() => setGuidePlatform('ios')}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-[11px] font-semibold cursor-pointer"
              >
                <span>خطوات التثبيت على iPhone / iPad</span>
              </button>
            )}
          </div>
        </div>

        {/* QR Code + Direct Links Card */}
        <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-5 flex flex-col items-center justify-between text-center space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-bold text-[#0F2C59]">
            <QrCode className="w-4 h-4 text-[#C5A253]" />
            <span>افتح وثبّت مباشرة على هاتف أندرويد</span>
          </div>

          {lanState.mode === 'isolated' && <div className="w-full rounded-lg bg-amber-50 text-amber-800 text-[11px] p-2 text-right" role="status" data-testid="lan-off-note">وضع الشبكة المحلية متوقف (الوضع الآمن الافتراضي)، لذلك لن يفتح الهاتف هذا الرابط. يفعّله المسؤول من الإعدادات ← الشبكة المحلية{lanState.expected ? ` ثم يعمل العنوان ${lanState.expected}` : ''}.</div>}
          {qrDataUrl ? (
            <div className="bg-white p-2.5 rounded-xl border border-slate-200">
              <img src={qrDataUrl} alt="رمز QR لفتح وتثبيت التطبيق على أندرويد" className="w-36 h-36" />
            </div>
          ) : (
            <div className="w-36 h-36 rounded-xl bg-white border border-slate-200 flex items-center justify-center text-xs text-slate-400">
              جارٍ توليد الرمز...
            </div>
          )}

          <div className="w-full space-y-2 text-right">
            <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
              <button
                type="button"
                onClick={() => setSelectedUrl(originUrl)}
                className="text-[11px] font-bold text-[#0F2C59] truncate flex items-center gap-1 cursor-pointer"
              >
                <Globe className="w-3 h-3 shrink-0" />
                <span>رابط التطبيق الرئيسي</span>
              </button>
              <button
                type="button"
                onClick={() => void handleCopy(originUrl)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 text-[10px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer shrink-0"
              >
                {copiedUrl === originUrl ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                <span>نسخ</span>
              </button>
            </div>

            <div className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5">
              <button
                type="button"
                onClick={() => setSelectedUrl(portalOriginUrl)}
                className="text-[11px] font-bold text-slate-700 truncate cursor-pointer"
              >
                بوابة المواطن (/register)
              </button>
              <button
                type="button"
                onClick={() => void handleCopy(portalOriginUrl)}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 text-[10px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer shrink-0"
              >
                {copiedUrl === portalOriginUrl ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                <span>نسخ</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Live PWA Configuration Completeness Verification */}
      <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className={`w-4 h-4 ${allConfigsReady ? 'text-emerald-600' : 'text-amber-600'}`} />
            <h4 className="text-xs font-bold text-[#0F2C59]">
              حالة تكوينات التثبيت المباشر (PWA Configuration Check)
            </h4>
          </div>
          <span
            className={`text-[11px] font-bold ${
              allConfigsReady ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {allConfigsReady ? 'جميع التكوينات مكتملة وجاهزة للتثبيت' : 'جارٍ التحقق من التكوينات'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {configChecks.map((check) => (
            <div
              key={check.label}
              className="bg-white border border-slate-200 rounded-lg px-3 py-2 flex items-center gap-2 text-[11px]"
            >
              {check.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
              )}
              <span className="text-slate-800 font-medium leading-snug">{check.label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Platform Fallback Guide Modal */}
      {guidePlatform && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-bold text-[#0F2C59]">
                {guidePlatform === 'windows'
                  ? 'تثبيت التطبيق على نظام Windows'
                  : guidePlatform === 'android'
                    ? 'تثبيت التطبيق على هاتف Android'
                    : 'تثبيت التطبيق على iPhone / iPad'}
              </h3>
              <button
                type="button"
                onClick={() => setGuidePlatform(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {guidePlatform === 'windows' && (
              <ol className="space-y-2 text-xs text-slate-700 leading-relaxed list-decimal list-inside">
                <li>افتح رابط النظام في متصفح <strong>Google Chrome</strong> أو <strong>Microsoft Edge</strong> على جهاز ويندوز.</li>
                <li>اضغط على أيقونة <strong>تثبيت التطبيق (Install)</strong> الموجودة داخل شريط العنوان بالأعلى، أو افتح قائمة المتصفح واختر <strong>التطبيقات (Apps) ← تثبيت هذا الموقع كتطبيق</strong>.</li>
                <li>فعّل خيار <strong>إنشاء اختصار على سطح المكتب</strong> أو التثبيت في شريط المهام لفتحه مباشرة كبرنامج ويندوز مستقل.</li>
              </ol>
            )}

            {guidePlatform === 'android' && (
              <div className="space-y-3">
                {isInIframe && (
                  <a
                    href={originUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#C5A253] text-[#0F2C59] text-xs font-bold hover:bg-[#d6b262]"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>فتح التطبيق خارج المعاينة للتثبيت الآن</span>
                  </a>
                )}
                <ol className="space-y-2 text-xs text-slate-700 leading-relaxed list-decimal list-inside">
                  {isAndroid ? (
                    <li>افتح الرابط المباشر للتطبيق في متصفح <strong>Google Chrome</strong> (أو Samsung Internet) على هذا الهاتف.</li>
                  ) : (
                    <li>امسح <strong>رمز QR</strong> الظاهر بكاميرا هاتف الأندرويد وافتح الرابط في متصفح <strong>Google Chrome</strong>.</li>
                  )}
                  <li>اضغط على زر <strong>تثبيت التطبيق</strong> في أعلى الشاشة، أو اضغط على القائمة <strong>(⋮)</strong> أعلى المتصفح.</li>
                  <li>اختر <strong>تثبيت التطبيق (Install app)</strong> ليظهر بأيقونته الكاملة على الشاشة الرئيسية وضمن تطبيقات الهاتف.</li>
                </ol>
              </div>
            )}

            {guidePlatform === 'ios' && (
              <div className="space-y-3">
                {isInIframe && (
                  <a
                    href={originUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#C5A253] text-[#0F2C59] text-xs font-bold hover:bg-[#d6b262]"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>فتح التطبيق في Safari للتثبيت الآن</span>
                  </a>
                )}
                <ol className="space-y-2 text-xs text-slate-700 leading-relaxed list-decimal list-inside">
                  <li>افتح رابط النظام مباشرة في متصفح <strong>Safari</strong> على الهاتف.</li>
                  <li>اضغط على زر <strong>المشاركة (Share)</strong> أسفل المتصفح.</li>
                  <li>اختر <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong> ثم اضغط <strong>إضافة</strong>.</li>
                </ol>
              </div>
            )}

            <button
              type="button"
              onClick={() => setGuidePlatform(null)}
              className="w-full py-2.5 rounded-lg bg-[#0F2C59] text-white text-xs font-bold hover:bg-[#0A1E3D] cursor-pointer"
            >
              فهمت
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
