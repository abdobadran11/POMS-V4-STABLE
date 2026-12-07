import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Button, IconButton, Input, Select } from '../../../ui';
import { ArrowLeft, ArrowRight, Crop, RotateCcw, RotateCw, ScanLine, Sparkles, Trash2, Upload, Wand2 } from 'lucide-react';
import { TreeFolder, dms, fetchBlob, sendRaw } from './dmsApi';
import { FolderPicker, Modal } from './dialogs';
import { useToast } from '../../../context/ToastContext';

interface Device { id: string; name: string }
interface Devices { driver: string; available: boolean; devices: Device[]; error: string; os: string; note: string }

/** Image helpers run in the browser (canvas): rotate, crop, contrast/brightness, deskew, blank-page detection. */
const loadImg = (url: string) => new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
const toBlob = (c: HTMLCanvasElement) => new Promise<Blob>((res) => c.toBlob((b) => res(b!), 'image/png'));
function gray(img: HTMLImageElement, max = 300) { const k = Math.min(1, max / Math.max(img.width, img.height)); const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k)); const x = c.getContext('2d')!; x.drawImage(img, 0, 0, c.width, c.height); const d = x.getImageData(0, 0, c.width, c.height).data; const g = new Float32Array(c.width * c.height); for (let i = 0; i < g.length; i++) g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; return { g, w: c.width, h: c.height }; }
export function isBlank(img: HTMLImageElement) { const { g } = gray(img, 200); let m = 0; for (const v of g) m += v; m /= g.length; let s = 0; for (const v of g) s += (v - m) ** 2; return Math.sqrt(s / g.length) < 12 && m > 150; }
export function estimateSkew(img: HTMLImageElement) { // projection-profile search over ±6°
  const { g, w, h } = gray(img, 260); let best = 0; let bestScore = -1;
  for (let a = -6; a <= 6; a += 0.5) { const t = Math.tan((a * Math.PI) / 180); const rows = new Float32Array(h * 2); for (let y = 0; y < h; y++) for (let x = 0; x < w; x += 2) { if (g[y * w + x] < 140) { const yy = Math.round(y + (x - w / 2) * t); if (yy >= 0 && yy < h) rows[yy]++; } } let sc = 0; for (let y = 1; y < h; y++) sc += (rows[y] - rows[y - 1]) ** 2; if (sc > bestScore) { bestScore = sc; best = a; } }
  return best;
}
async function transform(url: string, op: { rotate?: number; crop?: { x: number; y: number; w: number; h: number }; contrast?: number; brightness?: number; bw?: boolean }) {
  const img = await loadImg(url); const r = ((op.rotate ?? 0) % 360 + 360) % 360; const ang = (op.rotate ?? 0) * Math.PI / 180; const sw = op.crop ? op.crop.w * img.width : img.width; const sh = op.crop ? op.crop.h * img.height : img.height;
  const c = document.createElement('canvas'); const quarter = r % 180 === 90 && Math.abs((op.rotate ?? 0) % 90) === 0; const vertical = quarter;
  const W = vertical ? sh : Math.abs(sw * Math.cos(ang)) + Math.abs(sh * Math.sin(ang)); const H = vertical ? sw : Math.abs(sw * Math.sin(ang)) + Math.abs(sh * Math.cos(ang));
  c.width = Math.round(W); c.height = Math.round(H); const x = c.getContext('2d')!; x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.translate(c.width / 2, c.height / 2); x.rotate(ang);
  x.filter = `contrast(${op.contrast ?? 1}) brightness(${op.brightness ?? 1})${op.bw ? ' grayscale(1)' : ''}`;
  if (op.crop) x.drawImage(img, op.crop.x * img.width, op.crop.y * img.height, sw, sh, -sw / 2, -sh / 2, sw, sh); else x.drawImage(img, -sw / 2, -sh / 2);
  return toBlob(c);
}

