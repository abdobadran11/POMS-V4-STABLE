import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Button, IconButton, Input, Select } from '../../../ui';
import { Download, History, Lock, Printer, Star, Unlock, X } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { useToast } from '../../../context/ToastContext';
import { CONF_LABELS, DmsDoc, INDEX_LABELS, dms, fetchBlob, fmtBytes, fmtDateTime, saveBlob, sendRaw } from './dmsApi';
import { watermarkClass } from './explorerStyles';

type Preview =
  | { kind: 'raw'; as: 'pdf' | 'image' | 'audio' | 'video' | 'pptx' } | { kind: 'html'; html: string } | { kind: 'text'; text: string }
  | { kind: 'sheets'; sheets: { name: string; rows: string[][]; truncated: boolean }[] } | { kind: 'slides'; slides: { label: string; text: string }[] }
  | { kind: 'zip'; entries: { name: string; size: number; dir: boolean; unsafe: boolean }[] } | { kind: 'none'; reason: string };
interface Detail {
  official?: boolean;
  document: DmsDoc & { confidentialityLabel: string }; versions: { version: number; size: number; name: string; note: string; created_by_name: string; created_at: string }[];
  links: { id: string; target_type: string; target_id: string; label: string }[]; classification: { suggestion: any; confidence: number; status: string } | null; folderName: string; watermark: string | null; previewKind: string; hasSearchable?: boolean;
}
const LINK_LABELS: Record<string, string> = { citizen: 'مواطن', request: 'طلب', ministry: 'جهة', letter: 'خطاب', outgoing: 'صادر', incoming: 'وارد', recommendation: 'تزكية', report: 'تقرير', employee: 'موظف', chat: 'محادثة' };

/** PowerPoint rendered locally in the browser (layout, images, shapes). Only the XML of the file is read: no macros or scripts run. Falls back to slide text. */
function PptxView({ id, blobUrl }: { id: string; blobUrl: string }) {
  const box = useRef<HTMLDivElement>(null); const [state, setState] = useState<'loading' | 'ok' | 'fallback'>('loading'); const [slides, setSlides] = useState<{ label: string; text: string }[]>([]);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { init } = await import('pptx-preview'); const buf = await (await fetch(blobUrl)).arrayBuffer(); if (!alive || !box.current) return;
        box.current.innerHTML = ''; const w = Math.max(320, Math.min(960, box.current.clientWidth - 16));
        await init(box.current, { width: w, height: Math.round((w * 9) / 16) }).preview(buf);
        if (!box.current.querySelector('.pptx-preview-slide-wrapper')) throw new Error('renderer drew no slides'); // some decks (e.g. several slide layouts) are not supported by the renderer
        if (alive) setState('ok');
      } catch (e) {
        console.warn('pptx render failed, showing slide text', e);
        const r = await dms.get<{ pages: { label: string; text: string }[] }>(`documents/${id}/pages`).catch(() => ({ pages: [] })); if (alive) { setSlides(r.pages); setState('fallback'); }
      }
    })();
    return () => { alive = false; };
  }, [id, blobUrl]);
  return (<div className="p-2"><div ref={box} data-testid="pptx-render" style={{ display: state === 'fallback' ? 'none' : 'block' }} />{state === 'loading' && <div className="p-4 text-center text-ui-muted">جارٍ عرض الشرائح…</div>}
    {state === 'fallback' && <div className="space-y-2"><div className="text-[11px] text-ui-muted">تعذر عرض التصميم، تُعرض نصوص الشرائح.</div>{slides.map((s) => <div key={s.label} className="rounded-ui-md border border-ui-border bg-ui-surface p-3"><Badge>{s.label}</Badge><div className="text-[13px] whitespace-pre-wrap mt-1" dir="auto">{s.text}</div></div>)}</div>}</div>);
}

/** Video with an honest fallback: if this browser cannot decode the codec, say so and keep the download available. */
function VideoView({ url, name }: { url: string; name: string }) {
  const [bad, setBad] = useState(false);
  return bad ? <div className="p-8 text-center text-ui-muted">هذا المتصفح لا يستطيع تشغيل ترميز الفيديو ({name}). نزّل الملف لتشغيله ببرنامج مناسب.</div>
    : <video controls src={url} className="w-full max-h-full" onError={() => setBad(true)} />;
}

