import React, { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, isAndroid, isInIframe, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copied, setCopied] = useState(false);

  if (isInstalled) {
    return null;
  }

  const directUrl = typeof window !== 'undefined' ? window.location.origin : '/';

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(directUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`inline-flex items-center gap-1.5 rounded-lg bg-[#C5A253] text-[#0F2C59] font-bold hover:bg-[#d6b262] transition cursor-pointer whitespace-nowrap ${
          compact ? 'px-2.5 py-1.5 text-xs' : 'px-3.5 py-2 text-xs'
        }`}
        title="تثبيت النظام كتطبيق على الهاتف أو الكمبيوتر"
      >
        <Download className="w-3.5 h-3.5" />
        <span>تثبيت التطبيق</span>
      </button>
    );
  }

  const isMobile = isIOS || isAndroid;

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className={`inline-flex items-center gap-1.5 rounded-lg border border-[#C5A253] bg-[#C5A253]/15 text-[#0F2C59] font-bold hover:bg-[#C5A253]/25 transition cursor-pointer whitespace-nowrap ${
          compact ? 'px-2.5 py-1.5 text-xs' : 'px-3.5 py-2 text-xs'
        }`}
        title={isMobile ? 'تثبيت التطبيق على هذا الهاتف' : 'تثبيت النظام كتطبيق على الجهاز'}
      >
        {isMobile ? <Smartphone className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
        <span>{isIOS ? 'تثبيت على iPhone' : isAndroid ? 'تثبيت على الهاتف' : 'تثبيت التطبيق'}</span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl border border-slate-200 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-bold text-[#0F2C59]">
                {isIOS
                  ? 'تثبيت التطبيق على iPhone / iPad'
                  : isAndroid
                    ? 'تثبيت التطبيق على هذا الهاتف (Android)'
                    : 'تثبيت التطبيق على الجهاز'}
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isInIframe && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-2.5 leading-relaxed">
                <p>
                  المتصفح يمنع تثبيت التطبيقات من داخل نافذة المعاينة. افتح الرابط المباشر في متصفح الهاتف ثم اختر التثبيت:
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={directUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#0F2C59] text-white text-xs font-bold hover:bg-[#0A1E3D]"
                  >
                    <ExternalLink className="w-3.5 h-3.5 text-[#C5A253]" />
                    <span>فتح التطبيق مباشرة للتثبيت</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleCopyUrl()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold hover:bg-slate-50 cursor-pointer"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? 'تم النسخ' : 'نسخ الرابط'}</span>
                  </button>
                </div>
              </div>
            )}

            {isIOS ? (
              <ol className="space-y-2 text-xs text-slate-700 leading-relaxed list-decimal list-inside">
                <li>تأكد من فتح الرابط مباشرة في متصفح <strong>Safari</strong> على الهاتف.</li>
                <li>اضغط على زر <strong>المشاركة (Share)</strong> أسفل المتصفح.</li>
                <li>مرر للأسفل واختر <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong> ثم <strong>إضافة</strong>.</li>
              </ol>
            ) : isAndroid ? (
              <ol className="space-y-2 text-xs text-slate-700 leading-relaxed list-decimal list-inside">
                <li>افتح الرابط المباشر في متصفح <strong>Google Chrome</strong> (أو Samsung Internet) على هاتفك.</li>
                <li>اضغط على زر <strong>تثبيت التطبيق</strong> إذا ظهر، أو افتح قائمة المتصفح <strong>(⋮)</strong> أعلى الشاشة.</li>
                <li>اختر <strong>تثبيت التطبيق (Install app)</strong> أو <strong>الإضافة إلى الشاشة الرئيسية</strong> ليظهر بأيقونته الكاملة.</li>
              </ol>
            ) : (
              <ol className="space-y-2 text-xs text-slate-700 leading-relaxed list-decimal list-inside">
                <li>افتح الرابط المباشر في متصفح <strong>Google Chrome</strong> أو <strong>Microsoft Edge</strong>.</li>
                <li>اضغط على أيقونة <strong>تثبيت التطبيق</strong> في شريط العنوان بالأعلى، أو من القائمة <strong>التطبيقات ← تثبيت هذا الموقع كتطبيق</strong>.</li>
              </ol>
            )}

            {!isInIframe && (
              <div className="flex items-center justify-between gap-2 bg-[#F5F7FA] border border-slate-200 rounded-lg px-3 py-2">
                <span dir="ltr" className="text-[11px] font-mono-num text-slate-600 truncate">
                  {directUrl}
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyUrl()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer shrink-0"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                  <span>{copied ? 'تم النسخ' : 'نسخ'}</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full rounded-lg bg-[#0F2C59] py-2.5 text-xs font-bold text-white hover:bg-[#0A1E3D] cursor-pointer"
            >
              حسناً
            </button>
          </div>
        </div>
      )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-bold text-white shadow-lg no-print">
      <WifiOff className="w-4 h-4" />
      <span>لا يوجد اتصال بالشبكة — تحقق من اتصال الهاتف أو الخادم</span>
    </div>
  );
};
