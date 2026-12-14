import { apiRequest, getMemoryAuthToken, resolveApiUrl, getServerBaseUrl } from '../../../lib/api';
import { numLocale } from '../../../lib/locale';

export interface DmsDoc {
  id: string; archive_no: string; folder_id: string | null; name: string; ext: string; mime: string; size: number; sha256: string; title: string; description: string;
  category: string; doc_type: string; keywords: string[]; confidentiality: number; doc_date: string | null; issue_no: string; ministry_id: string | null; status: string;
  locked: boolean; source: string; version: number; owner_name: string; index_status: string; index_error: string; summary: string; source_modified_at: string | null;
  created_at: string; updated_at: string; deleted_at: string | null; favorite?: boolean; snippet?: string; where?: { page: number; label: string } | null;
}
export interface DmsFolderItem { id: string; name: string; path: string; files: number; size: number; subfolders: number; updated_at: string; trashed?: boolean }
export interface TreeFolder { id: string; parent_id: string | null; name: string; path: string; files: number }
export interface Browse {
  folder: { id: string; name: string; path: string } | null; breadcrumbs: { id: string; name: string }[]; folders: DmsFolderItem[]; documents: DmsDoc[]; hasMore?: boolean; offset?: number;
  totals: { files: number; folders: number; size: number }; permissions: { canWrite: boolean };
}
export const CONF_LABELS = ['عام', 'داخلي', 'سري', 'سري للغاية'];

export const dms = {
  get: <T,>(p: string) => apiRequest<T>(`/api/dms/${p}`),
  post: <T,>(p: string, body?: unknown) => apiRequest<T>(`/api/dms/${p}`, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) }),
  patch: <T,>(p: string, body: unknown) => apiRequest<T>(`/api/dms/${p}`, { method: 'PATCH', body: JSON.stringify(body) }),
  put: <T,>(p: string, body: unknown) => apiRequest<T>(`/api/dms/${p}`, { method: 'PUT', body: JSON.stringify(body) }),
  del: <T,>(p: string) => apiRequest<T>(`/api/dms/${p}`, { method: 'DELETE' }),
};
const authHeaders = () => { const h: Record<string, string> = { 'X-Requested-With': 'XMLHttpRequest' }; const t = getMemoryAuthToken(); if (t) h.Authorization = `Bearer ${t}`; return h; };
const cred = (): RequestCredentials => (getServerBaseUrl() ? 'include' : 'same-origin');
/** Fetches a protected file (needs the Authorization header, so it cannot be a plain <img src>). */
export async function fetchBlob(path: string): Promise<Blob> {
  return (await fetchArchiveFile(path)).blob();
}
async function fetchArchiveFile(path: string) {
  const res = await fetch(resolveApiUrl(`/api/dms/${path}`), { headers: authHeaders(), credentials: cred() });
  if (!res.ok) { let msg = `فشل الطلب (${res.status})`; try { msg = (await res.json()).error || msg; } catch { /* not json */ } throw new Error(msg); }
  return res;
}
export async function saveBlob(path: string, fallbackName: string) {
  const res = await fetchArchiveFile(path);
  const name = /filename="(SAD-[A-Z0-9-]+\.pdf)"/i.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? fallbackName;
  const blob = await res.blob(); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
export async function sendRaw<T>(method: 'POST' | 'PUT', path: string, body: Blob | ArrayBuffer): Promise<{ status: number; data: T }> {
  const res = await fetch(resolveApiUrl(`/api/dms/${path}`), { method, headers: { ...authHeaders(), 'Content-Type': 'application/octet-stream' }, credentials: cred(), body });
  let data: unknown = null; try { data = await res.json(); } catch { /* empty */ }
  return { status: res.status, data: data as T };
}
export const fmtBytes = (n: number) => (n < 1024 ? `${n} ب` : n < 1048576 ? `${(n / 1024).toFixed(1)} ك.ب` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} م.ب` : `${(n / 1073741824).toFixed(2)} ج.ب`);
export const fmtDate = (s?: string | null) => (s ? new Date(s).toLocaleDateString(numLocale(), { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
export const fmtDateTime = (s?: string | null) => (s ? new Date(s).toLocaleString(numLocale()) : '—');
export const fmtEta = (sec: number) => (!isFinite(sec) || sec <= 0 ? '—' : sec < 60 ? `${Math.ceil(sec)} ث` : sec < 3600 ? `${Math.ceil(sec / 60)} د` : `${(sec / 3600).toFixed(1)} س`);
export const INDEX_LABELS: Record<string, string> = { pending: 'في الانتظار', processing: 'قيد المعالجة', done: 'تمت الفهرسة', empty: 'لا نص', failed: 'فشلت', unsupported: 'غير مدعوم للنص' };
export const kindIcon = (ext: string): string => ({ pdf: '📕', doc: '📘', docx: '📘', xls: '📗', xlsx: '📗', csv: '📗', ods: '📗', ppt: '📙', pptx: '📙', odp: '📙', odt: '📘', txt: '📄', md: '📄', rtf: '📄',
  jpg: '🖼️', jpeg: '🖼️', png: '🖼️', gif: '🖼️', webp: '🖼️', bmp: '🖼️', tif: '🖼️', tiff: '🖼️', eml: '✉️', msg: '✉️', zip: '🗜️', rar: '🗜️', '7z': '🗜️', mp3: '🎵', wav: '🎵', m4a: '🎵', mp4: '🎬', avi: '🎬', mkv: '🎬' } as Record<string, string>)[ext] ?? '📎';