export function PreviewPane({ id, onClose, onChanged, onGoFolder }: { id: string; onClose: () => void; onChanged: () => void; onGoFolder: (id: string | null) => void }) {
  const { hasPermission: can } = useAuth();
  const { showToast } = useToast();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [tab, setTab] = useState<'view' | 'info' | 'text' | 'versions'>('view');
  const [pages, setPages] = useState<{ page_no: number; label: string; text: string }[] | null>(null);
  const [sheet, setSheet] = useState(0);
  const [err, setErr] = useState('');
  const [edit, setEdit] = useState<{ title: string; description: string; category: string; keywords: string; confidentiality: number; docDate: string; issueNo: string } | null>(null);
  const verInput = useRef<HTMLInputElement>(null);
  const urlRef = useRef<string | null>(null);

  const load = useCallback(async () => {
    setErr(''); setPreview(null); setPages(null); setTab('view');
    if (urlRef.current) { URL.revokeObjectURL(urlRef.current); urlRef.current = null; setBlobUrl(null); }
    try {
      const d = await dms.get<Detail>(`documents/${id}`); setDetail(d);
      setEdit({ title: d.document.title, description: d.document.description, category: d.document.category, keywords: d.document.keywords.join('، '), confidentiality: d.document.confidentiality, docDate: d.document.doc_date?.slice(0, 10) ?? '', issueNo: d.document.issue_no });
      const kind = d.previewKind;
      if (kind === 'tiff') { const b = await fetchBlob(`documents/${id}/preview`); urlRef.current = URL.createObjectURL(b); setBlobUrl(urlRef.current); setPreview({ kind: 'raw', as: 'image' }); return; }
      const p = (await dms.get<{ preview: Preview }>(`documents/${id}/preview`)).preview; setPreview(p);
      if (p.kind === 'raw') { const b = await fetchBlob(`documents/${id}/content?inline=1`); urlRef.current = URL.createObjectURL(b); setBlobUrl(urlRef.current); }
    } catch (e) { setErr(e instanceof Error ? e.message : 'تعذر فتح المستند'); }
  }, [id]);
  useEffect(() => { void load(); return () => { if (urlRef.current) URL.revokeObjectURL(urlRef.current); }; }, [load]);
  useEffect(() => { if (tab === 'text' && !pages) void dms.get<{ pages: typeof pages }>(`documents/${id}/pages`).then((r) => setPages(r.pages ?? [])).catch(() => setPages([])); }, [tab, pages, id]);

  const d = detail?.document; const locked = !!d?.locked && !can('archive.admin');
  const save = async () => { if (!edit) return; try { await dms.patch(`documents/${id}`, { title: edit.title, description: edit.description, category: edit.category, keywords: edit.keywords.split(/[,،]/).map((k) => k.trim()).filter(Boolean), confidentiality: edit.confidentiality, docDate: edit.docDate || null, issueNo: edit.issueNo }); showToast('تم الحفظ', 'success'); await load(); onChanged(); } catch (e) { showToast(e instanceof Error ? e.message : 'تعذر الحفظ', 'error'); } };
  const print = async () => {
    if (!blobUrl) { showToast('الطباعة متاحة للملفات المعروضة مباشرة (PDF والصور)', 'warning'); return; }
    try { await dms.post(`documents/${id}/print-log`); }
    catch { showToast('تعذّر تسجيل طلب الطباعة. حاول مرة أخرى.', 'error'); return; }
    const w = window.open('', '_blank'); if (!w) return;
    const mark = detail?.watermark ? `<div style="position:fixed;inset:0;display:flex;flex-wrap:wrap;opacity:.15;font:700 22px sans-serif;transform:rotate(-20deg);pointer-events:none">${Array(60).fill(`<span style="padding:30px">${detail.watermark.replace(/</g, '&lt;')}</span>`).join('')}</div>` : '';
    w.document.write(`<title>${d?.name ?? ''}</title><body style="margin:0">${preview?.kind === 'raw' && preview.as === 'pdf' ? `<iframe src="${blobUrl}" style="border:0;width:100vw;height:100vh"></iframe>` : `<img src="${blobUrl}" style="max-width:100%">`}${mark}</body>`); w.document.close(); setTimeout(() => w.print(), 800);
  };
  const newVersion = async (f: File) => { const r = await sendRaw<{ version?: number; error?: string }>('POST', `documents/${id}/versions?name=${encodeURIComponent(f.name)}`, f); if (r.status === 200) { showToast(`تم إنشاء الإصدار ${r.data.version}`, 'success'); await load(); onChanged(); } else showToast(r.data?.error ?? 'تعذر رفع الإصدار', 'error'); };
  const restoreVersion = async (v: number) => { if (!window.confirm(`استعادة الإصدار ${v} كإصدار جديد؟`)) return; await dms.post(`documents/${id}/versions/${v}/restore`).then(() => { showToast('تمت الاستعادة', 'success'); void load(); onChanged(); }).catch((e) => showToast(e.message, 'error')); };

  const body = () => {
    if (err) return <div className="p-6 text-center" style={{ color: 'var(--ui-danger)' }}>{err}</div>;
    if (!preview || !d) return <div className="p-6 text-center text-ui-muted">جارٍ التحميل…</div>;
    switch (preview.kind) {
      case 'raw': if (!blobUrl) return <div className="p-6 text-center text-ui-muted">جارٍ تحميل الملف…</div>;
        return preview.as === 'pptx' ? <PptxView id={id} blobUrl={blobUrl} /> : preview.as === 'pdf' ? <iframe title={d.name} src={blobUrl} className="w-full h-full border-0 bg-white" /> : preview.as === 'image' ? <div className="p-2 flex justify-center"><img src={blobUrl} alt={d.name} className="max-w-full" /></div>
          : preview.as === 'audio' ? <div className="p-6"><audio controls src={blobUrl} className="w-full" /></div> : <VideoView url={blobUrl} name={d.name} />;
      case 'html': return <iframe title={d.name} sandbox="" srcDoc={`<meta charset="utf-8"><style>body{font-family:Cairo,Tahoma,sans-serif;padding:16px;line-height:1.8;direction:rtl;background:#fff;color:#111}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px}img{max-width:100%}</style>${preview.html}`} className="w-full h-full border-0 bg-white" />;
      case 'text': return <pre className="p-4 text-[13px] whitespace-pre-wrap break-words" dir="auto">{preview.text || '(لا يوجد نص)'}</pre>;
      case 'sheets': { const sh = preview.sheets[Math.min(sheet, preview.sheets.length - 1)]; return (
        <div className="p-2"><div className="flex gap-1 flex-wrap mb-2">{preview.sheets.map((s, i) => <Button key={s.name} size="sm" variant={i === sheet ? 'primary' : 'secondary'} aria-pressed={i === sheet} onClick={() => setSheet(i)}>{s.name}</Button>)}</div>
          <div className="overflow-auto"><table className="text-[12px] border-collapse"><tbody>{sh?.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={i === 0 ? 'font-bold' : ''} style={{ border: '1px solid var(--ui-border)', padding: '3px 8px' }}>{c}</td>)}</tr>)}</tbody></table></div>
          {sh?.truncated && <div className="text-[12px] text-ui-muted mt-2">عُرضت أول 300 صف فقط. نزّل الملف لرؤية الباقي.</div>}</div>); }
      case 'slides': return <div className="p-3 space-y-2">{preview.slides.map((s) => <div key={s.label} className="rounded-ui-md border border-ui-border bg-ui-surface p-3"><Badge className="mb-1">{s.label}</Badge><div className="text-[13px] whitespace-pre-wrap" dir="auto">{s.text || '(بدون نص)'}</div></div>)}<div className="text-[11px] text-ui-muted">المعاينة نصية: لا تُعرض التصميمات والصور داخل الشرائح.</div></div>;
      case 'zip': return <div className="p-3 text-[13px]">{preview.entries.map((e) => <div key={e.name} className="flex gap-2 py-0.5" dir="auto"><span className="flex-1 truncate">{e.dir ? '📁' : '📄'} {e.name}</span>{e.unsafe && <Badge tone="danger">مسار غير آمن</Badge>}<span className="text-ui-muted">{e.dir ? '' : fmtBytes(e.size)}</span></div>)}</div>;
      default: return <div className="p-8 text-center text-ui-muted">{preview.reason}<div className="mt-3">{can('archive.download') && d && <Button variant="primary" size="sm" onClick={() => void saveBlob(`documents/${d.id}/content`, d.name)}><Download size={14} />تنزيل الملف</Button>}</div></div>;
    }
  };
  const inp = (label: string, key: keyof NonNullable<typeof edit>, type = 'text') => edit && (
    <label className="block text-[12px] text-ui-muted mb-2">{label}<Input type={type} className="mt-0.5" disabled={locked || !can('archive.edit')} value={String(edit[key])} onChange={(e) => setEdit({ ...edit, [key]: e.target.value })} /></label>);

  return (
    <aside className="rounded-ui-md border border-ui-border bg-ui-surface flex flex-col min-h-0 fixed inset-0 z-[65] md:static md:inset-auto md:w-[460px] lg:w-[560px] shrink-0" aria-label="معاينة المستند">
      <div className="p-2 flex items-center gap-2 border-b print:hidden" style={{ borderColor: 'var(--ui-border)' }}>
        <div className="flex-1 min-w-0"><div className="font-bold truncate" dir="auto">{d?.name ?? '…'}</div><div className="text-[11px] text-ui-muted">{d?.archive_no} · v{d?.version} · {d && fmtBytes(d.size)}</div></div>
        {d && <IconButton label="مفضلة" variant="secondary" size="sm" onClick={() => void dms.post(`documents/${id}/favorite`).then(() => { void load(); onChanged(); })}><Star size={14} fill={detail && (detail.document as any).favorite ? 'currentColor' : 'none'} /></IconButton>}
        {can('archive.print') && <IconButton label="طباعة" variant="secondary" size="sm" onClick={() => void print()}><Printer size={14} /></IconButton>}
        {can('archive.download') && d && <IconButton label="تنزيل" variant="secondary" size="sm" onClick={() => void saveBlob(`documents/${d.id}/content`, d.name).catch((e) => showToast(e.message, 'error'))}><Download size={14} /></IconButton>}
        <IconButton label="إغلاق المعاينة" variant="secondary" size="sm" onClick={onClose}><X size={14} /></IconButton>
      </div>
      <div className="px-2 pt-2 flex gap-1 flex-wrap print:hidden">{([['view', 'معاينة'], ['info', 'البيانات'], ['text', 'النص المستخرج'], ['versions', `الإصدارات (${detail?.versions.length ?? 0})`]] as const).map(([k, l]) => <Button key={k} size="sm" variant={tab === k ? 'primary' : 'secondary'} aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</Button>)}</div>
      <div className="flex-1 min-h-0 overflow-auto relative mt-2" style={{ minHeight: 240 }}>
        {tab === 'view' && <div className="h-full relative">{body()}{detail?.watermark && <div className={watermarkClass} data-testid="dms-watermark" aria-hidden>{Array.from({ length: 40 }).map((_, i) => <span key={i}>{detail.watermark}</span>)}</div>}</div>}
        {tab === 'info' && d && edit && (
          <div className="p-3 text-[13px]">
            <div className="flex flex-wrap gap-2 mb-3">
              <Badge>{CONF_LABELS[d.confidentiality]}</Badge><Badge>{d.status === 'final' ? 'معتمد' : 'مسودة'}</Badge>
              <Badge>الفهرسة: {INDEX_LABELS[d.index_status] ?? d.index_status}</Badge>{d.source === 'scan' && <Badge>ممسوح ضوئياً</Badge>}
              <Button variant="secondary" size="sm" onClick={() => onGoFolder(d.folder_id)}>📁 {detail?.folderName}</Button></div>
            {d.index_error && <div className="text-[12px] mb-2" style={{ color: 'var(--ui-warn)' }}>{d.index_error}</div>}
            {d.summary && <div className="rounded-ui-md border border-ui-border bg-ui-surface p-2 mb-3 text-[12px]" dir="auto"><b>ملخص آلي:</b> {d.summary}</div>}
            {inp('العنوان', 'title')}{inp('الوصف', 'description')}{inp('التصنيف', 'category')}{inp('الكلمات المفتاحية (مفصولة بفاصلة)', 'keywords')}{inp('تاريخ المستند', 'docDate', 'date')}{inp('رقم الصادر/الوارد', 'issueNo')}
            <label className="block text-[12px] text-ui-muted mb-2">درجة السرية<Select className="mt-0.5" disabled={locked || !can('archive.edit')} value={edit.confidentiality} onChange={(e) => setEdit({ ...edit, confidentiality: Number(e.target.value) })}>{CONF_LABELS.map((l, i) => <option key={l} value={i}>{l}</option>)}</Select></label>
            <div className="text-[12px] text-ui-muted mb-2">المسؤول: {d.owner_name} · الرفع: {fmtDateTime(d.created_at)} · التعديل: {fmtDateTime(d.updated_at)}{d.source_modified_at && <> · تاريخ الملف الأصلي: {fmtDateTime(d.source_modified_at)}</>}</div>
            <div className="text-[11px] text-ui-muted mb-2 break-all" dir="ltr">SHA-256: {d.sha256}</div>
            {detail && detail.links.length > 0 && <div className="mb-3"><b className="text-[12px]">الارتباطات:</b><div className="flex flex-wrap gap-1 mt-1">{detail.links.map((l) => l.target_type === 'request' && can('requests.view')
              ? <Button key={l.id} size="sm" variant="secondary" aria-label={`فتح الطلب ${l.label || l.target_id}`} onClick={() => window.dispatchEvent(new CustomEvent('poms:open-request', { detail: l.target_id }))}>{LINK_LABELS.request}: {l.label || l.target_id} — فتح الطلب</Button>
              : <Badge key={l.id}>{LINK_LABELS[l.target_type] ?? l.target_type}: {l.label || l.target_id}</Badge>)}</div></div>}
            <div className="flex gap-2 flex-wrap">
              {can('archive.edit') && <Button variant="primary" size="sm" disabled={locked} onClick={() => void save()}>حفظ البيانات</Button>}
              {can('archive.edit') && !d.locked && <Button variant="secondary" size="sm" onClick={() => void dms.post(`documents/${id}/lock`).then(() => { showToast('تم اعتماد المستند وقفله', 'success'); void load(); onChanged(); })}><Lock size={14} />اعتماد وقفل</Button>}
              {d.locked && can('archive.admin') && <Button variant="secondary" size="sm" onClick={() => void dms.post(`documents/${id}/unlock`).then(() => { void load(); onChanged(); })}><Unlock size={14} />فك القفل</Button>}
              {detail?.official && can('archive.download') && can('archive.download_original') && (
                <Button variant="secondary" size="sm" onClick={() => void saveBlob(`documents/${id}/content?original=1`, d.name)
                  .catch((e) => showToast(e.message, 'error'))}>تنزيل أصل الخطاب الرسمي</Button>
              )}
              {detail?.hasSearchable && can('archive.download') && <Button variant="secondary" size="sm" onClick={() => void saveBlob(`documents/${id}/searchable`, `${d.name.replace(/\.pdf$/i, '')} (قابل للبحث).pdf`).catch((e) => showToast(e.message, 'error'))}>تنزيل نسخة قابلة للبحث (OCR)</Button>}
              {can('archive.admin') && <Button variant="secondary" size="sm" onClick={() => void dms.post('reindex', { documentId: id }).then(() => showToast('تمت جدولة إعادة الفهرسة', 'success'))}>إعادة فهرسة</Button>}
            </div>
            {detail?.official && <p className="text-[12px] text-ui-muted mt-2">المعاينة والتنزيل العادي يعرضان نسخة تحمل كود تتبع.</p>}
            {d.locked && <div className="text-[12px] text-ui-muted mt-2">المستند معتمد ومحمي من التعديل غير المصرح به.</div>}
          </div>)}
        {tab === 'text' && <div className="p-3 space-y-2 text-[13px]">{!pages ? 'جارٍ التحميل…' : pages.length === 0 ? <div className="text-ui-muted">{d?.index_status === 'unsupported' ? 'استخراج النص غير متاح لهذه الصيغة.' : d?.index_status === 'failed' ? `فشلت الفهرسة: ${d.index_error}` : 'لا يوجد نص مستخرج.'}</div> : pages.map((p) => <div key={p.page_no}><Badge>{p.label}</Badge><div className="whitespace-pre-wrap mt-1" dir="auto">{p.text}</div></div>)}</div>}
        {tab === 'versions' && detail && (
          <div className="p-3 text-[13px] space-y-2">{detail.versions.map((v) => (
            <div key={v.version} className="rounded-ui-md border border-ui-border bg-ui-surface p-2 flex items-center gap-2"><History size={14} /><div className="flex-1 min-w-0"><b>الإصدار {v.version}</b>{v.version === d?.version && <Badge className="ms-2">الحالي</Badge>}<div className="text-[11px] text-ui-muted truncate">{v.created_by_name} · {fmtDateTime(v.created_at)} · {fmtBytes(v.size)} {v.note && `· ${v.note}`}</div></div>
              {can('archive.download') && <IconButton label="تنزيل الإصدار" variant="secondary" size="sm" onClick={() => void saveBlob(`documents/${id}/content?version=${v.version}`, v.name)}><Download size={13} /></IconButton>}
              {can('archive.edit') && v.version !== d?.version && <Button variant="secondary" size="sm" disabled={locked} onClick={() => void restoreVersion(v.version)}>استعادة</Button>}</div>))}
            {can('archive.edit') && <><input ref={verInput} type="file" hidden onChange={(e) => { if (e.target.files?.[0]) void newVersion(e.target.files[0]); e.target.value = ''; }} /><Button variant="primary" size="sm" disabled={locked} onClick={() => verInput.current?.click()}>رفع إصدار جديد</Button></>}</div>)}
      </div>
    </aside>
  );
}
