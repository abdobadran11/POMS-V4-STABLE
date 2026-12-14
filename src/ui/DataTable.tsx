import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from './cn';
import { EmptyState, Skeleton } from './Skeleton';
import { numLocale } from '../lib/locale';

export interface Column<T> {
  id: string;
  header: ReactNode;
  /** Plain-text name of the column for screen readers when `header` is not text. */
  label?: string;
  cell: (row: T, index: number) => ReactNode;
  /** Comparator: gives the column a sort button (ascending → descending → original order). With server lists it only marks the column sortable. */
  sort?: (a: T, b: T) => number;
  /** Name of the column in the server's `sort` parameter (defaults to the column id). */
  sortKey?: string;
  className?: string;
  headerClassName?: string;
}

const PAGE_SIZE_KEY = 'poms_page_size';
const nf = (n: number) => n.toLocaleString(numLocale());
const readSize = (sizes: number[], fallback: number) => { try { const v = Number(localStorage.getItem(PAGE_SIZE_KEY)); return sizes.includes(v) ? v : fallback; } catch { return fallback; } };

export interface PaginationProps { page: number; pageCount: number; total: number; pageSize: number; pageSizes: number[]; onPage: (p: number) => void; onPageSize: (n: number) => void; className?: string }

/** Footer of a paged list: range text, first/previous/next/last (arrows follow the reading direction) and rows per page. */
export function Pagination({ page, pageCount, total, pageSize, pageSizes, onPage, onPageSize, className }: PaginationProps) {
  const id = useId(); const from = total === 0 ? 0 : (page - 1) * pageSize + 1; const to = Math.min(total, page * pageSize);
  const btn = 'ui-focus ui-motion inline-flex size-11 items-center justify-center rounded-ui-sm border border-ui-border-strong bg-ui-surface text-ui-text transition-colors hover:bg-ui-surface-2 disabled:cursor-not-allowed disabled:opacity-40';
  return (
    <nav aria-label="ترقيم الصفحات" className={cn('flex flex-wrap items-center justify-between gap-3 border-t border-ui-border bg-ui-surface px-4 py-3 text-xs text-ui-muted', className)}>
      <span>عرض <b className="font-mono-num text-ui-text">{nf(from)}–{nf(to)}</b> من <b className="font-mono-num text-ui-text">{nf(total)}</b></span>
      <div className="flex items-center gap-1.5">
        <button type="button" className={btn} onClick={() => onPage(1)} disabled={page <= 1} aria-label="الصفحة الأولى"><ChevronsRight className="size-4 rtl:-scale-x-100" aria-hidden="true" /></button>
        <button type="button" className={btn} onClick={() => onPage(page - 1)} disabled={page <= 1} aria-label="الصفحة السابقة"><ChevronRight className="size-4 rtl:-scale-x-100" aria-hidden="true" /></button>
        <span className="min-w-24 px-2 text-center" aria-live="polite">الصفحة <b className="font-mono-num text-ui-text">{nf(page)}</b> من <b className="font-mono-num text-ui-text">{nf(Math.max(1, pageCount))}</b></span>
        <button type="button" className={btn} onClick={() => onPage(page + 1)} disabled={page >= pageCount} aria-label="الصفحة التالية"><ChevronLeft className="size-4 rtl:-scale-x-100" aria-hidden="true" /></button>
        <button type="button" className={btn} onClick={() => onPage(pageCount)} disabled={page >= pageCount} aria-label="الصفحة الأخيرة"><ChevronsLeft className="size-4 rtl:-scale-x-100" aria-hidden="true" /></button>
      </div>
      <label className="flex items-center gap-2" htmlFor={id}>صفوف في الصفحة
        <select id={id} value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))} className="ui-focus h-11 rounded-ui-sm border border-ui-border-strong bg-ui-surface px-2 text-sm text-ui-text">{pageSizes.map((n) => <option key={n} value={n}>{nf(n)}</option>)}</select>
      </label>
    </nav>
  );
}

