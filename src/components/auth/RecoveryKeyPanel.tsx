import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, KeyRound, Printer, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiRequest } from '../../lib/api';
import { formatDateTimeDMY } from '../../utils/formatters';

interface RecoveryKeyStatus {
  hasKey: boolean;
  createdAt: string | null;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function RecoveryKeyPanel() {
  const { employee } = useAuth();
  const { showToast } = useToast();
  const [status, setStatus] = useState<RecoveryKeyStatus | null>(null);
  const [askPassword, setAskPassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [newKey, setNewKey] = useState<string | null>(null);
  const [savedConfirmed, setSavedConfirmed] = useState(false);

  const loadStatus = async () => {
    try {
      setStatus(await apiRequest<RecoveryKeyStatus>('/api/auth/recovery-key'));
    } catch {
      setStatus(null);
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setGenerating(true);
    try {
      const res = await apiRequest<{ recoveryKey: string; createdAt: string }>('/api/auth/recovery-key', {
        method: 'POST',
        body: JSON.stringify({ currentPassword }),
      });
      setNewKey(res.recoveryKey);
      setSavedConfirmed(false);
      setAskPassword(false);
      setCurrentPassword('');
      setStatus({ hasKey: true, createdAt: res.createdAt });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إنشاء المفتاح.');
    } finally {
      setGenerating(false);
    }
  };

  const copyKey = async () => {
    if (!newKey) return;
    try {
      await navigator.clipboard.writeText(newKey);
      showToast('تم نسخ مفتاح الاسترداد.', 'success');
    } catch {
      showToast('تعذر النسخ التلقائي، اكتب المفتاح يدوياً.', 'warning');
    }
  };

  const printKey = () => {
    if (!newKey || !employee) return;
    const win = window.open('', '_blank', 'width=720,height=560');
    if (!win) {
      showToast('المتصفح منع نافذة الطباعة. اسمح بالنوافذ المنبثقة ثم حاول مرة أخرى.', 'warning');
      return;
    }
    win.document.write(`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>مفتاح استرداد POMS</title>
<style>body{font-family:Tahoma,Arial,sans-serif;padding:40px;color:#0f172a}h1{font-size:20px}
.key{font-family:Consolas,monospace;font-size:26px;letter-spacing:2px;direction:ltr;border:2px dashed #0f2c59;padding:18px;text-align:center;margin:24px 0}
p{line-height:1.9}</style></head><body>
<h1>مفتاح استرداد حساب مدير النظام - POMS V4</h1>
<p>اسم المستخدم: <b>${escapeHtml(employee.username)}</b><br>تاريخ الإنشاء: ${escapeHtml(formatDateTimeDMY(new Date()))}</p>
<div class="key">${escapeHtml(newKey)}</div>
<p>احفظ هذه الورقة في مكان آمن ومغلق. عند نسيان كلمة المرور: شاشة الدخول ← «نسيت كلمة المرور؟» ← «أنا مدير النظام».
المفتاح يُستخدم مرة واحدة، وأي مفتاح جديد يلغي هذا المفتاح.</p>
</body></html>`);
    win.document.close();
    win.focus();
    win.print();
  };

  return (
    <div className="bg-ui-surface border border-ui-border rounded-ui-md p-6 space-y-4">
      <div className="flex items-center gap-2 border-b border-ui-border pb-3">
        <ShieldCheck className="w-5 h-5 text-ui-link" />
        <div>
          <h2 className="text-base font-bold text-ui-link">مفتاح استرداد حساب المدير</h2>
          <p className="text-[11px] text-ui-muted mt-0.5">
            يتيح لك تعيين كلمة مرور جديدة من شاشة الدخول إذا نسيتها، بدون الحاجة للإنترنت.
          </p>
        </div>
      </div>

      {newKey ? (
        <div className="space-y-3">
          <div className="flex items-start gap-2 rounded-ui-sm border border-ui-warn bg-ui-warn-soft p-3 text-xs text-ui-warn">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <p>هذا المفتاح يظهر الآن فقط ولن يظهر مرة أخرى. اطبعه أو اكتبه واحفظه في مكان آمن خارج الجهاز.</p>
          </div>
          <div
            className="font-mono-num text-xl tracking-widest text-center border-2 border-dashed border-ui-brand rounded-ui-sm py-4 select-all"
            dir="ltr"
          >
            {newKey}
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={printKey}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-ui-sm bg-ui-brand text-ui-on-brand text-xs font-bold cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              طباعة المفتاح
            </button>
            <button
              type="button"
              onClick={() => void copyKey()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-ui-sm border border-ui-border-strong text-ui-text text-xs font-bold cursor-pointer"
            >
              <Copy className="w-4 h-4" />
              نسخ
            </button>
          </div>
          <label className="flex items-center gap-2 text-xs text-ui-text">
            <input type="checkbox" checked={savedConfirmed} onChange={(e) => setSavedConfirmed(e.target.checked)} />
            حفظت المفتاح في مكان آمن
          </label>
          <button
            type="button"
            disabled={!savedConfirmed}
            onClick={() => setNewKey(null)}
            className="px-4 py-2 rounded-ui-sm bg-emerald-600 text-ui-on-brand text-xs font-bold disabled:opacity-50 cursor-pointer"
          >
            تم، إخفاء المفتاح
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {status?.hasKey ? (
            <p className="flex items-center gap-2 text-sm text-ui-success">
              <CheckCircle2 className="w-4 h-4" />
              يوجد مفتاح استرداد فعّال، أُنشئ في {status.createdAt ? formatDateTimeDMY(status.createdAt) : '—'}.
            </p>
          ) : (
            <p className="flex items-center gap-2 text-sm text-ui-warn">
              <AlertTriangle className="w-4 h-4" />
              لا يوجد مفتاح استرداد بعد. أنشئ واحداً الآن حتى لا تفقد الوصول لحسابك.
            </p>
          )}

          {askPassword ? (
            <form onSubmit={handleGenerate} className="flex flex-col sm:flex-row sm:items-end gap-2">
              <div className="flex-1">
                <label className="block text-xs font-semibold text-ui-text mb-1">
                  أدخل كلمة المرور الحالية للتأكيد
                </label>
                <input
                  type="password"
                  dir="ltr"
                  required
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full rounded-ui-sm border border-ui-border-strong px-3 py-2 text-sm text-left"
                />
              </div>
              <button
                type="submit"
                disabled={generating}
                className="px-4 py-2 rounded-ui-sm bg-ui-brand text-ui-on-brand text-xs font-bold disabled:opacity-60 cursor-pointer"
              >
                {generating ? 'جارٍ الإنشاء...' : 'تأكيد وإنشاء'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setAskPassword(false);
                  setError(null);
                }}
                className="px-3 py-2 rounded-ui-sm border border-ui-border-strong text-xs cursor-pointer"
              >
                إلغاء
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => setAskPassword(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-ui-sm bg-ui-brand text-ui-on-brand text-xs font-bold cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              {status?.hasKey ? 'إنشاء مفتاح جديد (يلغي القديم)' : 'إنشاء مفتاح استرداد'}
            </button>
          )}
          {error && <p className="text-xs text-ui-danger">{error}</p>}
        </div>
      )}
    </div>
  );
}
