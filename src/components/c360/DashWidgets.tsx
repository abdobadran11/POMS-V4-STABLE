import React, { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { api } from './ui';
import type { FollowUpFilter } from './followUp';
import './c360.css';

/** Dashboard strip: correspondence (outgoing / incoming / waiting for classification) and directory verification, refreshed every 30 s. Each tile opens its section. */
export function DashWidgets({ onNavigate, refreshKey = 0 }: { onNavigate: (s: 'outgoing' | 'incoming' | 'directory' | 'citizens360', filter?: FollowUpFilter) => void; refreshKey?: number }) {
  const { hasPermission } = useAuth(); const [cz, setCz] = useState<{ total: number; incomplete: number } | null>(null); const [c, setC] = useState<{ outgoing: number; incoming: number; pending: number; ready: number; awaiting_reply: number; overdue: number } | null>(null); const [d, setD] = useState<{ total: number; byVerification: { key: string; n: number }[] } | null>(null);
  useEffect(() => { let on = true; const load = () => { if (hasPermission('archive.view')) void api<{ outgoing: number; incoming: number; pending: number; ready: number; awaiting_reply: number; overdue: number }>('/api/corr/stats').then((x) => on && setC(x)).catch(() => undefined); if (hasPermission('directory.view')) void api<{ total: number; byVerification: { key: string; n: number }[] }>('/api/dir/stats').then((x) => on && setD(x)).catch(() => undefined); };
    if (hasPermission('c360.view')) void Promise.all([api<{ total: number }>('/api/c360/search', 'POST', { pageSize: 1 }), api<{ total: number }>('/api/c360/search', 'POST', { pageSize: 1, incomplete: true })]).then(([a, b]) => on && setCz({ total: a.total, incomplete: b.total })).catch(() => undefined);
    load(); const t = setInterval(load, 30000); return () => { on = false; clearInterval(t); }; }, [hasPermission, refreshKey]);
  if (!c && !d && !cz) return null; const review = d?.byVerification.filter((v) => v.key !== 'verified').reduce((a, v) => a + v.n, 0) ?? 0;
  return (
    <div className="c3" dir="rtl" style={{ marginBottom: 12 }} data-testid="dash-widgets"><div className="c3-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))' }}>
      {cz && <><button type="button" className="c3-card c3-stat" data-testid="dash-citizens" onClick={() => onNavigate('citizens360')}><b>{cz.total}</b>مواطن في Citizen 360</button><button type="button" className="c3-card c3-stat" data-testid="dash-incomplete" onClick={() => onNavigate('citizens360')}><b>{cz.incomplete}</b>ملفات غير مكتملة</button></>}
      {c && <><button type="button" className="c3-card c3-stat" onClick={() => onNavigate('outgoing')}><b>{c.outgoing}</b>صادر معتمد</button><button type="button" className="c3-card c3-stat" onClick={() => onNavigate('outgoing', 'ready')}><b>{c.ready}</b>جاهز للإرسال</button><button type="button" className="c3-card c3-stat" onClick={() => onNavigate('outgoing', 'awaiting_reply')}><b>{c.awaiting_reply}</b>بانتظار الرد</button>{hasPermission('dashboard.manager') && <button type="button" className="c3-card c3-stat" onClick={() => onNavigate('outgoing', 'overdue')}><b className={c.overdue ? 'c3-warn' : ''}>{c.overdue}</b>خطابات متأخرة</button>}<button type="button" className="c3-card c3-stat" onClick={() => onNavigate('incoming')}><b>{c.incoming}</b>وارد معتمد</button><button type="button" className="c3-card c3-stat" onClick={() => onNavigate('incoming')}><b className={c.pending ? 'c3-warn' : ''}>{c.pending}</b>مستندات بانتظار التصنيف</button></>}
      {d && <><button type="button" className="c3-card c3-stat" onClick={() => onNavigate('directory')}><b>{d.total}</b>مؤسسة في الدليل</button><button type="button" className="c3-card c3-stat" onClick={() => onNavigate('directory')}><b className={review ? 'c3-warn' : ''}>{review}</b>تحتاج مراجعة/تحقق</button></>}
    </div></div>);
}