/** Scanner plugged into THIS computer, through the local POMS Scan Bridge (see tools/scan-bridge). The user pairs once with a code and confirms every scan. */
function BridgePanel({ busy, onImage }: { busy: boolean; onImage: (b: Blob) => Promise<void> }) {
  const { showToast } = useToast();
  const [url, setUrl] = useState(() => { try { return window.localStorage.getItem('poms_bridge_url') || 'http://127.0.0.1:8765'; } catch { return 'http://127.0.0.1:8765'; } });
  const [token, setToken] = useState<string | null>(null); const [code, setCode] = useState(''); const [devices, setDevices] = useState<Device[]>([]);
  const [o, setO] = useState({ device: '', dpi: 200, mode: 'gray', source: 'flatbed' }); const [state, setState] = useState<'idle' | 'busy'>('idle'); const [err, setErr] = useState('');
  const call = async (p: string, init: RequestInit = {}) => { const r = await fetch(`${url}${p}`, { ...init, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init.headers ?? {}) } }); if (!r.ok) throw new Error((await r.json().catch(() => ({ error: `HTTP ${r.status}` }))).error); return r; };
  const pair = async () => { setErr(''); try { const r = await (await call('/pair', { method: 'POST', body: JSON.stringify({ code }) })).json(); setToken(r.token); try { window.localStorage.setItem('poms_bridge_url', url); } catch { /* ignore */ } const d = await (await fetch(`${url}/devices`, { headers: { Authorization: `Bearer ${r.token}` } })).json(); setDevices(d.devices ?? []); if (d.devices?.[0]) setO((x) => ({ ...x, device: d.devices[0].id })); if (!d.devices?.length) setErr(d.error || 'لا يوجد اسكنر متصل بهذا الجهاز'); } catch (e) { setErr(e instanceof Error && e.message !== 'Failed to fetch' ? e.message : 'تعذر الاتصال بالجسر. تأكد أنه يعمل على هذا الجهاز وأن عنوان الخادم مسموح له.'); } };
  const scan = async () => {
    if (!window.confirm('هل تسمح ببدء المسح الآن بالاسكنر المتصل بهذا الجهاز؟')) return; // explicit user consent for every scan
    setState('busy'); setErr('');
    try { const c = await (await call('/consent', { method: 'POST', body: '{}' })).json(); const r = await call('/scan', { method: 'POST', body: JSON.stringify({ ...o, consent: c.consent }) }); await onImage(await r.blob()); } catch (e) { setErr(e instanceof Error ? e.message : 'فشل المسح'); showToast('فشل المسح من هذا الجهاز', 'error'); } finally { setState('idle'); }
  };
  return (
    <div className="rounded-ui-md border border-ui-border bg-ui-surface p-3" aria-label="اسكنر هذا الجهاز">
      <b>اسكنر هذا الجهاز (عبر POMS Scan Bridge)</b>
      <div className="text-[12px] text-ui-muted mt-1">شغّل الجسر على هذا الكمبيوتر ثم أدخل رمز الاقتران الظاهر فيه. الجسر لا يقبل أوامر من أي موقع آخر، وكل عملية مسح تحتاج موافقتك.</div>
      {!token ? (
        <div className="flex flex-wrap gap-2 mt-2"><Input style={{ maxWidth: 230 }} dir="ltr" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="عنوان الجسر" /><Input style={{ maxWidth: 140 }} dir="ltr" inputMode="numeric" maxLength={6} placeholder="رمز الاقتران" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} aria-label="رمز الاقتران" /><Button variant="secondary" size="sm" disabled={code.length !== 6} onClick={() => void pair()}>اقتران</Button></div>
      ) : (
        <div className="flex flex-wrap gap-2 mt-2 items-end">
          <Select style={{ maxWidth: 220 }} value={o.device} onChange={(e) => setO({ ...o, device: e.target.value })} aria-label="اسكنر الجهاز">{devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</Select>
          <Select style={{ maxWidth: 110 }} value={o.dpi} onChange={(e) => setO({ ...o, dpi: Number(e.target.value) })}>{[100, 150, 200, 300, 400, 600].map((d) => <option key={d} value={d}>{d} DPI</option>)}</Select>
          <Select style={{ maxWidth: 110 }} value={o.mode} onChange={(e) => setO({ ...o, mode: e.target.value })}><option value="color">ملوّن</option><option value="gray">رمادي</option><option value="bw">أبيض وأسود</option></Select>
          <Button variant="primary" size="sm" disabled={!o.device || busy || state === 'busy'} onClick={() => void scan()}><ScanLine size={15} />مسح من هذا الجهاز</Button></div>)}
      {err && <div className="text-[12px] mt-2" style={{ color: 'var(--ui-danger)' }}>{err}</div>}
    </div>
  );
}

