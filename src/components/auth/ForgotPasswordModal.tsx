import React, { useState } from 'react';
import { CheckCircle2, KeyRound, Send, X } from 'lucide-react';
import { apiRequest } from '../../lib/api';

interface ForgotPasswordModalProps {
  initialUsername?: string;
  onClose: () => void;
}

type Mode = 'employee' | 'admin';

export function ForgotPasswordModal({ initialUsername = '', onClose }: ForgotPasswordModalProps) {
  const [mode, setMode] = useState<Mode>('employee');
  const [username, setUsername] = useState(initialUsername);
  const [recoveryKey, setRecoveryKey] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneMessage, setDoneMessage] = useState<string | null>(null);

  const switchMode = (next: Mode) => {
    setMode(next);
    setError(null);
    setDoneMessage(null);
  };

  const handleEmployeeRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ username }),
      });
      setDoneMessage(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إرسال الطلب.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminRecover = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 8) {
      setError('كلمة المرور الجديدة يجب أن لا تقل عن 8 أحرف.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('كلمتا المرور غير متطابقتين.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/recover-with-key', {
        method: 'POST',
        body: JSON.stringify({ username, recoveryKey, newPassword }),
      });
      setDoneMessage(res.message);
      setRecoveryKey('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر استرداد الحساب.');
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    'w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm focus:border-[#0F2C59] focus:outline-none';

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4 overflow-y-auto" dir="rtl">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md p-6 space-y-4 text-right">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-[#0F2C59]">نسيت كلمة المرور</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded hover:bg-slate-100 text-slate-500 cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1 bg-slate-100 rounded-lg p-1 text-xs font-semibold">
          <button
            type="button"
            onClick={() => switchMode('employee')}
            className={`py-2 rounded-md cursor-pointer ${mode === 'employee' ? 'bg-white text-[#0F2C59] shadow-sm' : 'text-slate-600'}`}
          >
            أنا موظف
          </button>
          <button
            type="button"
            onClick={() => switchMode('admin')}
            className={`py-2 rounded-md cursor-pointer ${mode === 'admin' ? 'bg-white text-[#0F2C59] shadow-sm' : 'text-slate-600'}`}
          >
            أنا مدير النظام
          </button>
        </div>

        {doneMessage ? (
          <div className="space-y-4">
            <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">
              <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
              <p>{doneMessage}</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full px-4 py-2.5 rounded-lg bg-[#0F2C59] text-white text-sm font-semibold cursor-pointer"
            >
              العودة لتسجيل الدخول
            </button>
          </div>
        ) : mode === 'employee' ? (
          <form onSubmit={handleEmployeeRequest} className="space-y-3">
            <p className="text-xs text-slate-600 leading-6">
              اكتب اسم المستخدم الخاص بك، وسيصل لمدير النظام تنبيه ليعيد تعيين كلمة المرور. بعدها تواصل معه لاستلام كلمة
              المرور الجديدة.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">اسم المستخدم</label>
              <input
                type="text"
                dir="auto"
                required
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value.replace(/\s+/g, ''))}
                className={`${inputClass} font-mono-num`}
              />
            </div>
            {error && <p className="text-xs text-red-700">{error}</p>}
            <button
              type="submit"
              disabled={submitting}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#0F2C59] text-white text-sm font-semibold disabled:opacity-60 cursor-pointer"
            >
              <Send className="w-4 h-4" />
              {submitting ? 'جارٍ الإرسال...' : 'إبلاغ مدير النظام'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleAdminRecover} className="space-y-3">
            <p className="text-xs text-slate-600 leading-6">
              استخدم «مفتاح الاسترداد» الذي أنشأته من الإعدادات وحفظته مطبوعاً. المفتاح يُستخدم مرة واحدة فقط.
            </p>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">اسم المستخدم</label>
              <input
                type="text"
                dir="auto"
                required
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value.replace(/\s+/g, ''))}
                className={`${inputClass} font-mono-num`}
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">مفتاح الاسترداد</label>
              <input
                type="text"
                dir="ltr"
                required
                autoComplete="off"
                spellCheck={false}
                value={recoveryKey}
                onChange={(e) => setRecoveryKey(e.target.value.toUpperCase())}
                placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
                className={`${inputClass} font-mono-num text-left tracking-wider`}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">كلمة المرور الجديدة</label>
                <input
                  type="password"
                  dir="ltr"
                  required
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className={`${inputClass} text-left`}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">تأكيد كلمة المرور</label>
                <input
                  type="password"
                  dir="ltr"
                  required
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className={`${inputClass} text-left`}
                />
              </div>
            </div>
            {error && <p className="text-xs text-red-700">{error}</p>}
            <button
              type="submit"
              disabled={submitting}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#0F2C59] text-white text-sm font-semibold disabled:opacity-60 cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              {submitting ? 'جارٍ التحقق...' : 'تعيين كلمة المرور الجديدة'}
            </button>
            <p className="text-[11px] text-slate-500 leading-5">
              ضاع المفتاح أيضاً؟ من جهاز السيرفر نفسه افتح «لوحة التحكم» من قائمة ابدأ واختر R (Reset administrator
              password) لإنشاء كلمة مرور مؤقتة.
            </p>
          </form>
        )}
      </div>
    </div>
  );
}
