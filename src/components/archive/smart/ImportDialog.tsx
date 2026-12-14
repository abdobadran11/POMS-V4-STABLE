import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '../../../ui';
import { CheckCircle2, FolderUp, Pause, Play, RefreshCw, Square, XCircle } from 'lucide-react';
import { dms, fmtBytes, fmtEta, sendRaw } from './dmsApi';
import { Modal } from './dialogs';
import { progressFill, progressTrack } from './explorerStyles';
import { numLocale } from '../../../lib/locale';

export interface DroppedEntry { entry?: any; file?: File; path?: string; handle?: any }
interface LocalFile { path: string; size: number; mtime: number; file: File }
interface Scan { dirs: string[]; files: LocalFile[]; skipped: number }
interface Row { id: string; path: string; size: number; status: string; error: string }
const CHUNK = 4 * 1024 * 1024;
const JUNK = /(^|\/)(thumbs\.db|desktop\.ini|\.ds_store|~\$[^/]*)$/i;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hasPicker = typeof window !== 'undefined' && 'showDirectoryPicker' in window;

async function readAllEntries(dir: any): Promise<any[]> {
  const reader = dir.createReader(); const all: any[] = [];
  for (;;) { const batch: any[] = await new Promise((res, rej) => reader.readEntries(res, rej)); if (!batch.length) break; all.push(...batch); }
  return all;
}
async function scanEntry(entry: any, prefix: string, out: Scan) {
  const path = prefix ? `${prefix}/${entry.name}` : entry.name;
  if (entry.isFile) {
    if (JUNK.test(path)) { out.skipped++; return; }
    const file: File = await new Promise((res, rej) => entry.file(res, rej)); out.files.push({ path, size: file.size, mtime: file.lastModified, file });
  } else if (entry.isDirectory) { out.dirs.push(path); for (const c of await readAllEntries(entry)) await scanEntry(c, path, out); }
}
async function scanHandle(handle: any, prefix: string, out: Scan) {
  const path = prefix ? `${prefix}/${handle.name}` : handle.name;
  if (handle.kind === 'file') {
    if (JUNK.test(path)) { out.skipped++; return; }
    const file: File = await handle.getFile(); out.files.push({ path, size: file.size, mtime: file.lastModified, file });
  } else { out.dirs.push(path); for await (const c of handle.values()) await scanHandle(c, path, out); }
}

