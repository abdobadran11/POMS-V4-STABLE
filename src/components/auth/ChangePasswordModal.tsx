import React, { useState } from 'react';
import { KeyRound, X } from 'lucide-react';
import { useToast } from '../../context/ToastContext';
import { apiRequest } from '../../lib/api';

interface ChangePasswordModalProps {
  onClose: () => void;
}

export function ChangePasswordModal({ onClose }: ChangePasswordModalProps) {
  const { showToast } = useToast();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (newPassword.length < 8) {
      setError('كلمة المرور الجديدة يجب أن لا تقل عن 8 أحرف.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('كلمتا المرور الجديدتان غير متطابقتين.');
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      showToast('تم تغيير كلمة المرور. تم تسجيل الخروج من الأجهزة الأخرى.', 'success');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تغيير كلمة المرور.');
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass =
    'w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-left focus:border-[#0F2C59] focus:outline-none';

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4" dir="rtl">
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-slate-200 rounded-xl w-full max-w-sm p-6 space-y-3 text-right text-slate-900"
      >
        <div className="flex items-center justify-between pb-1">
          <h3 className="text-base font-bold text-[#0F2C59]">تغيير كلمة المرور</h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded hover:bg-slate-100 text-slate-500 cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">كلمة المرور الحالية</label>
          <input
            type="password"
            dir="ltr"
            required
            autoComplete="current-password"
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
            className={inputClass}
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">كلمة المرور الجديدة (8 أحرف على الأقل)</label>
          <input
            type="password"
            dir="ltr"
            required
            autoComplete="new-password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className={inputClass}
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1.5">تأكيد كلمة المرور الجديدة</label>
          <input
            type="password"
            dir="ltr"
            required
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className={inputClass}
          />
        </div>
        {error && <p className="text-xs text-red-700">{error}</p>}
        <button
          type="submit"
          disabled={submitting}
          className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-[#0F2C59] text-white text-sm font-semibold disabled:opacity-60 cursor-pointer"
        >
          <KeyRound className="w-4 h-4" />
          {submitting ? 'جارٍ الحفظ...' : 'حفظ كلمة المرور الجديدة'}
        </button>
      </form>
    </div>
  );
}
