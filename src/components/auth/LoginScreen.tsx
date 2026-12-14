import { Building2, CheckCircle2, KeyRound, Lock, LogIn, Server, ShieldCheck, UserCheck, UserPlus } from 'lucide-react';
import React, { useState } from 'react';
import { ThemeToggle } from '../../context/ThemeContext';
import { useAuth } from '../../context/AuthContext';
import { getServerBaseUrl, setServerBaseUrl } from '../../lib/api';
import { Button, Field, Input, PasswordInput } from '../../ui';
import { COPYRIGHT_SHORT } from '../layout/AboutDialog';
import { PWAInstallButton } from '../common/PWAInstallButton';
import { ForgotPasswordModal } from './ForgotPasswordModal';

interface LoginScreenProps {
  onOpenCitizenPortal: () => void;
}

// small WebP copies of the same portrait / banner (160 px, 440 px, 960 px): the originals are 0.5-0.8 MB each and stay in use for letters and the citizen portal
const EMBLEM = '/assets/aistudio/emblem-160.webp';
const PORTRAIT = '/assets/aistudio/portrait-440.webp';

export function LoginScreen({ onOpenCitizenPortal }: LoginScreenProps) {
  const { loginWithCredentials, setupInitialAdmin, needsSetup, envPasscodeActive, authError, loading } = useAuth();
  const [bannerError, setBannerError] = useState(false);
  const [emblemError, setEmblemError] = useState(false);

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [fullName, setFullName] = useState('مدير المكتب');
  const [jobTitle, setJobTitle] = useState('مدير مكتب النائب محمد كليب');
  const [phone, setPhone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [totpNeeded, setTotpNeeded] = useState(false);
  const [totp, setTotp] = useState('');

  const [showServerConfig, setShowServerConfig] = useState(false);
  const [serverUrlInput, setServerUrlInput] = useState(() => getServerBaseUrl());
  const [serverCheckStatus, setServerCheckStatus] = useState<string | null>(null);
  const [checkingServer, setCheckingServer] = useState(false);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setLocalError(null);
    setSubmitting(true);
    try {
      await loginWithCredentials(username, password, totpNeeded ? totp : undefined);
    } catch (err) {
      if ((err as { code?: string }).code === 'totp_required') { setTotpNeeded(true); setLocalError('أدخل رمز المصادقة الثنائية من تطبيق المصادقة (أو رمز استرداد).'); }
      else { setLocalError(err instanceof Error ? err.message : 'تعذر تسجيل الدخول.'); if ((err as { code?: string }).code === 'totp_failed') setTotp(''); }
    } finally {
      setSubmitting(false);
    }
  };

  const handleTestAndSaveServer = async () => {
    const trimmed = serverUrlInput.trim().replace(/\/+$/, '');
    if (!trimmed) {
      setServerBaseUrl('');
      setServerCheckStatus('تمت إعادة تعيين الخادم إلى الوضع المحلي الافتراضي.');
      return;
    }
    setCheckingServer(true);
    setServerCheckStatus(null);
    try {
      const resp = await fetch(`${trimmed}/api/health`, { method: 'GET' });
      const data = (await resp.json().catch(() => ({}))) as { status?: string; version?: string };
      if (!resp.ok || data.status !== 'ok') throw new Error('الخادم لم يُرجع استجابة صالحة.');
      setServerBaseUrl(trimmed);
      setServerUrlInput(trimmed);
      setServerCheckStatus(`تم الاتصال وحفظ رابط الخادم (${data.version || 'POMS V4'}) بنجاح.`);
    } catch {
      setServerCheckStatus('تعذر الوصول إلى رابط الخادم. تأكد من العنوان والشبكة.');
    } finally {
      setCheckingServer(false);
    }
  };

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setLocalError(null);
    setSubmitting(true);
    try {
      await setupInitialAdmin({ username, password, fullName, jobTitle, phone });
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'تعذر إعداد حساب مدير المكتب.');
    } finally {
      setSubmitting(false);
    }
  };

  const activeError = localError || authError;

  return (
    <div className="min-h-dvh bg-ui-bg text-ui-text lg:flex">
      <ThemeToggle className="fixed bottom-4 end-4 z-40" />

      {/* Brand panel: always navy (identity), compact on phones */}
      <aside aria-label="مكتب النائب محمد كليب" className="relative flex flex-col justify-between gap-6 overflow-hidden bg-ui-side-bg px-6 py-6 text-white lg:w-7/12 lg:gap-0 lg:p-14">
        {!bannerError && (
          <img src="/src/assets/images/office_portal_banner_960.webp" alt="" aria-hidden="true" referrerPolicy="no-referrer" decoding="async" fetchPriority="low" onError={() => setBannerError(true)} className="absolute inset-0 size-full object-cover opacity-20" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-ui-side-bg via-ui-side-bg/80 to-ui-side-bg/60" aria-hidden="true" />

        <div className="relative z-10 flex items-center gap-4">
          {!emblemError ? (
            <img src={EMBLEM} alt="النائب محمد كليب" onError={() => setEmblemError(true)} className="size-14 rounded-ui-md border-2 border-ui-accent object-cover object-top shadow-ui-2" />
          ) : (
            <div className="flex size-14 items-center justify-center rounded-ui-md border border-ui-accent/50 bg-white/10"><Building2 className="size-7 text-ui-accent" aria-hidden="true" /></div>
          )}
          <div>
            <p className="text-xs font-semibold tracking-wide text-ui-side-gold">جمهورية مصر العربية · الأمانة الفنية · POMS V4</p>
            <p className="text-xl font-bold text-white lg:text-2xl">مكتب النائب محمد كليب</p>
          </div>
        </div>

        <div className="relative z-10 mx-auto hidden max-w-lg flex-col items-center text-center lg:flex">
          {!emblemError && (
            <div className="mb-6">
              <img src={PORTRAIT} alt="صورة النائب محمد كليب" loading="lazy" decoding="async" className="mx-auto h-60 w-52 rounded-ui-lg border-2 border-ui-accent object-cover object-top shadow-ui-2" />
              <p className="mt-3 text-sm font-bold tracking-wide text-ui-side-gold">السيد النائب محمد كليب</p>
            </div>
          )}
          <h2 className="text-3xl font-extrabold leading-snug text-white">نظام الإدارة الرقمية المؤسسي لمكتب النائب محمد كليب</h2>
          <p className="mt-2 text-xs text-ui-side-text">منظومة مركزية موحدة (POMS V4) · قاعدة بيانات PostgreSQL وأمان متعدد الطبقات</p>
        </div>
        <p className="relative z-10 text-sm font-bold leading-snug text-white lg:hidden">نظام الإدارة الرقمية المؤسسي · POMS V4</p>

        <div className="relative z-10 hidden items-center justify-end lg:flex">
          <button type="button" onClick={onOpenCitizenPortal} className="ui-focus ui-motion inline-flex items-center gap-2 rounded-ui-sm border border-ui-accent/50 bg-white/10 px-4 py-2 text-xs font-semibold text-ui-side-gold hover:bg-white/15 hover:text-white">
            <UserPlus className="size-4" aria-hidden="true" />
            <span>بوابة التسجيل الذاتي للمواطنين</span>
          </button>
        </div>
      </aside>

      {/* Sign-in / first-run setup */}
      <main className="flex items-center justify-center p-4 sm:p-8 lg:w-5/12 lg:p-12">
        <div className="w-full max-w-md rounded-ui-lg border border-ui-border bg-ui-surface p-6 shadow-ui-1 sm:p-8">
          <div className="mb-6 flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex size-11 shrink-0 items-center justify-center rounded-ui-sm bg-ui-brand-soft text-ui-link">
                {needsSetup ? <KeyRound className="size-5" aria-hidden="true" /> : <Lock className="size-5" aria-hidden="true" />}
              </div>
              <div>
                <h1 className="text-xl font-bold text-ui-text">{needsSetup ? 'إعداد حساب مدير النظام الأول' : 'تسجيل دخول الموظفين'}</h1>
                <p className="mt-0.5 text-xs text-ui-muted">{needsSetup ? 'التشغيل الأول: أنشئ اسم المستخدم وكلمة المرور لمدير النظام' : 'أدخل اسم المستخدم وكلمة المرور'}</p>
              </div>
            </div>
          </div>

          {envPasscodeActive && !needsSetup && (
            <div className="mb-5 rounded-ui-sm border border-ui-border bg-ui-info-soft p-3.5 text-xs leading-6 text-ui-info">
              <p className="mb-1 font-bold">بيانات دخول مدير النظام المفعّلة:</p>
              <p>اسم المستخدم: <span dir="ltr" className="font-mono-num rounded border border-ui-border bg-ui-surface px-1.5 py-0.5 font-bold">admin</span></p>
              <p className="mt-1">كلمة المرور: قيمة <span dir="ltr" className="font-mono-num font-bold">ADMIN_PASSCODE</span> المسجلة في إعدادات البيئة.</p>
            </div>
          )}

          {activeError && (
            <div role="alert" className="mb-5 rounded-ui-sm border border-ui-danger/30 bg-ui-danger-soft p-3.5 text-xs leading-6 text-ui-danger">
              <p className="mb-0.5 font-bold">تنبيه</p>
              <p>{activeError}</p>
            </div>
          )}

          {needsSetup ? (
            <form onSubmit={handleSetupSubmit} className="space-y-4">
              <Field label="الاسم الكامل للمدير" required>{(p) => <Input {...p} type="text" required value={fullName} onChange={(e) => setFullName(e.target.value)} />}</Field>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="المسمى الوظيفي" required>{(p) => <Input {...p} type="text" required value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />}</Field>
                <Field label="رقم الهاتف">{(p) => <Input {...p} type="tel" inputMode="numeric" dir="ltr" className="font-mono-num text-start" value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))} placeholder="01012345678" />}</Field>
              </div>
              <Field label="اسم المستخدم" required>{(p) => <Input {...p} type="text" dir="auto" required autoComplete="username" className="font-mono-num" value={username} onChange={(e) => setUsername(e.target.value.replace(/\s+/g, ''))} placeholder="مثال: admin" />}</Field>
              <Field label="كلمة المرور (6 أحرف على الأقل)" required>{(p) => <PasswordInput {...p} required minLength={6} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••" />}</Field>
              <Button type="submit" size="lg" className="w-full" loading={submitting} disabled={loading} icon={<UserCheck className="size-4" />}>
                {submitting ? 'جارٍ تفعيل الحساب...' : 'تفعيل حساب مدير النظام والدخول'}
              </Button>
            </form>
          ) : (
            <div className="space-y-3">
              <form onSubmit={handleLoginSubmit} className="space-y-4">
                <Field label="اسم المستخدم" required>{(p) => <Input {...p} type="text" dir="auto" required autoComplete="username" className="font-mono-num" value={username} onChange={(e) => setUsername(e.target.value.replace(/\s+/g, ''))} placeholder="مثال: admin" />}</Field>
                <Field label="كلمة المرور" required>{(p) => <PasswordInput {...p} required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />}</Field>
                {totpNeeded && (
                  <Field label="رمز المصادقة الثنائية" required>
                    {(p) => <Input {...p} type="text" inputMode="numeric" dir="ltr" autoComplete="one-time-code" autoFocus required data-testid="login-totp" aria-label="رمز المصادقة الثنائية" className="text-center font-mono-num tracking-widest" value={totp} onChange={(e) => setTotp(e.target.value.trim())} placeholder="000000" />}
                  </Field>
                )}
                <Button type="submit" size="lg" className="w-full" loading={submitting} disabled={loading} icon={<LogIn className="size-4" />}>
                  {submitting ? 'جارٍ التحقق من البيانات...' : 'دخول إلى المنظومة'}
                </Button>
                <div className="text-center">
                  <Button variant="ghost" size="sm" onClick={() => setShowForgotPassword(true)}>نسيت كلمة المرور؟</Button>
                </div>
              </form>
              {showForgotPassword && <ForgotPasswordModal initialUsername={username} onClose={() => setShowForgotPassword(false)} />}
            </div>
          )}

          <div className="flex items-center gap-3 py-4 text-xs text-ui-muted" role="separator" aria-label="خدمات المواطنين">
            <span className="h-px flex-1 bg-ui-border" aria-hidden="true" />
            <span>خدمات المواطنين</span>
            <span className="h-px flex-1 bg-ui-border" aria-hidden="true" />
          </div>

          <button type="button" onClick={onOpenCitizenPortal} className="ui-focus ui-motion flex h-12 w-full items-center justify-center gap-2.5 rounded-ui-sm border border-ui-accent bg-ui-warn-soft px-5 text-sm font-semibold text-ui-text hover:opacity-90">
            <UserPlus className="size-4" aria-hidden="true" />
            <span>بوابة تسجيل طلب مواطن جديد</span>
          </button>

          {/* Central server address for desktop / phone clients */}
          <div className="mt-4 border-t border-ui-border pt-3">
            <button type="button" onClick={() => setShowServerConfig((v) => !v)} aria-expanded={showServerConfig} aria-controls="server-config"
              className="ui-focus flex w-full items-center justify-between rounded-ui-sm px-1 py-1 text-sm font-semibold text-ui-muted hover:text-ui-text">
              <span className="inline-flex items-center gap-1.5"><Server className="size-3.5" aria-hidden="true" /><span>إعداد رابط الخادم المركزي</span></span>
              <span>{showServerConfig ? 'إخفاء' : 'تعديل'}</span>
            </button>
            {showServerConfig && (
              <div id="server-config" className="mt-3 space-y-2.5 rounded-ui-sm border border-ui-border bg-ui-surface-2 p-3">
                <Field label="عنوان الخادم المركزي" hint="اتركه فارغًا عند التشغيل من المتصفح المباشر">
                  {(p) => (
                    <div className="flex gap-2">
                      <Input {...p} type="url" dir="ltr" className="flex-1 font-mono-num text-start text-xs" value={serverUrlInput} onChange={(e) => setServerUrlInput(e.target.value)} placeholder="https://poms.example.org" />
                      <Button size="md" loading={checkingServer} onClick={() => void handleTestAndSaveServer()} className="shrink-0">{checkingServer ? 'فحص...' : 'حفظ وفحص'}</Button>
                    </div>
                  )}
                </Field>
                {serverCheckStatus && (
                  <p role="status" className="flex items-center gap-1 text-sm font-medium text-ui-link"><CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" /><span>{serverCheckStatus}</span></p>
                )}
              </div>
            )}
          </div>

          <div className="mt-4 flex items-start gap-2.5 border-t border-ui-border pt-4 text-xs leading-6 text-ui-muted">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-ui-link" aria-hidden="true" />
            <span>يقيس النظام نشاط التطبيق والخمول بصورة تقديرية أثناء الاستخدام، دون تسجيل محتوى الكتابة أو مراقبة التطبيقات الأخرى. تُحفظ العمليات في سجل التدقيق المحلي.</span>
          </div>
          <div className="mt-4 flex flex-col items-center gap-3 border-t border-ui-border pt-3 text-center text-sm text-ui-muted"><PWAInstallButton compact /><span>{COPYRIGHT_SHORT}</span></div>
        </div>
      </main>
    </div>
  );
}
