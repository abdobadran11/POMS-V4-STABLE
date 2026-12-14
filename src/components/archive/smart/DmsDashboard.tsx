import React, { useEffect, useState } from 'react';
import { Badge } from '../../../ui';
import { Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, HardDrive } from 'lucide-react';
import { INDEX_LABELS, dms, fmtBytes, fmtDate } from './dmsApi';
import { itemClass, progressFill, progressTrack } from './explorerStyles';
import type { ExplorerFilter } from './SmartArchive';
import { numLocale } from '../../../lib/locale';

interface Stats {
  totals: { files: number; bytes: number; folders: number }; byType: { ext: string; n: number; bytes: number }[]; byCategory: { category: string; n: number }[];
  duplicates: { docs: number; saved: number }; indexing: { status: string; n: number }[]; queue: { status: string; n: number }[]; scanned: number; recent: { id: string; name: string; archive_no: string; created_at: string; size: number }[];
  growth: { month: string; bytes: number; n: number }[]; staff: { name: string; n: number }[]; disk: { total: number; free: number; usedPct: number; alert: string | null } | null;
  integrity: { checked: number; missing: string[]; corrupt: string[]; at: string } | null; canManage: boolean;
}
const COLORS = ['#c5a253', '#0f2c59', '#2f855a', '#b45309', '#6b46c1', '#2b6cb0', '#c53030', '#718096'];

