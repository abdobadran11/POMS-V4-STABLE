import { useTheme } from '../../context/ThemeContext';
import React, { useEffect, useState } from 'react';
import { Drawer as UiDrawer, PageHeader, Tabs as UiTabs } from '../../ui';
import { apiRequest } from '../../lib/api';
import { useToast } from '../../context/ToastContext';
import './c360.css';
import { numLocale } from '../../lib/locale';

export const api = <T,>(path: string, method = 'GET', body?: unknown) => apiRequest<T>(path, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'تعذر تنفيذ العملية');
/** Page shell: RTL, shared light/dark theme, phone friendly. */
export function Shell({ title, actions, info, children }: { title: string; actions?: React.ReactNode; info?: React.ReactNode; children: React.ReactNode }) {
  const { dark } = useTheme(); // the single system toggle lives in the top bar (ErpShell); sections do not repeat it
  return (
    <div className="c3" dir="rtl" data-theme={dark ? 'dark' : 'light'}>
      <PageHeader title={title} actions={actions} info={info} />
      {children}
    </div>
  );
}
export function Tabs<T extends string>({ tabs, value, onChange, label = 'الأقسام' }: { tabs: [T, string][]; value: T; onChange: (v: T) => void; label?: string }) {
  return <UiTabs<T> label={label} items={tabs.map(([k, l]) => ({ id: k, label: l, testId: `tab-${k}` }))} value={value} onChange={onChange} className="mb-3" />;
}
/** Side panel: the shared src/ui Drawer (native <dialog>: focus trap, Escape, named), with the c3 look inside. */
export function Drawer({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const { dark } = useTheme();
  return (
    <UiDrawer open onClose={onClose} title={title} testId="drawer" className="w-[min(100%,34rem)]">
      <div className="c3" dir="rtl" data-theme={dark ? 'dark' : 'light'} style={{ padding: 0, background: 'transparent' }}>{children}</div>
    </UiDrawer>
  );
}
export function useLoad<T>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null); const [err, setErr] = useState(''); const [tick, setTick] = useState(0);
  useEffect(() => { if (!path) return; let on = true; setErr(''); api<T>(path).then((d) => { if (on) setData(d); }).catch((e) => { if (on) setErr(errMsg(e)); }); return () => { on = false; }; /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [path, tick, ...deps]);
  return { data, err, reload: () => setTick((t) => t + 1), setData };
}
export const useNotify = () => { const { showToast } = useToast(); return { ok: (m: string) => showToast(m, 'success'), bad: (e: unknown) => showToast(errMsg(e), 'error') }; };
export const VER: Record<string, [string, string]> = { verified: ['مؤكدة', 'ok'], needs_review: ['تحتاج مراجعة', 'warn'], conflict: ['معلومات متعارضة', 'bad'], unverified: ['غير مؤكدة', ''] };
export const dt = (v?: string | null) => (v ? new Date(v).toLocaleDateString(numLocale()) : '—');
export const dtt = (v?: string | null) => (v ? new Date(v).toLocaleString(numLocale()) : '—');
export const download = async (path: string, name: string, method = 'GET', body?: unknown) => {
  const { getMemoryAuthToken, resolveApiUrl } = await import('../../lib/api'); const t = getMemoryAuthToken(); const r = await fetch(resolveApiUrl(path), { method, credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(t ? { Authorization: `Bearer ${t}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'تعذر التصدير'); const u = URL.createObjectURL(await r.blob()); const a = document.createElement('a'); a.href = u; a.download = name; a.click(); URL.revokeObjectURL(u);
};
