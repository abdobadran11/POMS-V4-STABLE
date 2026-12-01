import { apiRequest, getMemoryAuthToken, getServerBaseUrl, resolveApiUrl } from '../../lib/api';
export interface Hit { source: string; id: string; title: string; subtitle?: string; snippet?: string; where?: { page: number; label: string } | null; score: number; fuzzy?: boolean; date?: string; ref: Record<string, unknown> }
export interface Section { label: string; section: string; total: number; capped: boolean; hits: Hit[]; error?: string }
export interface SearchResponse { query: string; tokens: string[]; sections: Record<string, Section>; total: number }
export interface Filters { status?: string[]; type?: string[]; direction?: string; ministry?: string; from?: string; to?: string; noReply?: boolean; today?: boolean }
export interface Interpretation { kind: 'search' | 'navigate' | 'refused'; q: string; sources?: string[]; filters: Filters; navigate?: string; label: string; explain: string[]; refusal?: string }
export const buildQuery = (o: { q: string; sources?: string[]; filters?: Filters; limit?: number; offset?: number; browse?: boolean }) => {
  const p = new URLSearchParams({ q: o.q }); const f = o.filters ?? {};
  if (o.sources?.length) p.set('sources', o.sources.join(',')); if (f.status?.length) p.set('status', f.status.join(',')); if (f.type?.length) p.set('type', f.type.join(','));
  if (f.direction) p.set('direction', f.direction); if (f.ministry) p.set('ministry', f.ministry); if (f.from) p.set('from', f.from); if (f.to) p.set('to', f.to); if (f.noReply) p.set('noReply', '1');
  if (o.limit) p.set('limit', String(o.limit)); if (o.offset) p.set('offset', String(o.offset)); if (o.browse) p.set('browse', '1'); return p.toString();
};
export const searchApi = {
  suggest: (q: string, signal: AbortSignal) => apiRequest<SearchResponse>(`/api/search/suggest?${buildQuery({ q })}`, { signal }),
  search: (o: Parameters<typeof buildQuery>[0], signal?: AbortSignal) => apiRequest<SearchResponse>(`/api/search?${buildQuery(o)}`, { signal }),
  interpret: (text: string) => apiRequest<Interpretation>('/api/search/interpret', { method: 'POST', body: JSON.stringify({ text }) }),
  voiceStatus: () => apiRequest<{ enabled: boolean; available: boolean; maxSeconds: number; reason: string | null }>('/api/voice/status'),
  async transcribe(wav: Blob): Promise<{ text: string; raw?: string; changes?: string[] }> {
    const h: Record<string, string> = { 'Content-Type': 'audio/wav', 'X-Requested-With': 'XMLHttpRequest' }; const t = getMemoryAuthToken(); if (t) h.Authorization = `Bearer ${t}`;
    const r = await fetch(resolveApiUrl('/api/voice/transcribe'), { method: 'POST', headers: h, body: wav, credentials: getServerBaseUrl() ? 'include' : 'same-origin' });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'تعذر التعرف على الصوت'); return j;
  },
};