export function ImportDialog({ targetFolderId, targetName, dropped, onClose }: { targetFolderId: string | null; targetName: string; dropped?: DroppedEntry[]; onClose: () => void }) {
  const [step, setStep] = useState<'choose' | 'scanning' | 'ready' | 'running' | 'done'>('choose');
  const [scan, setScan] = useState<Scan | null>(null);
  const [rootName, setRootName] = useState('');
  const [err, setErr] = useState('');
  const [sessions, setSessions] = useState<{ id: string; root_name: string; total_files: number }[]>([]);
  const [resumeId, setResumeId] = useState<string | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [paused, setPaused] = useState(false);
  const [stats, setStats] = useState({ done: 0, dup: 0, failed: 0, bytes: 0, total: 0, totalBytes: 0, speed: 0 });
  const ctl = useRef({ paused: false, cancelled: false, sid: '', bytes: 0, samples: [] as [number, number][] });
  const dirInput = useRef<HTMLInputElement>(null);
  const rowsRef = useRef<Map<string, Row>>(new Map());
  const lfRef = useRef<Map<string, LocalFile>>(new Map());

  useEffect(() => { void dms.get<{ sessions: typeof sessions }>('imports').then((r) => setSessions(r.sessions)).catch(() => undefined); }, []);
  const finishScan = (s: Scan, name: string) => { setScan(s); setRootName(name); setStep(s.files.length || s.dirs.length ? 'ready' : 'choose'); if (!s.files.length && !s.dirs.length) setErr('لم يتم العثور على ملفات'); };
  const fromDropped = useCallback(async (list: DroppedEntry[]) => {
    setStep('scanning'); const out: Scan = { dirs: [], files: [], skipped: 0 };
    try {
      for (const d of list) { if (d.entry) await scanEntry(d.entry, '', out); else if (d.handle) await scanHandle(d.handle, '', out); else if (d.file) out.files.push({ path: d.path ?? d.file.name, size: d.file.size, mtime: d.file.lastModified, file: d.file }); }
      finishScan(out, list.length === 1 ? (list[0].entry?.isDirectory ? list[0].entry.name : list[0].handle?.name ?? 'ملفات مرفوعة') : 'ملفات مرفوعة');
    } catch (e) { setErr(e instanceof Error ? e.message : 'تعذرت قراءة المجلد'); setStep('choose'); }
  }, []);
  useEffect(() => { if (dropped?.length) void fromDropped(dropped); }, [dropped, fromDropped]);

  const pick = async () => {
    setErr('');
    if (hasPicker) { try { const h = await (window as any).showDirectoryPicker({ mode: 'read' }); await fromDropped([{ handle: h }]); } catch (e: any) { if (e?.name !== 'AbortError') setErr(e?.message ?? 'تعذر فتح المجلد'); } }
    else dirInput.current?.click();
  };
  const fromInput = (files: FileList | null) => {
    if (!files?.length) return; const out: Scan = { dirs: [], files: [], skipped: 0 }; const dirs = new Set<string>();
    for (const f of Array.from(files)) { const p = (f as any).webkitRelativePath || f.name; if (JUNK.test(p)) { out.skipped++; continue; } out.files.push({ path: p, size: f.size, mtime: f.lastModified, file: f }); const parts = p.split('/'); for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join('/')); }
    out.dirs = [...dirs]; finishScan(out, ((files[0] as any).webkitRelativePath || '').split('/')[0] || 'ملفات');
  };

  const updateStats = () => {
    const c = ctl.current; const now = Date.now(); c.samples.push([now, c.bytes]); c.samples = c.samples.filter(([t]) => now - t < 10000);
    const [t0, b0] = c.samples[0]; const speed = now > t0 ? (c.bytes - b0) / ((now - t0) / 1000) : 0;
    const all = [...rowsRef.current.values()];
    setStats({ done: all.filter((r) => r.status === 'done').length, dup: all.filter((r) => r.status === 'duplicate').length, failed: all.filter((r) => r.status === 'failed').length, bytes: c.bytes, total: all.length, totalBytes: all.reduce((n, r) => n + r.size, 0), speed });
    setRows(all.filter((r) => r.status === 'failed'));
  };

  const uploadOne = async (sid: string, row: Row, lf: LocalFile) => {
    const c = ctl.current; let off = 0; row.status = 'uploading';
    const info = await dms.get<{ items: { id: string; offset: number }[] }>(`imports/${sid}?items=pending,uploading`).catch(() => null);
    off = info?.items.find((i) => i.id === row.id)?.offset ?? 0; c.bytes += off;
    try {
      while (off < lf.size || lf.size === 0) {
        while (c.paused && !c.cancelled) await sleep(300);
        if (c.cancelled) return;
        if (lf.size === 0) break;
        const end = Math.min(off + CHUNK, lf.size); let ok = false;
        for (let attempt = 0; attempt < 6 && !ok; attempt++) {
          try {
            const r = await sendRaw<{ offset?: number; error?: string }>('PUT', `imports/${sid}/items/${row.id}?offset=${off}`, lf.file.slice(off, end));
            if (r.status === 200) { c.bytes += (r.data.offset ?? end) - off; off = r.data.offset ?? end; ok = true; }
            else if (r.status === 409 && typeof r.data.offset === 'number') { if (r.data.error?.includes('متوقف')) { await sleep(500); continue; } c.bytes += r.data.offset - off; off = r.data.offset; ok = true; }
            else throw new Error(r.data?.error ?? `HTTP ${r.status}`);
          } catch (e) { if (attempt === 5) throw e; await sleep(1000 * (attempt + 1)); } // network drop: wait and retry from the server's offset
        }
        updateStats();
      }
      const done = await sendRaw<{ status: string; error?: string; offset?: number }>('POST', `imports/${sid}/items/${row.id}/complete`, new Blob([]));
      row.status = done.data?.status === 'done' || done.data?.status === 'duplicate' ? done.data.status : 'failed'; row.error = done.data?.error ?? '';
    } catch (e) { row.status = 'failed'; row.error = e instanceof Error ? e.message : 'خطأ في الشبكة'; }
    updateStats();
  };

  const start = async (existingSid?: string) => {
    if (!scan) return; setStep('running'); setErr(''); const c = ctl.current; c.cancelled = false; c.paused = false; c.bytes = 0; c.samples = []; setPaused(false);
    try {
      // The server first creates every folder (empty ones too), then one row per file. Large selections are sent in batches.
      let sid = existingSid ?? ''; const allFiles = scan.files; rowsRef.current = new Map(); lfRef.current = new Map();
      const batches: { dirs: string[]; files: LocalFile[] }[] = []; const B = 4000;
      for (let i = 0; i < Math.max(1, Math.ceil(allFiles.length / B)); i++) batches.push({ dirs: i === 0 ? scan.dirs : [], files: allFiles.slice(i * B, (i + 1) * B) });
      for (const b of batches) {
        const r = await dms.post<{ sessionId: string; mapped: { path: string; id: string; status: string }[]; rejected: { path: string; error: string }[] }>('imports',
          { sessionId: sid || undefined, rootName, targetFolderId, dirs: b.dirs, files: b.files.map((f) => ({ path: f.path, size: f.size, mtime: f.mtime })) });
        sid = r.sessionId; c.sid = sid;
        const byPath = new Map(b.files.map((f) => [f.path, f]));
        for (const m of r.mapped) { const lf = byPath.get(m.path)!; rowsRef.current.set(m.id, { id: m.id, path: m.path, size: lf.size, status: m.status, error: m.status === 'failed' ? 'مرفوض عند التسجيل' : '' }); lfRef.current.set(m.id, lf); }
        for (const x of r.rejected) rowsRef.current.set(`rej-${x.path}`, { id: `rej-${x.path}`, path: x.path, size: 0, status: 'failed', error: x.error });
      }
            for (const r of rowsRef.current.values()) if (r.status === 'done' || r.status === 'duplicate') c.bytes += r.size;
      updateStats();
      const queue = [...rowsRef.current.values()].filter((r) => ['pending', 'uploading'].includes(r.status) && lfRef.current.has(r.id));
      let idx = 0;
      const worker = async () => { for (;;) { if (c.cancelled) return; const row = queue[idx++]; if (!row) return; await uploadOne(sid, row, lfRef.current.get(row.id)!); } };
      await Promise.all([worker(), worker(), worker()]);
      if (!c.cancelled) { await dms.post(`imports/${sid}/finish`); setStep('done'); }
    } catch (e) { setErr(e instanceof Error ? e.message : 'تعذر الاستيراد'); setStep('ready'); }
  };
  const retryFailed = async () => {
    const c = ctl.current; const sid = c.sid; if (!sid) return; setStep('running'); c.cancelled = false; await dms.post(`imports/${sid}/retry-failed`).catch(() => undefined);
    const again = [...rowsRef.current.values()].filter((r) => r.status === 'failed' && lfRef.current.has(r.id) && !/ممنوع|أكبر/.test(r.error)); again.forEach((r) => { r.status = 'pending'; r.error = ''; }); updateStats();
    let i = 0; const w = async () => { for (;;) { const r = again[i++]; if (!r || c.cancelled) return; await uploadOne(sid, r, lfRef.current.get(r.id)!); } }; await Promise.all([w(), w(), w()]);
    await dms.post(`imports/${sid}/finish`).catch(() => undefined); setStep('done');
  };
  const togglePause = async () => { const c = ctl.current; c.paused = !c.paused; setPaused(c.paused); await dms.post(`imports/${c.sid}/${c.paused ? 'pause' : 'resume'}`).catch(() => undefined); };
  const cancel = async () => { if (!window.confirm('إلغاء الاستيراد؟ الملفات التي تم رفعها تبقى في الأرشيف، وملفاتك الأصلية لن تتأثر.')) return; ctl.current.cancelled = true; await dms.post(`imports/${ctl.current.sid}/cancel`).catch(() => undefined); setStep('done'); };

  const pct = stats.totalBytes ? Math.min(100, (stats.bytes / stats.totalBytes) * 100) : stats.total ? ((stats.done + stats.dup + stats.failed) / stats.total) * 100 : 0;
  const remaining = stats.total - stats.done - stats.dup - stats.failed;
  const totalSize = scan?.files.reduce((n, f) => n + f.size, 0) ?? 0;
  return (
    <Modal open onClose={step === 'running' ? () => undefined : onClose} title="استيراد مجلدات وملفات" wide>
      {step === 'choose' && <>
        <p className="text-[13px] text-ui-muted mb-3">الوجهة: <b>{targetName}</b>. يتم استيراد المجلد بكل مستوياته مع الحفاظ على الأسماء والهيكل والمجلدات الفارغة وتواريخ الملفات، وملفاتك الأصلية لا تتغير ولا تُحذف.</p>
        <div className="rounded-ui-md border border-ui-border bg-ui-surface p-8 text-center" style={{ borderStyle: 'dashed' }}>
          <FolderUp size={36} className="mx-auto text-ui-muted" /><div className="my-2 text-[13px]">اسحب المجلدات هنا أو اضغط للاختيار</div>
          <Button variant="primary" size="sm" onClick={() => void pick()}>اختيار مجلد</Button>
          {!hasPicker && <div className="text-[11px] text-ui-muted mt-2">هذا المتصفح لا يدعم المجلدات الفارغة. استخدم Edge أو Chrome لاستيراد كامل.</div>}
          <input ref={dirInput} type="file" hidden multiple {...({ webkitdirectory: '', directory: '' } as object)} onChange={(e) => fromInput(e.target.files)} />
        </div>
        {sessions.length > 0 && <div className="mt-4"><b className="text-[13px]">استيرادات غير مكتملة</b>{sessions.map((s) => (
          <div key={s.id} className="flex items-center gap-2 py-1 text-[13px]"><span className="flex-1">{s.root_name || 'بدون اسم'} · {s.total_files} ملف</span><Button variant="secondary" size="sm" onClick={() => { setResumeId(s.id); void pick(); }}><Play size={13} />استكمال (اختر نفس المجلد)</Button></div>))}</div>}
        {err && <div className="mt-3 text-[13px]" style={{ color: 'var(--ui-danger)' }}>{err}</div>}
      </>}
      {step === 'scanning' && <div className="py-10 text-center text-ui-muted">جارٍ قراءة محتوى المجلد…</div>}
      {step === 'ready' && scan && <>
        <div className="rounded-ui-md border border-ui-border bg-ui-surface p-3 text-[13px] grid grid-cols-3 gap-2 text-center"><div><b className="text-lg">{scan.files.length.toLocaleString(numLocale())}</b><div className="text-ui-muted">ملف</div></div><div><b className="text-lg">{scan.dirs.length.toLocaleString(numLocale())}</b><div className="text-ui-muted">مجلد</div></div><div><b className="text-lg">{fmtBytes(totalSize)}</b><div className="text-ui-muted">الحجم</div></div></div>
        {scan.skipped > 0 && <div className="text-[12px] text-ui-muted mt-2">تم تجاهل {scan.skipped} ملف نظام/مؤقت (Thumbs.db وغيره).</div>}
        <div className="text-[12px] text-ui-muted mt-2">الاسم الأعلى: <b>{rootName}</b> · الوجهة: <b>{targetName}</b></div>
        {err && <div className="mt-2 text-[13px]" style={{ color: 'var(--ui-danger)' }}>{err}</div>}
        <div className="flex gap-2 mt-4 justify-end"><Button variant="secondary" size="sm" onClick={() => { setScan(null); setStep('choose'); setResumeId(null); }}>رجوع</Button><Button variant="primary" size="sm" onClick={() => void start(resumeId ?? undefined)}><Play size={14} />{resumeId ? 'استكمال الاستيراد' : 'بدء الاستيراد'}</Button></div>
      </>}
      {(step === 'running' || step === 'done') && <>
        <div className={progressTrack} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}><i className={progressFill} style={{ width: `${step === 'done' ? 100 : pct}%` }} /></div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] mt-2"><b>{Math.round(step === 'done' ? 100 : pct)}%</b><span>{fmtBytes(stats.bytes)} / {fmtBytes(stats.totalBytes)}</span>
          {step === 'running' && <><span>السرعة: {fmtBytes(stats.speed)}/ث</span><span>المتبقي تقريباً: {fmtEta(stats.speed ? (stats.totalBytes - stats.bytes) / stats.speed : 0)}</span></>}</div>
        <div className="grid grid-cols-4 gap-2 mt-3 text-center text-[13px]">
          <div className="rounded-ui-md border border-ui-border bg-ui-surface p-2"><b style={{ color: 'var(--ui-success)' }}>{stats.done}</b><div className="text-ui-muted">ناجح</div></div><div className="rounded-ui-md border border-ui-border bg-ui-surface p-2"><b>{stats.dup}</b><div className="text-ui-muted">مكرر (مخزّن مرة واحدة)</div></div>
          <div className="rounded-ui-md border border-ui-border bg-ui-surface p-2"><b style={{ color: stats.failed ? 'var(--ui-danger)' : undefined }}>{stats.failed}</b><div className="text-ui-muted">فاشل</div></div><div className="rounded-ui-md border border-ui-border bg-ui-surface p-2"><b>{Math.max(0, remaining)}</b><div className="text-ui-muted">متبقٍ</div></div></div>
        {rows.length > 0 && <div className="mt-3 max-h-40 overflow-auto text-[12px] rounded-ui-md border border-ui-border bg-ui-surface p-2">{rows.slice(0, 200).map((r) => <div key={r.id} className="flex gap-2"><XCircle size={13} style={{ color: 'var(--ui-danger)' }} /><span className="truncate flex-1" dir="auto">{r.path}</span><span className="text-ui-muted">{r.error}</span></div>)}</div>}
        {err && <div className="mt-2 text-[13px]" style={{ color: 'var(--ui-danger)' }}>{err}</div>}
        <div className="flex gap-2 mt-4 justify-end">
          {step === 'running' && <><Button variant="secondary" size="sm" onClick={() => void togglePause()}>{paused ? <><Play size={14} />استئناف</> : <><Pause size={14} />إيقاف مؤقت</>}</Button><Button variant="secondary" size="sm" className="text-ui-danger" onClick={() => void cancel()}><Square size={14} />إلغاء</Button></>}
          {step === 'done' && <>{stats.failed > 0 && <Button variant="secondary" size="sm" onClick={() => void retryFailed()}><RefreshCw size={14} />إعادة محاولة الفاشلة فقط</Button>}<Button variant="primary" size="sm" onClick={onClose}><CheckCircle2 size={14} />تم</Button></>}
        </div>
      </>}
    </Modal>
  );
}
