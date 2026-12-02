import React, { useEffect, useState } from 'react';
import { X, Moon, Sun } from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { useToast } from '../../context/ToastContext';
import './c360.css';

export const api = <T,>(path: string, method = 'GET', body?: unknown) => apiRequest<T>(path, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'تعذر تنفيذ العملية');
const lsGet = (k: string) => { try { return window.localStorage.getItem(k); } catch { return null; } };
/** Page shell: RTL, scoped light/dark theme (remembered), phone friendly. */
export function Shell({ title, actions, children }: { title: string; actions?: React.ReactNode; children: React.ReactNode }) {
  const [dark, setDark] = useState(() => lsGet('poms_c3_dark') === '1');
  const toggle = () => { const n = !dark; setDark(n); try { window.localStorage.setItem('poms_c3_dark', n ? '1' : '0'); } catch { /* ignore */ } };
  return (
    <div className="c3" dir="rtl" data-theme={dark ? 'dark' : 'light'}>
      <div className="c3-bar"><h1 className="c3-h">{title}</h1><span style={{ flex: 1 }} />{actions}<button type="button" className="c3-btn" aria-label="الوضع الليلي" onClick={toggle}>{dark ? <Sun size={14} /> : <Moon size={14} />}</button></div>
      {children}
    </div>
  );
}
export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: [T, string][]; value: T; onChange: (v: T) => void }) {
  return <div className="c3-tabs" role="tablist">{tabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={value === k} className="c3-tab" data-testid={`tab-${k}`} onClick={() => onChange(k)}>{l}</button>)}</div>;
}
export function Drawer({ title, onClose, children, theme }: { title: string; onClose: () => void; children: React.ReactNode; theme?: 'dark' | 'light' }) {
  useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);
  return (
    <div className="c3" dir="rtl" data-theme={theme ?? (lsGet('poms_c3_dark') === '1' ? 'dark' : 'light')} style={{ padding: 0, background: 'transparent' }}>
      <div className="c3-drawer-bg" onClick={onClose} />
      <aside className="c3-drawer" role="dialog" aria-label={title} data-testid="drawer"><div className="c3-bar"><h2 className="c3-h">{title}</h2><span style={{ flex: 1 }} /><button type="button" className="c3-btn" aria-label="إغلاق" onClick={onClose}><X size={14} /></button></div>{children}</aside>
    </div>
  );
}
export function useLoad<T>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null); const [err, setErr] = useState(''); const [tick, setTick] = useState(0);
  useEffect(() => { if (!path) return; let on = true; setErr(''); api<T>(path).then((d) => { if (on) setData(d); }).catch((e) => { if (on) setErr(errMsg(e)); }); return () => { on = false; }; /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [path, tick, ...deps]);
  return { data, err, reload: () => setTick((t) => t + 1), setData };
}
export const useNotify = () => { const { showToast } = useToast(); return { ok: (m: string) => showToast(m, 'success'), bad: (e: unknown) => showToast(errMsg(e), 'error') }; };
export const VER: Record<string, [string, string]> = { verified: ['مؤكدة', 'ok'], needs_review: ['تحتاج مراجعة', 'warn'], conflict: ['معلومات متعارضة', 'bad'], unverified: ['غير مؤكدة', ''] };
export const dt = (v?: string | null) => (v ? new Date(v).toLocaleDateString('ar-EG') : '—');
export const dtt = (v?: string | null) => (v ? new Date(v).toLocaleString('ar-EG') : '—');
export const download = async (path: string, name: string, method = 'GET', body?: unknown) => {
  const { getMemoryAuthToken, resolveApiUrl } = await import('../../lib/api'); const t = getMemoryAuthToken(); const r = await fetch(resolveApiUrl(path), { method, credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body ? { 'Content-Type': 'application/json' } : {}), ...(t ? { Authorization: `Bearer ${t}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'تعذر التصدير'); const u = URL.createObjectURL(await r.blob()); const a = document.createElement('a'); a.href = u; a.download = name; a.click(); URL.revokeObjectURL(u);
};
