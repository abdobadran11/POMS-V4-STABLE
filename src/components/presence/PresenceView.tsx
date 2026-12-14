import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, CircleHelp, Coffee, LogOut, UserX } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/api';
import { Badge, Button, Card, InfoHint, type Tone } from '../../ui';
import { numLocale } from '../../lib/locale';
type Status='working'|'idle'|'unconfirmed'|'left'|'absent';
type Person={uid:string;fullName:string;jobTitle:string;roleLabel:string;isSelf:boolean;status:Status;liveTabs:number;connected:boolean;firstSeenAt:string|null;lastSeenAt:string|null;activeSeconds:number;idleSeconds:number};
type Data={generatedAt:string;day:string;scope:'all'|'team'|'self';scopeLabel:string;teamWithoutSecretariat:boolean;canAudit:boolean;summary:Record<Status,number>;employees:Person[]};
type Entry={actorName:string;action:string;details:string;createdAt:string};
const label:Record<Status,string>={working:'يعمل الآن',idle:'خامل',unconfirmed:'قيد التأكيد',left:'غادر / غير متصل',absent:'لم يُرصد اليوم'};
const tone:Record<Status,Tone>={working:'success',idle:'warn',unconfirmed:'info',left:'neutral',absent:'neutral'};
const icon={working:CheckCircle2,idle:Coffee,unconfirmed:CircleHelp,left:LogOut,absent:UserX};
const order:Status[]=['working','idle','unconfirmed','left','absent'];
const clock=(v:string|null)=>v?new Intl.DateTimeFormat(numLocale(),{timeZone:'Africa/Cairo',hour:'2-digit',minute:'2-digit'}).format(new Date(v)):'—';
const stamp=(v:string)=>new Intl.DateTimeFormat(numLocale(),{timeZone:'Africa/Cairo',dateStyle:'medium',timeStyle:'short'}).format(new Date(v));
const minutes=(s:number)=>Math.floor(s/60)+' د';
export function PresenceView(){
  const {hasPermission}=useAuth();
  const allowed=hasPermission('presence.self')||hasPermission('presence.team')||hasPermission('presence.all');
  const [data,setData]=useState<Data|null>(null),[error,setError]=useState(''),[tab,setTab]=useState<'today'|'audit'>('today'),[log,setLog]=useState<Entry[]|null>(null);
  const refresh=useCallback(async()=>{if(!allowed)return;try{setData(await apiRequest<Data>('/api/presence/today'));setError('');}catch(e){setError(e instanceof Error?e.message:'تعذر تحميل المتابعة الحية.');}},[allowed]);
  useEffect(()=>{void refresh();const t=window.setInterval(()=>{if(document.visibilityState==='visible')void refresh();},20000);return()=>window.clearInterval(t);},[refresh]);
  useEffect(()=>{if(tab!=='audit'||!data?.canAudit)return;let live=true;apiRequest<{entries:Entry[]}>('/api/presence/access-log').then(r=>{if(live)setLog(r.entries);}).catch(e=>{if(live)setError(e instanceof Error?e.message:'تعذر تحميل السجل.');});return()=>{live=false;};},[tab,data?.canAudit]);
  if(!allowed)return <p role="alert" className="p-4">لا تملك صلاحية المتابعة الحية.</p>;
  const people=[...(data?.employees??[])].sort((a,b)=>order.indexOf(a.status)-order.indexOf(b.status)||a.fullName.localeCompare(b.fullName,'ar'));
  return <section dir="rtl" className="space-y-4 p-4 text-ui-text" aria-label="المتابعة الحية">
    <header className="flex flex-wrap items-center justify-between gap-2"><div><div className="flex items-center gap-1"><h1 className="text-xl font-bold">المتابعة الحية</h1><InfoHint title="المتابعة الحية"><p>تقدير مبني على ما يرسله التطبيق نفسه فقط (فتح التطبيق وتفاعل المستخدم داخله). لا يراقب أي برنامج آخر ولا لوحة المفاتيح ولا الموقع، وقد يظهر القارئ لمستند دون تفاعل خاملًا. ليس سجل حضور رسميًا ولا أساسًا لتقييم أو خصم.</p></InfoHint></div><p className="text-sm text-ui-muted">{data?`النطاق: ${data.scopeLabel} · توقيت القاهرة · ${data.day}`:'جارٍ التحميل…'}</p></div><Button className="min-h-11" variant="secondary" onClick={()=>void refresh()}>تحديث</Button></header>
    {error&&<p role="alert" className="text-ui-danger">{error}</p>}
    {data?.teamWithoutSecretariat&&<p role="status" className="text-ui-warn">لم تُحدَّد أمانة لحسابك، فتظهر بياناتك فقط.</p>}
    {data?.canAudit&&<div role="tablist" aria-label="أقسام المتابعة" className="flex gap-2"><Button className="min-h-11" role="tab" aria-selected={tab==='today'} variant={tab==='today'?'primary':'secondary'} onClick={()=>setTab('today')}>الحضور اليوم</Button><Button className="min-h-11" role="tab" aria-selected={tab==='audit'} variant={tab==='audit'?'primary':'secondary'} onClick={()=>setTab('audit')}>من اطّلع على المتابعة</Button></div>}
    {tab==='today'&&data&&<>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5" aria-label="ملخص الحالات">{order.map(s=><Card key={s} className="p-3"><p className="text-sm text-ui-muted">{label[s]}</p><p className="text-2xl font-bold" data-testid={'count-'+s}>{data.summary[s]}</p></Card>)}</div>
      <ul className="space-y-2" aria-label="الموظفون">{people.map(p=>{const Icon=icon[p.status];return <li key={p.uid}><Card className="space-y-1 p-4" data-testid={'person-'+p.uid}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-bold break-words">{p.fullName}{p.isSelf&&' (أنت)'}</h2><Badge tone={tone[p.status]} icon={Icon}>{label[p.status]}</Badge></div>
        <p className="text-sm text-ui-muted break-words">{p.jobTitle} · {p.roleLabel}</p>
        <p className="text-sm">{p.firstSeenAt?`حضر اليوم: ${clock(p.firstSeenAt)} · آخر رصد: ${clock(p.lastSeenAt)}`:'لم يُرصد اليوم'}</p>
        <p className="text-sm">نشاط مرصود: {minutes(p.activeSeconds)} · خمول: {minutes(p.idleSeconds)}{p.liveTabs>1&&` · ${p.liveTabs} تبويبات/أجهزة مفتوحة (لا تُجمع مددها)`}{p.status==='unconfirmed'&&' · قد يكون انقطاعًا قصيرًا أو إعادة تشغيل للخدمة'}</p>
      </Card></li>;})}</ul>
      {!people.length&&<p className="text-ui-muted">لا يوجد موظفون في نطاقك.</p>}
      <p className="text-xs text-ui-muted">آخر تحديث: {stamp(data.generatedAt)} · يتجدد كل 20 ثانية والشاشة ظاهرة.</p>
    </>}
    {tab==='audit'&&<Card className="space-y-2 p-4"><h2 className="font-bold">من اطّلع على المتابعة الحية</h2><p className="text-sm text-ui-muted">يُسجَّل الاطلاع (على الشاشة أو على تقرير المتابعة) على بيانات غير بيانات صاحب الحساب مرة كل 10 دقائق لكل مستخدم ولكل نوع.</p>
      {log&&!log.length&&<p className="text-ui-muted">لا توجد سجلات.</p>}<ul className="space-y-2">{log?.map((x,i)=><li key={i} className="border-b border-ui-border pb-2 text-sm"><span className="font-semibold">{x.actorName}</span> · {stamp(x.createdAt)}<br/>{x.action} — {x.details}</li>)}</ul></Card>}
  </section>;
}
