import React, { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { DmsDoc, dms, fmtBytes, fmtDate, kindIcon, saveBlob } from './dmsApi';

/** Documents of the Smart Archive linked to one record (request, citizen, ministry, letter ...). Hidden when the user cannot view the archive. */
export function LinkedArchiveDocs({ type, id, title = 'مستندات الأرشيف المرتبطة' }: { type: string; id: string; title?: string }) {
  const { hasPermission: can } = useAuth();
  const [docs, setDocs] = useState<DmsDoc[] | null>(null);
  useEffect(() => { if (!can('archive.view') || !id) return; let on = true; dms.get<{ documents: DmsDoc[] }>(`linked/${type}/${encodeURIComponent(id)}`).then((r) => on && setDocs(r.documents)).catch(() => on && setDocs([])); return () => { on = false; }; }, [type, id, can]);
  if (!can('archive.view') || !docs || docs.length === 0) return null;
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-3 mt-3" aria-label={title}>
      <div className="text-sm font-bold text-[#0F2C59] mb-2">{title} ({docs.length})</div>
      <div className="space-y-1">{docs.map((d) => (
        <div key={d.id} className="flex items-center gap-2 text-[13px]"><span>{kindIcon(d.ext)}</span><span className="flex-1 truncate" dir="auto">{d.name}</span><span className="text-slate-500 text-[11px]">{d.archive_no} · {fmtBytes(d.size)} · {fmtDate(d.created_at)}</span>
          {can('archive.download') && <button type="button" className="p-1 rounded hover:bg-slate-100" aria-label="تنزيل" onClick={() => void saveBlob(`documents/${d.id}/content`, d.name)}><Download size={14} /></button>}</div>))}</div>
    </div>
  );
}