export function DmsDashboard({ onFilter }: { onFilter: (f: ExplorerFilter) => void }) {
  const [s, setS] = useState<Stats | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { let on = true; const run = () => dms.get<Stats>('stats').then((r) => on && setS(r)).catch((e) => on && setErr(e.message)); void run(); const t = setInterval(run, 15000); return () => { on = false; clearInterval(t); }; }, []);
  if (err) return <div className="p-6" style={{ color: 'var(--ui-danger)' }}>{err}</div>;
  if (!s) return <div className="p-6 text-ui-muted">جارٍ تحميل إحصائيات الأرشيف…</div>;
  const q = (st: string) => s.queue.find((x) => x.status === st)?.n ?? 0;
  const idx = (st: string) => s.indexing.find((x) => x.status === st)?.n ?? 0;
  const tile = (label: string, value: React.ReactNode, sub?: string, onClick?: () => void, warn = false) => (
    <button className="rounded-ui-md border border-ui-border bg-ui-surface p-3 text-start" onClick={onClick} style={{ cursor: onClick ? 'pointer' : 'default', borderColor: warn ? 'var(--ui-danger)' : undefined }} disabled={!onClick}>
      <div className="text-[12px] text-ui-muted">{label}</div><div className="text-2xl font-bold" style={{ color: warn ? 'var(--ui-danger)' : undefined }}>{value}</div>{sub && <div className="text-[11px] text-ui-muted">{sub}</div>}</button>);
  const pie = s.byType.map((t) => ({ name: t.ext.toUpperCase(), value: t.n, ext: t.ext }));
  return (
    <div className="p-1 space-y-3" aria-label="لوحة الأرشيف">
      {s.disk?.alert && <div className="rounded-ui-md border border-ui-border bg-ui-surface p-3 flex items-center gap-2" style={{ borderColor: s.disk.alert === 'critical' ? 'var(--ui-danger)' : 'var(--ui-warn)' }} role="alert"><AlertTriangle size={18} style={{ color: s.disk.alert === 'critical' ? 'var(--ui-danger)' : 'var(--ui-warn)' }} />
        <b>{s.disk.alert === 'critical' ? 'تنبيه حرج: ' : 'تنبيه: '}مساحة التخزين مستهلكة بنسبة {s.disk.usedPct}%</b><span className="text-ui-muted text-[13px]">المتبقي {fmtBytes(s.disk.free)} من {fmtBytes(s.disk.total)}. انقل التخزين لقرص أكبر من تبويب الإدارة.</span></div>}
      <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(170px,1fr))' }}>
        {tile('إجمالي الملفات', s.totals.files.toLocaleString(numLocale()), undefined, () => onFilter({ nonce: Date.now() }))}
        {tile('المجلدات', s.totals.folders.toLocaleString(numLocale()))}
        {tile('حجم التخزين', fmtBytes(s.totals.bytes))}
        {tile('ملفات مكررة', s.duplicates.docs.toLocaleString(numLocale()), `وفّر ${fmtBytes(s.duplicates.saved)} من المساحة`)}
        {tile('قيد الفهرسة', (q('queued') + q('running')).toLocaleString(numLocale()), `${idx('pending') + idx('processing')} مستند في الانتظار`)}
        {tile('فشل الفهرسة', idx('failed').toLocaleString(numLocale()), idx('failed') ? 'اضغط لعرض القائمة في الإدارة' : 'لا أخطاء', undefined, idx('failed') > 0)}
        {tile('ممسوح ضوئياً', s.scanned.toLocaleString(numLocale()), undefined, () => onFilter({ q: '', nonce: Date.now() }))}
        {tile('ملفات تالفة/مفقودة', s.integrity ? s.integrity.missing.length + s.integrity.corrupt.length : '—', s.integrity ? `آخر فحص ${fmtDate(s.integrity.at)}` : 'لم يتم الفحص بعد (من الإدارة)', undefined, !!s.integrity && s.integrity.missing.length + s.integrity.corrupt.length > 0)}
      </div>
      {s.disk && <div className="rounded-ui-md border border-ui-border bg-ui-surface p-3"><div className="flex items-center gap-2 text-[13px] mb-1"><HardDrive size={15} />المساحة على القرص: {s.disk.usedPct}% مستخدم · المتبقي {fmtBytes(s.disk.free)}</div>
        <div className={progressTrack}><i className={progressFill} style={{ width: `${s.disk.usedPct}%`, background: s.disk.usedPct >= 90 ? 'var(--ui-danger)' : s.disk.usedPct >= 80 ? 'var(--ui-warn)' : undefined }} /></div></div>}
      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-ui-md border border-ui-border bg-ui-surface p-3"><b className="text-[13px]">التوزيع حسب النوع</b> <span className="text-[11px] text-ui-muted">(اضغط للتصفية)</span>
          <div style={{ height: 230 }}><ResponsiveContainer><PieChart><Pie data={pie} dataKey="value" nameKey="name" outerRadius={80} label={(e) => e.name} onClick={(e: any) => onFilter({ type: e.ext, nonce: Date.now() })} style={{ cursor: 'pointer' }}>{pie.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Pie><Tooltip /></PieChart></ResponsiveContainer></div></div>
        <div className="rounded-ui-md border border-ui-border bg-ui-surface p-3"><b className="text-[13px]">التوزيع حسب التصنيف</b>
          <div style={{ height: 230 }}><ResponsiveContainer><BarChart data={s.byCategory.slice(0, 8)} layout="vertical" margin={{ right: 10 }}><XAxis type="number" hide /><YAxis type="category" dataKey="category" width={90} tick={{ fontSize: 11, fill: 'var(--ui-muted)' }} orientation="right" /><Tooltip />
            <Bar dataKey="n" fill="#c5a253" onClick={(e: any) => onFilter({ category: e.category, q: e.category, nonce: Date.now() })} style={{ cursor: 'pointer' }} /></BarChart></ResponsiveContainer></div></div>
        <div className="rounded-ui-md border border-ui-border bg-ui-surface p-3"><b className="text-[13px]">نمو التخزين (آخر 12 شهراً)</b>
          <div style={{ height: 200 }}><ResponsiveContainer><BarChart data={s.growth.map((g) => ({ ...g, mb: Math.round(g.bytes / 1048576) }))}><XAxis dataKey="month" tick={{ fontSize: 10, fill: 'var(--ui-muted)' }} /><YAxis tick={{ fontSize: 10, fill: 'var(--ui-muted)' }} width={36} /><Tooltip formatter={(v: any) => `${v} م.ب`} /><Bar dataKey="mb" fill="#0f2c59" /></BarChart></ResponsiveContainer></div></div>
        <div className="rounded-ui-md border border-ui-border bg-ui-surface p-3"><b className="text-[13px]">نشاط الموظفين (ملفات مضافة خلال 30 يوماً)</b>
          <div className="mt-2 space-y-1">{s.staff.length === 0 && <div className="text-ui-muted text-[13px]">لا نشاط بعد</div>}{s.staff.map((p) => <div key={p.name} className="flex items-center gap-2 text-[13px]"><span className="w-28 truncate">{p.name}</span><div className={`${progressTrack} flex-1`}><i className={progressFill} style={{ width: `${(p.n / s.staff[0].n) * 100}%` }} /></div><b>{p.n}</b></div>)}</div></div>
      </div>
      <div className="rounded-ui-md border border-ui-border bg-ui-surface p-3"><b className="text-[13px]">حالة الفهرسة</b><div className="flex flex-wrap gap-2 mt-2">{s.indexing.map((i) => <Badge key={i.status}>{INDEX_LABELS[i.status] ?? i.status}: {i.n}</Badge>)}</div></div>
      <div className="rounded-ui-md border border-ui-border bg-ui-surface p-3"><b className="text-[13px]">المضاف حديثاً</b><div className="mt-2">{s.recent.map((r) => <button key={r.id} className={`${itemClass(false)} flex w-full gap-2 px-2 py-1 text-[13px] text-start`} onClick={() => onFilter({ q: r.archive_no, nonce: Date.now() })}><span className="flex-1 truncate" dir="auto">{r.name}</span><span className="text-ui-muted">{fmtBytes(r.size)} · {fmtDate(r.created_at)}</span></button>)}</div></div>
    </div>
  );
}