export interface DataTableProps<T> {
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  /** Screen-reader caption (what the table lists). Required: a table without a name is hard to navigate. */
  caption: string;
  pageSizes?: number[];
  defaultPageSize?: number;
  /** When this value changes (a search or filter changed) the table returns to page 1 and clears the selection. */
  resetKey?: unknown;
  selectable?: boolean;
  selected?: ReadonlySet<string>;
  onSelectedChange?: (next: Set<string>) => void;
  /** Accessible name of a row's checkbox, e.g. (c) => `تحديد ${c.fullName}`. */
  selectionLabel?: (row: T) => string;
  /** Buttons shown next to the selection counter (e.g. export the selected rows). */
  bulkActions?: ReactNode;
  /** Enter on a focused row (rows are reachable with the arrow keys). */
  onRowActivate?: (row: T) => void;
  /** Click on a row (clicks that land on a button, link or field inside the row are theirs and do not open it). */
  onRowClick?: (row: T) => void;
  /** `data-testid` of every body row. */
  rowTestId?: string;
  rowClassName?: (row: T) => string | undefined;
  loading?: boolean;
  empty?: ReactNode;
  className?: string;
  testId?: string;
  /**
   * Server mode: `rows` is ONE page that PostgreSQL already searched, filtered and sorted. The table then only draws it and reports page / size / sort changes;
   * the total comes from the server and «select all results» asks the server for every matching id.
   */
  remote?: { total: number; page: number; pageSize: number; sort: { id: string; dir: 'asc' | 'desc' } | null; busy?: boolean; onPage: (p: number) => void; onPageSize: (n: number) => void; onSort: (s: { id: string; dir: 'asc' | 'desc' } | null) => void; loadAllIds?: () => Promise<string[]> };
}

/**
 * One table for every list: search/filters stay in the screen (they decide `rows`), the table adds sorting, paging (so thousands of records never render at once),
 * row selection that survives page changes, keyboard navigation (↑ ↓ Home End, Enter, Space) and the ARIA a screen reader needs (caption, aria-sort, row counts).
 */
/** Row checkboxes get a 44×44 px hit area on touch screens only. On a mouse the wrapper bought nothing and cost ≈ 130 ms (4x CPU) to open a 50-row table (phase 8 measurement). */
const touchScreen = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
function TouchHit({ children }: { children: ReactNode }) { return touchScreen ? <label className="-m-3.5 flex size-11 cursor-pointer items-center justify-center">{children}</label> : <>{children}</>; }