export function ScannerCenter({ onSaved }: { onSaved: () => void }) {
  const { showToast } = useToast();
  const [dev, setDev] = useState<Devices | null>(null);
  const [opt, setOpt] = useState({ device: '', dpi: 200, mode: 'gray', source: 'flatbed' });
  const [sid, setSid] = useState<string | null>(null);
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [busy, setBusy] = useState('');
  const [editing, setEditing] = useState<number | null>(null);
  const [save, setSave] = useState({ name: '', format: 'pdf', requestNumber: '', nationalId: '', ocr: true });
  const [folder, setFolder] = useState<{ id: string | null; name: string }>({ id: null, name: 'الأرشيف (الجذر)' });
  const [picker, setPicker] = useState(false);
  const [tree, setTree] = useState<TreeFolder[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const urls = useRef<string[]>([]);

  useEffect(() => { void dms.get<Devices>('scanner/devices').then((d) => { setDev(d); if (d.devices[0]) setOpt((o) => ({ ...o, device: d.devices[0].id })); }).catch(() => undefined); void dms.get<{ folders: TreeFolder[] }>('tree').then((r) => setTree(r.folders)).catch(() => undefined); }, []);
  const ensure = useCallback(async () => { if (sid) return sid; const r = await dms.post<{ sessionId: string }>('scanner/sessions'); setSid(r.sessionId); return r.sessionId; }, [sid]);
  const refreshThumbs = useCallback(async (s: string, count: number) => { urls.current.forEach(URL.revokeObjectURL); const next: string[] = []; for (let i = 0; i < count; i++) next.push(URL.createObjectURL(await fetchBlob(`scanner/sessions/${s}/pages/${i}`))); urls.current = next; setThumbs(next); }, []);
  useEffect(() => () => { urls.current.forEach(URL.revokeObjectURL); }, []);
  const guard = async (label: string, fn: () => Promise<void>) => { setBusy(label); try { await fn(); } catch (e) { showToast(e instanceof Error ? e.message : 'تعذر التنفيذ', 'error'); } finally { setBusy(''); } };

  const scan = () => guard('جارٍ المسح…', async () => { const s = await ensure(); const r = await dms.post<{ pages: number }>(`scanner/sessions/${s}/scan`, opt); await refreshThumbs(s, r.pages); });
  const addFiles = (files: FileList | null) => guard('جارٍ الإضافة…', async () => { if (!files?.length) return; const s = await ensure(); let n = thumbs.length; for (const f of Array.from(files)) { const r = await sendRaw<{ pages?: number; error?: string }>('POST', `scanner/sessions/${s}/pages`, f); if (r.status !== 200) throw new Error(r.data?.error ?? 'ملف غير مدعوم'); n = r.data.pages ?? n; } await refreshThumbs(s, n); });
  const addBlobPage = async (b: Blob) => { const s2 = await ensure(); const r = await sendRaw<{ pages?: number; error?: string }>('POST', `scanner/sessions/${s2}/pages`, b); if (r.status !== 200) throw new Error(r.data?.error ?? 'صفحة غير صالحة'); await refreshThumbs(s2, r.data.pages ?? thumbs.length + 1); };
  const del = (i: number) => guard('', async () => { const r = await dms.del<{ pages: number }>(`scanner/sessions/${sid}/pages/${i}`); await refreshThumbs(sid!, r.pages); });
  const move = (i: number, to: number) => guard('', async () => { if (to < 0 || to >= thumbs.length) return; const order = thumbs.map((_, k) => k); [order[i], order[to]] = [order[to], order[i]]; await dms.post(`scanner/sessions/${sid}/reorder`, { order }); await refreshThumbs(sid!, thumbs.length); });
  const putPage = async (i: number, blob: Blob) => { const r = await sendRaw('PUT', `scanner/sessions/${sid}/pages/${i}`, blob); if (r.status !== 200) throw new Error('تعذر حفظ التعديل'); };
  const apply = (i: number, op: Parameters<typeof transform>[1]) => guard('', async () => { await putPage(i, await transform(thumbs[i], op)); await refreshThumbs(sid!, thumbs.length); });
  const deskewAll = () => guard('جارٍ تصحيح الميل…', async () => { for (let i = 0; i < thumbs.length; i++) { const a = estimateSkew(await loadImg(thumbs[i])); if (Math.abs(a) >= 0.5) await putPage(i, await transform(thumbs[i], { rotate: -a })); } await refreshThumbs(sid!, thumbs.length); });
  const removeBlank = () => guard('', async () => { let removed = 0; for (let i = thumbs.length - 1; i >= 0; i--) if (isBlank(await loadImg(thumbs[i]))) { await dms.del(`scanner/sessions/${sid}/pages/${i}`); removed++; } showToast(removed ? `تم حذف ${removed} صفحة فارغة` : 'لا توجد صفحات فارغة', 'info'); const cnt = thumbs.length - removed; if (cnt > 0) await refreshThumbs(sid!, cnt); else { setThumbs([]); } });
  const saveAll = () => guard('جارٍ الحفظ وتشغيل OCR…', async () => { const r = await dms.post<{ documents: { archiveNo: string }[] }>(`scanner/sessions/${sid}/save`, { ...save, folderId: folder.id }); showToast(`تم الحفظ في الأرشيف: ${r.documents.map((d) => d.archiveNo).join('، ')}`, 'success'); setSid(null); setThumbs([]); urls.current = []; setSave({ ...save, name: '' }); onSaved(); });
  const discard = () => { if (sid && window.confirm('تجاهل كل الصفحات الممسوحة؟')) void dms.del(`scanner/sessions/${sid}`).then(() => { setSid(null); setThumbs([]); }); };

  return (
    <div className="space-y-3" aria-label="مركز الاسكنر">
      <div className="rounded-ui-md border border-ui-border bg-ui-surface p-3">
        <b>مركز الاسكنر</b>
        <div className="text-[12px] text-ui-muted mt-1">{dev ? (dev.available && dev.devices.length ? `${dev.driver === 'wia' ? 'Windows WIA' : 'SANE'} · ${dev.devices.length} جهاز` : dev.error || 'لا يوجد اسكنر متصل بجهاز الخادم') : '…'}. {dev?.note}</div>
        <div className="grid gap-2 mt-3" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))' }}>
          <label className="text-[12px] text-ui-muted">الجهاز<Select value={opt.device} onChange={(e) => setOpt({ ...opt, device: e.target.value })} disabled={!dev?.devices.length}>{dev?.devices.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}{!dev?.devices.length && <option>—</option>}</Select></label>
          <label className="text-[12px] text-ui-muted">الدقة<Select value={opt.dpi} onChange={(e) => setOpt({ ...opt, dpi: Number(e.target.value) })}>{[100, 150, 200, 300, 400, 600].map((d) => <option key={d} value={d}>{d} DPI</option>)}</Select></label>
          <label className="text-[12px] text-ui-muted">الألوان<Select value={opt.mode} onChange={(e) => setOpt({ ...opt, mode: e.target.value })}><option value="color">ملوّن</option><option value="gray">رمادي</option><option value="bw">أبيض وأسود</option></Select></label>
          <label className="text-[12px] text-ui-muted">المصدر<Select value={opt.source} onChange={(e) => setOpt({ ...opt, source: e.target.value })}><option value="flatbed">سطح مسطح</option><option value="adf">تغذية تلقائية ADF</option><option value="duplex">وجهين Duplex</option></Select></label>
        </div>
        <div className="flex flex-wrap gap-2 mt-3">
          <Button variant="primary" size="sm" disabled={!opt.device || !!busy || !dev?.available} onClick={() => void scan()}><ScanLine size={15} />مسح صفحة</Button>
          <Button variant="secondary" size="sm" disabled={!!busy} onClick={() => fileInput.current?.click()}><Upload size={15} />إضافة صور من الجهاز / الكاميرا</Button>
          <input ref={fileInput} type="file" accept="image/*" multiple hidden onChange={(e) => { void addFiles(e.target.files); e.target.value = ''; }} />
          {busy && <span className="text-ui-muted text-[13px] self-center">{busy}</span>}
        </div>
        <div className="text-[11px] text-ui-muted mt-2">اسكنر متصل بجهاز آخر؟ امسح بالبرنامج المرفق مع الاسكنر ثم أضف الصور هنا، أو اضبط «مجلد مراقبة» من الإدارة لاستيراد المسح تلقائياً.</div>
      </div>

      <BridgePanel busy={!!busy} onImage={addBlobPage} />

      {thumbs.length > 0 && <div className="rounded-ui-md border border-ui-border bg-ui-surface p-3">
        <div className="flex flex-wrap gap-2 mb-3"><b className="flex-1">{thumbs.length} صفحة</b><Button variant="secondary" size="sm" onClick={() => void deskewAll()} disabled={!!busy}><Wand2 size={14} />تصحيح الميل</Button><Button variant="secondary" size="sm" onClick={() => void removeBlank()} disabled={!!busy}><Sparkles size={14} />حذف الصفحات الفارغة</Button><Button variant="secondary" size="sm" className="text-ui-danger" onClick={discard}>تجاهل الكل</Button></div>
        <div className="flex flex-wrap gap-3">{thumbs.map((u, i) => (
          <div key={u} className="rounded-ui-md border border-ui-border bg-ui-surface p-1 text-center" style={{ width: 150 }}><img src={u} alt={`صفحة ${i + 1}`} className="w-full cursor-pointer" style={{ maxHeight: 190, objectFit: 'contain', background: '#fff' }} onClick={() => setEditing(i)} />
            <div className="flex justify-between items-center mt-1"><IconButton label="تقديم" variant="secondary" size="sm" onClick={() => void move(i, i - 1)} disabled={i === 0}><ArrowRight size={12} /></IconButton><span className="text-[12px]">{i + 1}</span><IconButton label="تأخير" variant="secondary" size="sm" onClick={() => void move(i, i + 1)} disabled={i === thumbs.length - 1}><ArrowLeft size={12} /></IconButton><IconButton label="حذف الصفحة" variant="secondary" size="sm" className="text-ui-danger" onClick={() => void del(i)}><Trash2 size={12} /></IconButton></div></div>))}</div>
        <div className="grid gap-2 mt-4" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))' }}>
          <label className="text-[12px] text-ui-muted">اسم المستند<Input placeholder="مسح ضوئي" value={save.name} onChange={(e) => setSave({ ...save, name: e.target.value })} /></label>
          <label className="text-[12px] text-ui-muted">الصيغة<Select value={save.format} onChange={(e) => setSave({ ...save, format: e.target.value })}><option value="pdf">PDF (ملف واحد)</option><option value="jpg">JPG</option><option value="png">PNG</option><option value="tiff">TIFF</option></Select></label>
          <label className="text-[12px] text-ui-muted">المجلد المستهدف<Button variant="secondary" size="sm" className="w-full" onClick={() => setPicker(true)}>{folder.name}</Button></label>
          <label className="text-[12px] text-ui-muted">رقم الطلب (اختياري)<Input value={save.requestNumber} onChange={(e) => setSave({ ...save, requestNumber: e.target.value })} /></label>
          <label className="text-[12px] text-ui-muted">الرقم القومي للمواطن (اختياري)<Input dir="ltr" value={save.nationalId} onChange={(e) => setSave({ ...save, nationalId: e.target.value })} /></label>
          <label className="text-[12px] text-ui-muted flex items-end gap-2"><input type="checkbox" checked={save.ocr} onChange={(e) => setSave({ ...save, ocr: e.target.checked })} />جعل المستند قابلاً للبحث (OCR)</label>
        </div>
        <div className="mt-3"><Button variant="primary" size="sm" disabled={!!busy} onClick={() => void saveAll()}>حفظ في الأرشيف المركزي</Button><span className="text-[11px] text-ui-muted ms-3">يُسجَّل اسمك كموظف قام بالمسح.</span></div>
      </div>}
      {picker && <FolderPicker tree={tree} title="مجلد الحفظ" onClose={() => setPicker(false)} onPick={(id) => { setFolder({ id, name: id ? tree.find((f) => f.id === id)?.name ?? '' : 'الأرشيف (الجذر)' }); setPicker(false); }} />}
      {editing !== null && thumbs[editing] && <PageEditor url={thumbs[editing]} index={editing} onClose={() => setEditing(null)} onApply={(op) => { const i = editing; setEditing(null); void apply(i, op); }} />}
    </div>
  );
}

