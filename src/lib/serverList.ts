import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from './api';

export type ListParams = Record<string, string | number | undefined | null>;
export interface ListResult<T, X = Record<string, unknown>> { items: T[]; total: number; page: number; pageSize: number; extra: X | null; loading: boolean; error: string; reload: () => void }

const qs = (p: ListParams) => { const u = new URLSearchParams(); for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== null && v !== '') u.set(k, String(v)); return u.toString(); };
export const listUrl = (path: string, params: ListParams = {}) => { const s = qs(params); return s ? `${path}?${s}` : path; };

/**
 * One page of a server list (search, filters, sort, paging and the total are decided by PostgreSQL). Re-fetches when the parameters change (typing waits 250 ms) and whenever
 * `version` changes (the app bumps it after every save/delete/restore, so the list always shows the database). Stale answers are dropped, in-flight requests are cancelled.
 */
export function useServerList<T, X = Record<string, unknown>>(path: string, params: ListParams, version: number, enabled = true): ListResult<T, X> {
  const [state, setState] = useState<{ items: T[]; total: number; page: number; pageSize: number; extra: X | null; loading: boolean; error: string }>({ items: [], total: 0, page: 1, pageSize: Number(params.pageSize) || 50, extra: null, loading: true, error: '' });
  const [tick, setTick] = useState(0); const prevQ = useRef(params.q); const seq = useRef(0); const key = listUrl(path, params);
  useEffect(() => {
    if (!enabled) return;
    const typing = prevQ.current !== params.q; prevQ.current = params.q; const mine = ++seq.current; const ctl = new AbortController();
    setState((s) => (s.loading ? s : { ...s, loading: true }));
    const t = window.setTimeout(() => {
      apiRequest<{ items: T[]; total: number; page?: number; pageSize?: number } & Record<string, unknown>>(key, { signal: ctl.signal })
        .then((r) => { if (mine === seq.current) { const { items, total, page, pageSize, ...extra } = r; setState({ items, total, page: page ?? 1, pageSize: pageSize ?? Number(params.pageSize) ?? 50, extra: extra as X, loading: false, error: '' }); } })
        .catch((e: unknown) => { if (mine === seq.current && !(e instanceof DOMException && e.name === 'AbortError')) setState((s) => ({ ...s, loading: false, error: e instanceof Error ? e.message : 'تعذر تحميل القائمة.' })); });
    }, typing ? 250 : 0);
    return () => { window.clearTimeout(t); ctl.abort(); };
  }, [key, version, tick, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { ...state, reload };
}

/** Ids of EVERY record matching the filters (for «select all results»), or all rows (for export): asked only when needed. */
export const fetchAllIds = async (path: string, params: ListParams): Promise<string[]> => (await apiRequest<{ ids: string[] }>(listUrl(path, { ...params, page: undefined, pageSize: undefined, ids: 1 }))).ids;
export const fetchAllRows = async <T,>(path: string, params: ListParams): Promise<T[]> => (await apiRequest<{ items: T[] }>(listUrl(path, { ...params, page: undefined, pageSize: undefined, all: 1 }))).items;
export const fetchByIds = async <T,>(path: string, ids: string[]): Promise<T[]> => (await apiRequest<{ items: T[] }>(`${path}/by-ids`, { method: 'POST', body: JSON.stringify({ ids }) })).items;