export function DataTable<T>({ rows, columns, rowKey, caption, pageSizes = [25, 50, 100, 200], defaultPageSize = 50, resetKey, selectable = false, selected, onSelectedChange, selectionLabel, bulkActions, onRowActivate, onRowClick, rowTestId, rowClassName, loading = false, empty, className, testId, remote }: DataTableProps<T>) {
  const [pageL, setPageL] = useState(1); const [pageSizeL, setPageSizeL] = useState(() => readSize(pageSizes, defaultPageSize));
  const [sortL, setSortL] = useState<{ id: string; dir: 'asc' | 'desc' } | null>(null); const [focusRow, setFocusRow] = useState(0);
  const page = remote ? remote.page : pageL; const pageSize = remote ? remote.pageSize : pageSizeL; const sort = remote ? remote.sort : sortL;
  const body = useRef<HTMLTableSectionElement>(null); const headCheck = useRef<HTMLInputElement>(null); const sel = selected ?? EMPTY;
  useEffect(() => { if (!remote) setPageL(1); setFocusRow(0); if (selectable && sel.size) onSelectedChange?.(new Set()); }, [resetKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const sorted = useMemo(() => {
    if (remote || !sort) return rows; const col = columns.find((c) => c.id === sort.id); if (!col?.sort) return rows; const f = col.sort; const dir = sort.dir === 'asc' ? 1 : -1;
    return rows.map((r, i) => [r, i] as const).sort((a, b) => f(a[0], b[0]) * dir || a[1] - b[1]).map((x) => x[0]);
  }, [rows, columns, sort]);
  const totalRows = remote ? remote.total : sorted.length;
  const pageCount = Math.max(1, Math.ceil(totalRows / pageSize)); const cur = Math.min(page, pageCount);
  const visible = useMemo(() => (remote ? sorted : sorted.slice((cur - 1) * pageSize, cur * pageSize)), [sorted, cur, pageSize, remote]);
  const keys = useMemo(() => visible.map(rowKey), [visible, rowKey]); const pageAll = keys.length > 0 && keys.every((k) => sel.has(k)); const pageSome = keys.some((k) => sel.has(k));
  useEffect(() => { if (headCheck.current) headCheck.current.indeterminate = pageSome && !pageAll; }, [pageSome, pageAll]);

  const setPageSize = (n: number) => { try { localStorage.setItem(PAGE_SIZE_KEY, String(n)); } catch { /* not remembered */ } if (remote) remote.onPageSize(n); else { setPageSizeL(n); setPageL(1); } };
  const goPage = (p: number) => { const n = Math.max(1, Math.min(pageCount, p)); setFocusRow(0); if (remote) remote.onPage(n); else setPageL(n); };
  const toggle = (k: string) => { const n = new Set(sel); if (n.has(k)) n.delete(k); else n.add(k); onSelectedChange?.(n); };
  const togglePage = () => { const n = new Set(sel); if (pageAll) keys.forEach((k) => n.delete(k)); else keys.forEach((k) => n.add(k)); onSelectedChange?.(n); };
  const selectAllResults = async () => { if (remote) { const ids = await remote.loadAllIds?.(); if (ids) onSelectedChange?.(new Set(ids)); } else onSelectedChange?.(new Set(sorted.map(rowKey))); };
  const nextSort = (c: Column<T>) => { const id = remote ? (c.sortKey ?? c.id) : c.id; const next = !sort || sort.id !== id ? { id, dir: 'asc' as const } : sort.dir === 'asc' ? { id, dir: 'desc' as const } : null; if (remote) remote.onSort(next); else setSortL(next); };

  const onKey = (e: KeyboardEvent<HTMLTableSectionElement>) => {
    const tr = (e.target as HTMLElement).closest('tr[data-row]') as HTMLElement | null; if (!tr || e.target !== tr) return; // keys typed inside a button or field are theirs
    const i = Number(tr.dataset.row); const go = (n: number) => { const t = Math.max(0, Math.min(visible.length - 1, n)); setFocusRow(t); body.current?.querySelector<HTMLElement>(`tr[data-row="${t}"]`)?.focus(); };
    if (e.key === 'ArrowDown') { e.preventDefault(); go(i + 1); } else if (e.key === 'ArrowUp') { e.preventDefault(); go(i - 1); } else if (e.key === 'Home') { e.preventDefault(); go(0); } else if (e.key === 'End') { e.preventDefault(); go(visible.length - 1); }
    else if (e.key === 'Enter' && onRowActivate) { e.preventDefault(); onRowActivate(visible[i]); } else if (e.key === ' ' && selectable) { e.preventDefault(); toggle(keys[i]); }
  };
  const first = (cur - 1) * pageSize; const colCount = columns.length + (selectable ? 1 : 0);

  if (loading) return <div className={cn('space-y-3 p-8', className)} role="status" aria-label="جارٍ التحميل">{[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-10" />)}</div>;
  if (totalRows === 0 && rows.length === 0) return <div className={className}>{empty ?? <EmptyState title="لا توجد بيانات" />}</div>;
  return (
    <div className={className} data-testid={testId}>
      {/* busy marker: a bar, not an opacity change — fading the table promotes it to a compositor layer and costs ~120 ms (4x CPU: ~480 ms) per keystroke while a server search runs */}
      {remote && <div className="h-0.5 w-full" aria-hidden="true">{remote.busy && <div className="h-full w-full bg-ui-brand" />}</div>}
      {selectable && sel.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-ui-border bg-ui-brand-soft px-4 py-2 text-xs text-ui-text" role="status">
          <b className="font-mono-num">{nf(sel.size)}</b> محدّد
          {pageAll && sel.size < totalRows && <button type="button" className="ui-focus font-semibold text-ui-link underline" onClick={() => void selectAllResults()}>تحديد كل النتائج ({nf(totalRows)})</button>}
          <button type="button" className="ui-focus font-semibold text-ui-link underline" onClick={() => onSelectedChange?.(new Set())}>إلغاء التحديد</button>
          <span className="ms-auto flex flex-wrap items-center gap-2">{bulkActions}</span>
        </div>
      )}
      <div className="ui-table-scroll overflow-x-auto">
        <table className="w-full border-collapse text-start" aria-rowcount={totalRows + 1} aria-busy={remote?.busy || undefined}>
          <caption className="sr-only">{caption} — {nf(totalRows)} سجل، الصفحة {nf(cur)} من {nf(pageCount)}</caption>
          <thead>
            <tr className="border-b-2 border-ui-accent/60 bg-ui-brand-soft text-sm font-extrabold text-ui-link">
              {selectable && <th scope="col" className="w-10 px-4 py-3"><TouchHit><input ref={headCheck} type="checkbox" className="size-4 accent-[var(--ui-brand)]" checked={pageAll} onChange={togglePage} aria-label="تحديد كل صفوف هذه الصفحة" /></TouchHit></th>}
              {columns.map((c) => {
                const active = sort?.id === (remote ? (c.sortKey ?? c.id) : c.id); const aria = active ? (sort!.dir === 'asc' ? 'ascending' : 'descending') : c.sort ? 'none' : undefined;
                return (
                  <th key={c.id} scope="col" aria-sort={aria} className={cn('px-4 py-3 text-start', c.headerClassName)}>
                    {c.sort ? (
                      <button type="button" onClick={() => nextSort(c)} aria-label={`ترتيب حسب ${c.label ?? (typeof c.header === 'string' ? c.header : c.id)}`} className="ui-focus -mx-1 inline-flex items-center gap-1 rounded px-1 font-bold hover:text-ui-text">
                        {c.header}{active ? (sort!.dir === 'asc' ? <ArrowUp className="size-3.5" aria-hidden="true" /> : <ArrowDown className="size-3.5" aria-hidden="true" />) : <ArrowUpDown className="size-3.5 opacity-50" aria-hidden="true" />}
                      </button>
                    ) : c.header}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody ref={body} onKeyDown={onKey} className="divide-y divide-ui-border text-[0.9375rem] text-ui-text">
            {visible.map((row, i) => {
              const k = keys[i]; const on = sel.has(k);
              return (
                <tr key={k} data-row={i} data-testid={rowTestId} onClick={onRowClick ? (e) => { if ((e.target as HTMLElement).closest('button, a, input, select, textarea, label')) return; onRowClick(row); } : undefined} aria-rowindex={first + i + 2} aria-selected={selectable ? on : undefined} tabIndex={i === Math.min(focusRow, visible.length - 1) ? 0 : -1} onFocus={(e) => { if (e.target === e.currentTarget) setFocusRow(i); }}
                  className={cn('ui-focus transition-colors hover:bg-ui-surface-2 focus-visible:bg-ui-surface-2', onRowClick && 'cursor-pointer', on && 'bg-ui-brand-soft', rowClassName?.(row))}>
                  {selectable && <td className="px-4 py-3"><TouchHit><input type="checkbox" className="size-4 accent-[var(--ui-brand)]" checked={on} onChange={() => toggle(k)} aria-label={selectionLabel?.(row) ?? 'تحديد الصف'} /></TouchHit></td>}
                  {columns.map((c) => <td key={c.id} className={cn('px-4 py-3.5', c.className)}>{c.cell(row, first + i)}</td>)}
                </tr>
              );
            })}
            {visible.length === 0 && <tr><td colSpan={colCount} className="p-8 text-center text-base text-ui-muted">لا توجد صفوف في هذه الصفحة</td></tr>}
          </tbody>
        </table>
      </div>
      <Pagination page={cur} pageCount={pageCount} total={totalRows} pageSize={pageSize} pageSizes={pageSizes} onPage={goPage} onPageSize={setPageSize} />
      <div className="sr-only" role="status" aria-live="polite">عرض {nf(totalRows === 0 ? 0 : first + 1)} إلى {nf(Math.min(totalRows, first + pageSize))} من {nf(totalRows)}</div>
    </div>
  );
}
const EMPTY: ReadonlySet<string> = new Set();
