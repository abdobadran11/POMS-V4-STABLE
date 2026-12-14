import { memo, useMemo, useState } from 'react';
import type { Ministry } from '../../types/poms';
import { numLocale } from '../../lib/locale';

/** Multi-choice of ministries with a search box (hundreds of entries). `memo`: typing in other fields of the form does not redraw the list. Shows selected ones first and at most `limit` matches. */
export const MinistryPicker = memo(function MinistryPicker({ ministries, selected, onChange, limit = 80 }: { ministries: Ministry[]; selected: string[]; onChange: (ids: string[]) => void; limit?: number }) {
  const [q, setQ] = useState(''); const active = useMemo(() => ministries.filter((m) => m.isActive), [ministries]);
  const chosen = useMemo(() => new Set(selected), [selected]);
  const shown = useMemo(() => { const n = q.trim().toLowerCase(); const hit = active.filter((m) => chosen.has(m.id) || !n || m.name.toLowerCase().includes(n) || m.code.toLowerCase().includes(n)); hit.sort((a, b) => Number(chosen.has(b.id)) - Number(chosen.has(a.id))); return hit; }, [active, chosen, q]);
  return (
    <div className="rounded-lg border border-slate-300 bg-white p-3">
      <div className="mb-2 flex items-center justify-between gap-2 text-[11px] text-slate-500">
        <span>يمكنك تحديد أكثر من وزارة. المحدد: <b className="font-mono-num">{selected.length}</b></span>
        {active.length > 12 && <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ابحث في الوزارات…" aria-label="ابحث في الوزارات" className="w-44 rounded border border-slate-300 px-2 py-1 text-xs" />}
      </div>
      <div className="max-h-44 space-y-2 overflow-y-auto" role="group" aria-label="الوزارات والجهات">
        {shown.slice(0, limit).map((m) => (
          <label key={m.id} className="flex cursor-pointer items-center gap-2 text-xs text-slate-700">
            <input type="checkbox" checked={chosen.has(m.id)} onChange={(e) => onChange(e.target.checked ? [...selected, m.id] : selected.filter((id) => id !== m.id))} className="rounded border-slate-300" />
            <span>{m.name}</span>
          </label>
        ))}
        {shown.length > limit && <p className="text-[11px] text-slate-500">يُعرض أول {limit} من {shown.length.toLocaleString(numLocale())} — اكتب في البحث لتضييق القائمة.</p>}
        {active.length === 0 && <p className="text-xs text-slate-500">لا توجد وزارات نشطة.</p>}
        {active.length > 0 && shown.length === 0 && <p className="text-xs text-slate-500">لا توجد وزارة مطابقة.</p>}
      </div>
    </div>
  );
});
