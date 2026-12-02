import React, { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { api } from './ui';
import './c360.css';

/** Dashboard strip: correspondence (outgoing / incoming / waiting for classification) and directory verification, refreshed every 30 s. Each tile opens its section. */
export function DashWidgets({ onNavigate }: { onNavigate: (s: 'outgoing' | 'incoming' | 'directory') => void }) {
  const { hasPermission } = useAuth(); const [c, setC] = useState<{ outgoing: number; incoming: number; pending: number } | null>(null); const [d, setD] = useState<{ total: number; byVerification: { key: string; n: number }[] } | null>(null);
  useEffect(() => { let on = true; const load = () => { if (hasPermission('archive.view')) void api<{ outgoing: number; incoming: number; pending: number }>('/api/corr/stats').then((x) => on && setC(x)).catch(() => undefined); if (hasPermission('directory.view')) void api<{ total: number; byVerification: { key: string; n: number }[] }>('/api/dir/stats').then((x) => on && setD(x)).catch(() => undefined); };
    load(); const t = setInterval(load, 30000); return () => { on = false; clearInterval(t); }; }, [hasPermission]);
  if (!c && !d) return null; const review = d?.byVerification.filter((v) => v.key !== 'verified').reduce((a, v) => a + v.n, 0) ?? 0;
  return (
    <div className="c3" dir="rtl" style={{ marginBottom: 12 }} data-testid="dash-widgets"><div className="c3-grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))' }}>
      {c && <><button type="button" className="c3-card c3-stat" onClick={() => onNavigate('outgoing')}><b>{c.outgoing}</b>صادر معتمد</button><button type="button" className="c3-card c3-stat" onClick={() => onNavigate('incoming')}><b>{c.incoming}</b>وارد معتمد</button><button type="button" className="c3-card c3-stat" onClick={() => onNavigate('incoming')}><b className={c.pending ? 'c3-warn' : ''}>{c.pending}</b>مستندات بانتظار التصنيف</button></>}
      {d && <><button type="button" className="c3-card c3-stat" onClick={() => onNavigate('directory')}><b>{d.total}</b>مؤسسة في الدليل</button><button type="button" className="c3-card c3-stat" onClick={() => onNavigate('directory')}><b className={review ? 'c3-warn' : ''}>{review}</b>تحتاج مراجعة/تحقق</button></>}
    </div></div>);
}
