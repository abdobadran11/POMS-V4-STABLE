import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, IconButton, Input, Select, menuItemClass } from '../../../ui';
import {
  ChevronDown, ChevronLeft, Clipboard, Clock, Copy, Download, Eye, Folder, FolderOpen, FolderPlus, FolderUp, LayoutGrid, List, Lock, Menu, Moon, Pencil, Scissors, Search,
  ShieldCheck, Star, Sun, Table, Trash2, Undo2, Upload, X,
} from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { useToast } from '../../../context/ToastContext';
import { Browse, CONF_LABELS, DmsDoc, DmsFolderItem, TreeFolder, dms, fmtBytes, fmtDate, kindIcon, saveBlob } from './dmsApi';
import { AclDialog, FolderPicker, PromptDialog } from './dialogs';
import { ImportDialog, type DroppedEntry } from './ImportDialog';
import { PreviewPane } from './PreviewPane';
import { detailsCols, itemClass } from './explorerStyles';

type Mode = 'grid' | 'list' | 'details';
type View = 'folder' | 'favorites' | 'recent' | 'trash' | 'search';
type Item = { kind: 'f'; key: string; f: DmsFolderItem } | { kind: 'd'; key: string; d: DmsDoc };
interface Clip { mode: 'copy' | 'cut'; docs: string[]; folders: string[] }
export interface ExplorerFilter { type?: string; category?: string; folderId?: string | null; q?: string; nonce?: number; openDocId?: string }

const lsGet = (k: string, d: string) => { try { return window.localStorage.getItem(k) ?? d; } catch { return d; } };
const lsSet = (k: string, v: string) => { try { window.localStorage.setItem(k, v); } catch { /* ignore */ } };