function PageEditor({ url, index, onClose, onApply }: { url: string; index: number; onClose: () => void; onApply: (op: Parameters<typeof transform>[1]) => void }) {
  const [rot, setRot] = useState(0); const [contrast, setContrast] = useState(1); const [bright, setBright] = useState(1); const [bw, setBw] = useState(false);
  const [crop, setCrop] = useState<{ x: number; y: number; w: number; h: number } | null>(null); const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const pt = (e: React.PointerEvent) => { const r = box.current!.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) }; };
  return (
    <Modal open onClose={onClose} title={`تحرير الصفحة ${index + 1}`} wide>
      <div className="flex flex-wrap gap-2 mb-2"><IconButton label="تدوير يسار" variant="secondary" size="sm" onClick={() => setRot(rot - 90)}><RotateCcw size={14} /></IconButton><IconButton label="تدوير يمين" variant="secondary" size="sm" onClick={() => setRot(rot + 90)}><RotateCw size={14} /></IconButton>
        <label className="text-[12px] flex items-center gap-1">التباين<input type="range" min="0.5" max="2" step="0.1" value={contrast} onChange={(e) => setContrast(Number(e.target.value))} /></label>
        <label className="text-[12px] flex items-center gap-1">الإضاءة<input type="range" min="0.6" max="1.6" step="0.05" value={bright} onChange={(e) => setBright(Number(e.target.value))} /></label>
        <label className="text-[12px] flex items-center gap-1"><input type="checkbox" checked={bw} onChange={(e) => setBw(e.target.checked)} />رمادي</label>
        <Button variant="secondary" size="sm" onClick={() => setCrop(null)}><Crop size={14} />إلغاء القص</Button></div>
      <div ref={box} className="relative mx-auto touch-none select-none overflow-hidden" style={{ maxWidth: 520, background: '#fff' }} onPointerDown={(e) => { setDrag(pt(e)); setCrop(null); }} onPointerMove={(e) => { if (drag) { const p = pt(e); setCrop({ x: Math.min(drag.x, p.x), y: Math.min(drag.y, p.y), w: Math.abs(p.x - drag.x), h: Math.abs(p.y - drag.y) }); } }} onPointerUp={() => setDrag(null)}>
        <img src={url} alt="" className="w-full" draggable={false} style={{ transform: `rotate(${rot}deg)`, filter: `contrast(${contrast}) brightness(${bright})${bw ? ' grayscale(1)' : ''}`, transformOrigin: 'center', maxHeight: '60vh', objectFit: 'contain' }} />
        {crop && crop.w > 0.02 && <div style={{ position: 'absolute', left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%`, border: '2px dashed #c5a253', background: 'rgba(197,162,83,.15)' }} />}
      </div>
      <div className="text-[11px] text-ui-muted mt-2">للقص: اسحب مستطيلاً فوق الصورة (قبل التدوير). يُطبَّق القص ثم التدوير ثم التباين.</div>
      <div className="flex gap-2 mt-3 justify-end"><Button variant="secondary" size="sm" onClick={onClose}>إلغاء</Button><Button variant="primary" size="sm" onClick={() => onApply({ rotate: rot, crop: crop && crop.w > 0.02 && crop.h > 0.02 ? crop : undefined, contrast, brightness: bright, bw })}>تطبيق</Button></div>
    </Modal>
  );
}