export function SmartArchive({ dark, onToggleTheme, filter, onOpenScanner }: { dark: boolean; onToggleTheme: () => void; filter?: ExplorerFilter; onOpenScanner: () => void }) {
  const { hasPermission: can } = useAuth();
  const { showToast } = useToast();
  const [view, setView] = useState<View>('folder');
  const [folderId, setFolderId] = useState<string | null>(null);
  const [data, setData] = useState<Browse | null>(null);
  const [tree, setTree] = useState<TreeFolder[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [mode, setMode] = useState<Mode>(() => lsGet('dms_mode', 'grid') as Mode);
  const [sort, setSort] = useState({ key: 'name', dir: 'asc' as 'asc' | 'desc' });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [last, setLast] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; item: Item | null } | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [scope, setScope] = useState<'folder' | 'all'>('all');
  const [results, setResults] = useState<DmsDoc[] | null>(null);
  const [typeFilter, setTypeFilter] = useState<string>('');
  const [importOpen, setImportOpen] = useState<null | { dropped?: DroppedEntry[] }>(null);
  const [clip, setClip] = useState<Clip | null>(null);
  const [treeOpen, setTreeOpen] = useState(false);
  const [dialog, setDialog] = useState<null | { kind: 'rename' | 'newfolder' | 'move' | 'copy' | 'acl'; item?: Item }>(null);
  const [busy, setBusy] = useState(false);
  const [dropKey, setDropKey] = useState<string | null>(null);
  const longPress = useRef<number | null>(null);
  const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
  const fileInput = useRef<HTMLInputElement>(null);

  const loadTree = useCallback(async () => { try { setTree((await dms.get<{ folders: TreeFolder[] }>('tree')).folders); } catch { /* shown by browse */ } }, []);
  const load = useCallback(async () => {
    setBusy(true);
    try {
      if (view === 'search') {
        if (q.trim().length < 2) { setResults(null); return; }
        const qs = new URLSearchParams({ q: q.trim(), scope: scope === 'folder' && folderId ? 'folder' : 'all' });
        if (folderId) qs.set('folder', folderId);
        if (typeFilter) qs.set('type', typeFilter);
        setResults((await dms.get<{ results: DmsDoc[] }>(`search?${qs}`)).results);
      } else {
        const qs = new URLSearchParams({ view, folder: folderId ?? 'root', sort: sort.key, dir: sort.dir });
        if (typeFilter) qs.set('type', typeFilter);
        setData(await dms.get<Browse>(`browse?${qs}`));
      }
    } catch (e) { showToast(e instanceof Error ? e.message : 'تعذر تحميل الأرشيف', 'error'); } finally { setBusy(false); }
  }, [view, folderId, sort, q, scope, typeFilter, showToast]);
  useEffect(() => { void loadTree(); }, [loadTree]);
  useEffect(() => { const t = setTimeout(() => void load(), view === 'search' ? 350 : 0); return () => clearTimeout(t); }, [load, view]);
  useEffect(() => { // filters coming from the dashboard
    if (!filter) return;
    setTypeFilter(filter.type ?? ''); if (filter.folderId !== undefined) setFolderId(filter.folderId);
    if (filter.q) { setQ(filter.q); setView('search'); } else setView('folder');
    if (filter.openDocId) setPreviewId(filter.openDocId);
  }, [filter]);
  useEffect(() => { const close = () => setMenu(null); window.addEventListener('click', close); window.addEventListener('scroll', close, true); return () => { window.removeEventListener('click', close); window.removeEventListener('scroll', close, true); }; }, []);
  const loadMore = useCallback(async () => {
    if (!data || view === 'search') return; setBusy(true);
    try {
      const qs = new URLSearchParams({ view, folder: folderId ?? 'root', sort: sort.key, dir: sort.dir, offset: String(data.documents.length) }); if (typeFilter) qs.set('type', typeFilter);
      const more = await dms.get<Browse>(`browse?${qs}`); setData((d) => (d ? { ...d, documents: [...d.documents, ...more.documents], hasMore: more.hasMore, totals: more.totals } : d));
    } catch (e) { showToast(e instanceof Error ? e.message : 'تعذر تحميل المزيد', 'error'); } finally { setBusy(false); }
  }, [data, view, folderId, sort, typeFilter, showToast]);
  const refresh = useCallback(async () => { await Promise.all([load(), loadTree()]); }, [load, loadTree]);

  // ---------------------------------------------------------------- derived
  const items: Item[] = useMemo(() => {
    if (view === 'search') return (results ?? []).map((d) => ({ kind: 'd', key: `d:${d.id}`, d }));
    const fs = [...(data?.folders ?? [])].sort((a, b) => (sort.key === 'size' ? a.size - b.size : sort.key === 'date' ? +new Date(a.updated_at) - +new Date(b.updated_at) : a.name.localeCompare(b.name, 'ar')) * (sort.dir === 'asc' ? 1 : -1));
    return [...fs.map((f) => ({ kind: 'f' as const, key: `f:${f.id}`, f })), ...(data?.documents ?? []).map((d) => ({ kind: 'd' as const, key: `d:${d.id}`, d }))];
  }, [data, results, view, sort]);
  const selected = items.filter((i) => sel.has(i.key));
  const canWrite = view === 'folder' && (data?.permissions.canWrite ?? true);
  const byParent = useMemo(() => { const m = new Map<string | null, TreeFolder[]>(); for (const f of tree) m.set(f.parent_id, [...(m.get(f.parent_id) ?? []), f]); return m; }, [tree]);

  // ---------------------------------------------------------------- actions
  const go = (id: string | null, v: View = 'folder') => { setView(v); setFolderId(id); setSel(new Set()); setQ(''); setResults(null); setTreeOpen(false); };
  const act = async (fn: () => Promise<unknown>, ok?: string) => { try { await fn(); if (ok) showToast(ok, 'success'); await refresh(); } catch (e) { showToast(e instanceof Error ? e.message : 'تعذر تنفيذ العملية', 'error'); } };
  const open = (it: Item) => { if (it.kind === 'f') { if (!it.f.trashed) go(it.f.id); } else setPreviewId(it.d.id); };
  const keysToIds = (its: Item[]) => ({ docs: its.filter((i) => i.kind === 'd').map((i) => (i as any).d.id as string), folders: its.filter((i) => i.kind === 'f').map((i) => (i as any).f.id as string) });
  const trash = (its: Item[]) => { const { docs, folders } = keysToIds(its); if (!its.length || !window.confirm(`نقل ${its.length} عنصر إلى سلة المحذوفات؟`)) return; void act(() => dms.post('bulk', { action: 'delete', ids: docs, folderIds: folders }), 'تم النقل إلى السلة'); setSel(new Set()); };
  const restore = (its: Item[]) => void act(async () => { for (const i of its) await dms.post(i.kind === 'd' ? `documents/${i.d.id}/restore` : `folders/${i.f.id}/restore`); }, 'تمت الاستعادة');
  const purge = (its: Item[]) => { if (window.confirm('حذف نهائي لا يمكن التراجع عنه. متابعة؟')) void act(() => dms.post('trash/purge', { ids: keysToIds(its).docs }), 'تم الحذف النهائي'); };
  const moveTo = (its: Item[], target: string | null, copy = false) => void act(async () => {
    const { docs, folders } = keysToIds(its);
    if (docs.length) await dms.post('bulk', { action: copy ? 'copy' : 'move', ids: docs, target });
    for (const f of folders) await dms.post(`folders/${f}/${copy ? 'copy' : 'move'}`, { parentId: target });
  }, copy ? 'تم النسخ' : 'تم النقل');
  const paste = () => { if (!clip) return; const its: Item[] = [...clip.docs.map((id) => ({ kind: 'd', key: `d:${id}`, d: { id } as DmsDoc }) as Item), ...clip.folders.map((id) => ({ kind: 'f', key: `f:${id}`, f: { id } as DmsFolderItem }) as Item)]; moveTo(its, folderId, clip.mode === 'copy'); if (clip.mode === 'cut') setClip(null); };
  const download = (d: DmsDoc) => void saveBlob(`documents/${d.id}/content`, d.name).catch((e) => showToast(e.message, 'error'));
  const exportFolder = (id: string | null, name: string) => void saveBlob(`export?folder=${id ?? 'root'}`, `${name}.zip`).catch((e) => showToast(e.message, 'error'));
  const toggleFav = (d: DmsDoc) => void act(() => dms.post(`documents/${d.id}/favorite`));
  const uploadFiles = async (files: FileList | File[]) => {
    const list = Array.from(files); if (!list.length) return;
    setImportOpen({ dropped: list.map((f) => ({ path: f.name, file: f })) });
  };

  const onItemClick = (e: React.MouseEvent, it: Item) => {
    e.stopPropagation();
    if (coarse && !e.ctrlKey && !e.shiftKey) { open(it); return; }
    if (e.shiftKey && last) { const a = items.findIndex((i) => i.key === last); const b = items.findIndex((i) => i.key === it.key); setSel(new Set(items.slice(Math.min(a, b), Math.max(a, b) + 1).map((i) => i.key))); return; }
    if (e.ctrlKey || e.metaKey) { const n = new Set(sel); n.has(it.key) ? n.delete(it.key) : n.add(it.key); setSel(n); } else setSel(new Set([it.key]));
    setLast(it.key);
  };
  const onCtx = (e: React.MouseEvent | { clientX: number; clientY: number; preventDefault: () => void; stopPropagation: () => void }, it: Item | null) => {
    e.preventDefault(); e.stopPropagation();
    if (it && !sel.has(it.key)) setSel(new Set([it.key]));
    setMenu({ x: Math.min(e.clientX, window.innerWidth - 210), y: Math.min(e.clientY, window.innerHeight - 340), item: it });
  };
  const touchStart = (it: Item | null) => (e: React.TouchEvent) => { const t = e.touches[0]; longPress.current = window.setTimeout(() => onCtx({ clientX: t.clientX, clientY: t.clientY, preventDefault() { /* touch */ }, stopPropagation() { /* touch */ } }, it), 550); };
  const touchEnd = () => { if (longPress.current) window.clearTimeout(longPress.current); };

  // drag & drop: internal moves + files dropped from the OS (folders included)
  const dragStart = (e: React.DragEvent, it: Item) => { const keys = sel.has(it.key) ? [...sel] : [it.key]; if (!sel.has(it.key)) setSel(new Set([it.key])); e.dataTransfer.setData('application/x-dms', JSON.stringify(keys)); e.dataTransfer.effectAllowed = 'copyMove'; };
  const dropOnFolder = (e: React.DragEvent, target: string | null) => {
    setDropKey(null); const raw = e.dataTransfer.getData('application/x-dms'); if (!raw) return;
    e.preventDefault(); e.stopPropagation();
    const keys: string[] = JSON.parse(raw); const its = items.filter((i) => keys.includes(i.key) && !(i.kind === 'f' && i.f.id === target));
    if (its.length && canMoveHere) moveTo(its, target, e.ctrlKey);
  };
  const canMoveHere = can('archive.move');
  const dropFiles = (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault();
    if (!can('archive.upload') || !canWrite) { showToast('لا تملك صلاحية الرفع هنا', 'warning'); return; }
    const entries: any[] = Array.from(e.dataTransfer.items ?? []).map((i) => (i as any).webkitGetAsEntry?.()).filter(Boolean);
    if (entries.length) setImportOpen({ dropped: entries.map((en) => ({ entry: en })) });
    else void uploadFiles(e.dataTransfer.files);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable]')) return;
      if (e.key === 'Delete' && selected.length && view === 'folder' && can('archive.delete')) trash(selected);
      if (e.key === 'F2' && selected.length === 1 && can('archive.edit')) setDialog({ kind: 'rename', item: selected[0] });
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { e.preventDefault(); setSel(new Set(items.map((i) => i.key))); }
      if ((e.ctrlKey || e.metaKey) && ['c', 'x'].includes(e.key.toLowerCase()) && selected.length) { const k = keysToIds(selected); setClip({ mode: e.key.toLowerCase() === 'c' ? 'copy' : 'cut', ...k }); showToast(e.key.toLowerCase() === 'c' ? 'تم النسخ' : 'تم القص', 'info'); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && clip && canWrite) paste();
      if (e.key === 'Escape') { setSel(new Set()); setMenu(null); }
    };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  });

  // ---------------------------------------------------------------- render helpers
  const crumbs = [{ id: null as string | null, name: 'الأرشيف' }, ...(data?.breadcrumbs ?? [])];
  const title = view === 'favorites' ? 'المفضلة' : view === 'recent' ? 'الملفات الحديثة' : view === 'trash' ? 'سلة المحذوفات' : view === 'search' ? 'نتائج البحث' : null;
  const treeNode = (f: TreeFolder, depth: number): React.ReactNode => {
    const kids = byParent.get(f.id) ?? []; const isOpen = expanded.has(f.id);
    return (
      <div key={f.id}>
        <div className={`${itemClass(view === 'folder' && folderId === f.id, dropKey === f.id)} flex items-center gap-1 px-1 py-1 text-sm cursor-pointer`} style={{ paddingInlineStart: 4 + depth * 14 }}
          onClick={() => go(f.id)} onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-dms')) { e.preventDefault(); setDropKey(f.id); } }} onDragLeave={() => setDropKey(null)} onDrop={(e) => dropOnFolder(e, f.id)}>
          <button className="p-0.5" aria-label={isOpen ? 'طي' : 'فتح'} onClick={(e) => { e.stopPropagation(); const n = new Set(expanded); isOpen ? n.delete(f.id) : n.add(f.id); setExpanded(n); }} style={{ visibility: kids.length ? 'visible' : 'hidden' }}>
            {isOpen ? <ChevronDown size={14} /> : <ChevronLeft size={14} />}
          </button>
          {view === 'folder' && folderId === f.id ? <FolderOpen size={15} className="text-ui-accent" /> : <Folder size={15} className="text-ui-accent" />}
          <span className="truncate flex-1">{f.name}</span><span className="text-ui-muted text-sm">{f.files || ''}</span>
        </div>
        {isOpen && kids.map((k) => treeNode(k, depth + 1))}
      </div>
    );
  };
  const confBadge = (d: DmsDoc) => (d.confidentiality > 0 ? <Badge tone={d.confidentiality >= 2 ? 'danger' : 'warn'}>{CONF_LABELS[d.confidentiality]}</Badge> : null);
  const renderItem = (it: Item) => {
    const isSel = sel.has(it.key); const name = it.kind === 'f' ? it.f.name : it.d.name;
    const icon = it.kind === 'f' ? <Folder className="text-ui-accent" size={mode === 'grid' ? 44 : 20} fill="currentColor" fillOpacity={0.2} /> : <span style={{ fontSize: mode === 'grid' ? 38 : 18 }}>{kindIcon(it.d.ext)}</span>;
    const meta = it.kind === 'f' ? `${it.f.files} ملف · ${fmtBytes(it.f.size)}` : `${fmtBytes(it.d.size)} · ${fmtDate(it.d.source_modified_at ?? it.d.created_at)}`;
    const common = { draggable: view === 'folder', onDragStart: (e: React.DragEvent) => dragStart(e, it), onClick: (e: React.MouseEvent) => onItemClick(e, it), onDoubleClick: () => open(it), onContextMenu: (e: React.MouseEvent) => onCtx(e, it),
      onTouchStart: touchStart(it), onTouchEnd: touchEnd, onTouchMove: touchEnd,
      onDragOver: it.kind === 'f' ? (e: React.DragEvent) => { if (e.dataTransfer.types.includes('application/x-dms')) { e.preventDefault(); setDropKey(it.key); } } : undefined, onDragLeave: () => setDropKey(null),
      onDrop: it.kind === 'f' ? (e: React.DragEvent) => dropOnFolder(e, (it as any).f.id) : undefined, 'data-testid': 'dms-item', 'data-name': name, 'aria-selected': isSel };
    const cls = `${itemClass(isSel, dropKey === it.key)} cursor-default`;
    const marks = <>{it.kind === 'd' && it.d.locked && <Lock size={12} className="text-ui-muted" />}{it.kind === 'd' && it.d.favorite && <Star size={12} fill="currentColor" className="text-ui-accent" />}</>;
    if (mode === 'grid') return (
      <div key={it.key} {...common} className={`${cls} p-2 flex flex-col items-center text-center gap-1`} style={{ width: 128 }} title={name}>
        {icon}<div className="text-sm leading-tight break-words line-clamp-2 w-full">{name}</div><div className="text-ui-muted text-sm flex gap-1 items-center">{marks}{meta.split(' · ')[0]}</div>{it.kind === 'd' && confBadge(it.d)}
      </div>);
    if (mode === 'list') return (
      <div key={it.key} {...common} className={`${cls} flex items-center gap-2 px-2 py-1.5`}>{icon}<span className="flex-1 truncate text-sm">{name}</span>{marks}{it.kind === 'd' && confBadge(it.d)}<span className="text-ui-muted text-sm hidden sm:inline">{meta}</span></div>);
    return (
      <div key={it.key} {...common} className={`${cls} grid items-center gap-2 px-2 py-1.5 text-sm ${detailsCols}`}>
        <span className="flex items-center gap-2 truncate">{icon}<span className="truncate">{name}</span>{marks}</span>
        <span className="text-ui-muted max-[700px]:hidden">{it.kind === 'f' ? 'مجلد' : (it.d.ext || '—').toUpperCase()}</span><span className="text-ui-muted">{it.kind === 'f' ? fmtBytes(it.f.size) : fmtBytes(it.d.size)}</span>
        <span className="text-ui-muted max-[700px]:hidden">{it.kind === 'f' ? fmtDate(it.f.updated_at) : fmtDate(it.d.source_modified_at ?? it.d.created_at)}</span><span className="text-ui-muted truncate max-[700px]:hidden">{it.kind === 'd' ? it.d.owner_name : ''}</span>
        <span className="max-[700px]:hidden">{it.kind === 'd' && (confBadge(it.d) ?? <span className="text-ui-muted text-sm">{it.d.archive_no.slice(-9)}</span>)}</span>
      </div>);
  };
  const m = menu?.item ?? null; const M = (label: string, icon: React.ReactNode, fn: () => void, enabled = true) => <button role="menuitem" className={`${menuItemClass} !px-2.5 !py-1.5 !text-sm !font-normal disabled:opacity-40`} disabled={!enabled} onClick={() => { setMenu(null); fn(); }}>{icon}{label}</button>;
  const selIts = menu?.item ? (sel.has(menu.item.key) ? selected : [menu.item]) : [];

  return (
    <div className="flex flex-col h-full min-h-0" onClick={() => setMenu(null)}>
      {/* toolbar */}
      <div className="rounded-ui-md border border-ui-border bg-ui-surface p-2 flex flex-wrap items-center gap-2 print:hidden">
        <IconButton label="الشجرة" variant="secondary" size="sm" className="md:hidden" onClick={() => setTreeOpen(true)}><Menu size={16} /></IconButton>
        <div className="relative flex-1 min-w-[180px]">
          <Search size={15} className="absolute top-2.5 start-2.5 text-ui-muted" />
          <Input style={{ paddingInlineStart: 30 }} placeholder="ابحث في الأسماء والمحتوى…" aria-label="بحث" value={q} onChange={(e) => { setQ(e.target.value); if (e.target.value.trim().length >= 2) setView('search'); else if (view === 'search') setView('folder'); }} />
        </div>
        {view === 'search' && <Select style={{ width: 130 }} aria-label="نطاق البحث" value={scope} onChange={(e) => setScope(e.target.value as 'folder' | 'all')}><option value="all">الأرشيف كله</option><option value="folder">المجلد الحالي</option></Select>}
        <Select style={{ width: 120 }} aria-label="فرز" value={`${sort.key}:${sort.dir}`} onChange={(e) => { const [key, dir] = e.target.value.split(':'); setSort({ key, dir: dir as 'asc' | 'desc' }); }}>
          <option value="name:asc">الاسم ↑</option><option value="name:desc">الاسم ↓</option><option value="date:desc">الأحدث</option><option value="date:asc">الأقدم</option><option value="size:desc">الأكبر</option><option value="size:asc">الأصغر</option><option value="type:asc">النوع</option>
        </Select>
        <div className="flex gap-1">{([['grid', LayoutGrid, 'شبكة'], ['list', List, 'قائمة'], ['details', Table, 'تفاصيل']] as const).map(([k, Ic, l]) => <IconButton key={k} label={`عرض ${l}`} size="sm" variant={mode === k ? 'primary' : 'secondary'} aria-pressed={mode === k} onClick={() => { setMode(k); lsSet('dms_mode', k); }}><Ic size={15} /></IconButton>)}</div>
        <Button variant="secondary" size="sm" aria-label="الوضع الليلي" aria-pressed={dark} onClick={onToggleTheme}>{dark ? <Sun size={15} /> : <Moon size={15} />}</Button>
        {can('archive.folders') && <Button variant="secondary" size="sm" disabled={!canWrite} onClick={() => setDialog({ kind: 'newfolder' })}><FolderPlus size={15} />مجلد جديد</Button>}
        {can('archive.upload') && <><Button variant="secondary" size="sm" disabled={!canWrite} onClick={() => fileInput.current?.click()}><Upload size={15} />رفع ملفات</Button>
          <input ref={fileInput} type="file" multiple hidden onChange={(e) => { if (e.target.files) void uploadFiles(e.target.files); e.target.value = ''; }} />
          <Button variant="primary" size="sm" disabled={!canWrite} onClick={() => setImportOpen({})}><FolderUp size={15} />استيراد مجلد</Button></>}
        {can('archive.scan') && <Button variant="secondary" size="sm" onClick={onOpenScanner}>🖨️ اسكنر</Button>}
      </div>

      <div className="flex flex-1 min-h-0 gap-2 mt-2 relative">
        {/* tree */}
        <aside className={`rounded-ui-md border border-ui-border bg-ui-surface p-2 overflow-auto shrink-0 ${treeOpen ? 'fixed inset-y-0 start-0 z-[60] w-72' : 'hidden md:block'} md:static md:w-64`} aria-label="شجرة المجلدات">
          {treeOpen && <Button variant="secondary" size="sm" className="mb-2 md:hidden" onClick={() => setTreeOpen(false)}><X size={14} />إغلاق</Button>}
          {([['folder', 'كل الملفات', Folder], ['favorites', 'المفضلة', Star], ['recent', 'الحديثة', Clock]] as const).map(([v, l, Ic]) => (
            <div key={v} className={`${itemClass(view === v && (v !== 'folder' || folderId === null))} flex items-center gap-2 px-2 py-1.5 text-sm cursor-pointer`} onClick={() => go(null, v)}
              onDragOver={v === 'folder' ? (e) => { if (e.dataTransfer.types.includes('application/x-dms')) e.preventDefault(); } : undefined} onDrop={v === 'folder' ? (e) => dropOnFolder(e, null) : undefined}><Ic size={15} />{l}</div>))}
          {(can('archive.restore') || can('archive.delete')) && <div className={`${itemClass(view === 'trash')} flex items-center gap-2 px-2 py-1.5 text-sm cursor-pointer`} onClick={() => go(null, 'trash')}><Trash2 size={15} />سلة المحذوفات</div>}
          <hr className="my-2" style={{ borderColor: 'var(--ui-border)' }} />
          {(byParent.get(null) ?? []).map((f) => treeNode(f, 0))}
          {!tree.length && <div className="text-ui-muted text-xs p-2">لا توجد مجلدات بعد</div>}
        </aside>
        {treeOpen && <div className="fixed inset-0 z-[55] bg-black/40 md:hidden" onClick={() => setTreeOpen(false)} />}

        {/* content */}
        <section aria-label="محتويات المجلد" className="rounded-ui-md border border-ui-border bg-ui-surface flex-1 min-w-0 flex flex-col min-h-0" onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }} onDrop={dropFiles}
          onClick={() => setSel(new Set())} onContextMenu={(e) => { if (view === 'folder') onCtx(e, null); }} onTouchStart={touchStart(null)} onTouchEnd={touchEnd}>
          {/* the selection bar lays OVER the breadcrumb row (never pushes the items down): a double click needs the folder to stay under the pointer after the first click selects it */}
          <div className="relative">
          <div className="px-3 py-2 flex flex-wrap items-center gap-1 text-sm border-b print:hidden" style={{ borderColor: 'var(--ui-border)' }} aria-label="مسار التنقل">
            {title ? <b>{title}</b> : crumbs.map((c, i) => (
              <React.Fragment key={c.id ?? 'root'}>
                {i > 0 && <ChevronLeft size={13} className="text-ui-muted" />}
                <button className={`px-1 rounded ${dropKey === `c:${c.id}` ? itemClass(false, true) : ''}`} onClick={(e) => { e.stopPropagation(); go(c.id); }}
                  onDragOver={(e) => { if (e.dataTransfer.types.includes('application/x-dms')) { e.preventDefault(); setDropKey(`c:${c.id}`); } }} onDragLeave={() => setDropKey(null)} onDrop={(e) => dropOnFolder(e, c.id)}>{c.name}</button>
              </React.Fragment>))}
            {typeFilter && <Badge className="ms-2">النوع: {typeFilter} <button onClick={() => setTypeFilter('')} aria-label="إزالة الفلتر">✕</button></Badge>}
            {busy && <span className="text-ui-muted ms-auto text-xs">جارٍ التحميل…</span>}
          </div>
          {selected.length > 0 && (
            <div className="absolute inset-x-0 top-0 z-10 min-h-full px-3 py-1.5 flex flex-wrap gap-2 items-center text-sm print:hidden" style={{ background: 'var(--ui-brand-soft)' }} onClick={(e) => e.stopPropagation()} data-testid="dms-selection-bar">
              <b>{selected.length} محدد</b>
              {view === 'trash' ? <>{can('archive.restore') && <Button variant="secondary" size="sm" onClick={() => restore(selected)}><Undo2 size={14} />استعادة</Button>}{can('archive.admin') && <Button variant="secondary" size="sm" className="text-ui-danger" onClick={() => purge(selected)}>حذف نهائي</Button>}</> : <>
                {selected.length === 1 && selected[0].kind === 'd' && can('archive.download') && <Button variant="secondary" size="sm" onClick={() => download((selected[0] as any).d)}><Download size={14} />تنزيل</Button>}
                {can('archive.move') && <><Button variant="secondary" size="sm" onClick={() => setClip({ mode: 'copy', ...keysToIds(selected) })}><Copy size={14} />نسخ</Button><Button variant="secondary" size="sm" onClick={() => setClip({ mode: 'cut', ...keysToIds(selected) })}><Scissors size={14} />قص</Button><Button variant="secondary" size="sm" onClick={() => setDialog({ kind: 'move' })}>نقل إلى…</Button></>}
                {can('archive.delete') && <Button variant="secondary" size="sm" className="text-ui-danger" onClick={() => trash(selected)}><Trash2 size={14} />حذف</Button>}</>}
              <Button variant="secondary" size="sm" className="ms-auto" onClick={() => setSel(new Set())}><X size={14} /></Button>
            </div>)}
          </div>
          <div className="flex-1 overflow-auto p-2" role="list" aria-label="محتوى المجلد">
            {mode === 'details' && items.length > 0 && <div className={`grid gap-2 px-2 pb-1 text-sm text-ui-muted print:hidden ${detailsCols}`}><span>الاسم</span><span className="max-[700px]:hidden">النوع</span><span>الحجم</span><span className="max-[700px]:hidden">التاريخ</span><span className="max-[700px]:hidden">المسؤول</span><span className="max-[700px]:hidden">الحالة</span></div>}
            <div className={mode === 'grid' ? 'flex flex-wrap gap-2' : 'flex flex-col'}>
              {items.map(renderItem)}
            </div>
            {view === 'search' && results && items.length > 0 && mode !== 'grid' && null}
            {view === 'search' && results && results.length > 0 && (
              <div className="mt-2 space-y-1">{results.filter((r) => r.snippet).slice(0, 50).map((r) => (
                <div key={`s${r.id}`} className="rounded-ui-md border border-ui-border bg-ui-surface p-2 text-sm cursor-pointer" onClick={(e) => { e.stopPropagation(); setPreviewId(r.id); }}>
                  <b>{r.name}</b>{r.where && <Badge className="ms-2">{r.where.label}</Badge>}<div className="text-ui-muted mt-0.5" dir="auto">{r.snippet}</div></div>))}</div>)}
            {!items.length && !busy && (
              <div className="text-ui-muted text-center py-16">{view === 'search' ? (q.trim().length < 2 ? 'اكتب كلمتين على الأقل للبحث' : 'لا توجد نتائج مطابقة') : view === 'trash' ? 'السلة فارغة' : view === 'folder' ? <>هذا المجلد فارغ.{can('archive.upload') && <div className="mt-2">اسحب ملفات أو مجلدات هنا، أو استخدم «استيراد مجلد».</div>}</> : 'لا توجد عناصر'}</div>)}
          </div>
          <div className="px-3 py-1.5 text-sm text-ui-muted border-t flex gap-4 print:hidden" style={{ borderColor: 'var(--ui-border)' }}>
            <span>{view === 'search' ? `${results?.length ?? 0} نتيجة` : `${data?.totals.folders ?? 0} مجلد · ${data?.totals.files ?? 0} ملف`}</span>
            {view !== 'search' && data?.hasMore && <Button variant="secondary" size="sm" data-testid="dms-more" disabled={busy} onClick={() => void loadMore()}>عرض المزيد ({data.documents.length} من {data.totals.files})</Button>}
            {view !== 'search' && <span>{fmtBytes(data?.totals.size ?? 0)}</span>}{clip && <span>الحافظة: {clip.docs.length + clip.folders.length} ({clip.mode === 'cut' ? 'قص' : 'نسخ'})</span>}
          </div>
        </section>
        {previewId && <PreviewPane id={previewId} onClose={() => setPreviewId(null)} onChanged={refresh} onGoFolder={(id) => { setPreviewId(null); go(id); }} />}
      </div>

      {/* context menu */}
      {menu && (
        <div className="fixed z-[80] min-w-[190px] rounded-ui-md border border-ui-border bg-ui-raised p-1 shadow-ui-2" data-testid="dms-context-menu" style={{ left: menu.x, top: menu.y }} role="menu" onClick={(e) => e.stopPropagation()}>
          {m?.kind === 'd' && view !== 'trash' && <>
            {M('معاينة', <Eye size={14} />, () => setPreviewId(m.d.id))}
            {M('تنزيل', <Download size={14} />, () => download(m.d), can('archive.download'))}
            {M(m.d.favorite ? 'إزالة من المفضلة' : 'إضافة للمفضلة', <Star size={14} />, () => toggleFav(m.d))}
            {M('إعادة تسمية', <Pencil size={14} />, () => setDialog({ kind: 'rename', item: m }), can('archive.edit'))}
            {M('نسخ', <Copy size={14} />, () => setClip({ mode: 'copy', ...keysToIds(selIts) }), can('archive.move'))}
            {M('قص', <Scissors size={14} />, () => setClip({ mode: 'cut', ...keysToIds(selIts) }), can('archive.move'))}
            {M('نقل إلى…', <FolderOpen size={14} />, () => setDialog({ kind: 'move', item: m }), can('archive.move'))}
            {M('حذف', <Trash2 size={14} />, () => trash(selIts), can('archive.delete'))}</>}
          {m?.kind === 'f' && view !== 'trash' && <>
            {M('فتح', <FolderOpen size={14} />, () => open(m))}
            {M('إعادة تسمية', <Pencil size={14} />, () => setDialog({ kind: 'rename', item: m }), can('archive.folders'))}
            {M('نسخ', <Copy size={14} />, () => setClip({ mode: 'copy', ...keysToIds(selIts) }), can('archive.move'))}
            {M('قص', <Scissors size={14} />, () => setClip({ mode: 'cut', ...keysToIds(selIts) }), can('archive.move'))}
            {M('تصدير كملف ZIP', <Download size={14} />, () => exportFolder(m.f.id, m.f.name), can('archive.export'))}
            {M('الصلاحيات', <ShieldCheck size={14} />, () => setDialog({ kind: 'acl', item: m }), can('archive.admin'))}
            {M('حذف', <Trash2 size={14} />, () => trash(selIts), can('archive.delete'))}</>}
          {m && view === 'trash' && <>{M('استعادة', <Undo2 size={14} />, () => restore(selIts), can('archive.restore'))}{M('حذف نهائي', <Trash2 size={14} />, () => purge(selIts), can('archive.admin'))}</>}
          {!m && <>
            {M('مجلد جديد', <FolderPlus size={14} />, () => setDialog({ kind: 'newfolder' }), can('archive.folders') && canWrite)}
            {M('لصق', <Clipboard size={14} />, paste, !!clip && canWrite)}
            {M('رفع ملفات', <Upload size={14} />, () => fileInput.current?.click(), can('archive.upload') && canWrite)}
            {M('استيراد مجلد', <FolderUp size={14} />, () => setImportOpen({}), can('archive.upload') && canWrite)}
            {M('تصدير المجلد الحالي', <Download size={14} />, () => exportFolder(folderId, data?.folder?.name ?? 'الأرشيف'), can('archive.export'))}</>}
        </div>)}

      {dialog?.kind === 'newfolder' && <PromptDialog title="مجلد جديد" label="اسم المجلد" onClose={() => setDialog(null)} onOk={(name) => { setDialog(null); void act(() => dms.post('folders', { parentId: folderId, name }), 'تم إنشاء المجلد'); }} />}
      {dialog?.kind === 'rename' && dialog.item && <PromptDialog title="إعادة تسمية" label="الاسم الجديد" initial={dialog.item.kind === 'f' ? dialog.item.f.name : dialog.item.d.name} onClose={() => setDialog(null)}
        onOk={(name) => { const it = dialog.item!; setDialog(null); void act(() => (it.kind === 'f' ? dms.patch(`folders/${it.f.id}`, { name }) : dms.patch(`documents/${it.d.id}`, { name })), 'تمت إعادة التسمية'); }} />}
      {(dialog?.kind === 'move' || dialog?.kind === 'copy') && <FolderPicker tree={tree} title="اختر المجلد الوجهة" onClose={() => setDialog(null)} onPick={(id) => { const its = dialog.item && !sel.has(dialog.item.key) ? [dialog.item] : selected; setDialog(null); moveTo(its, id, dialog.kind === 'copy'); }} />}
      {dialog?.kind === 'acl' && dialog.item?.kind === 'f' && <AclDialog folderId={dialog.item.f.id} name={dialog.item.f.name} onClose={() => setDialog(null)} />}
      {importOpen && <ImportDialog targetFolderId={folderId} targetName={data?.folder?.name ?? 'الأرشيف'} dropped={importOpen.dropped} onClose={() => { setImportOpen(null); void refresh(); }} />}
    </div>
  );
}
