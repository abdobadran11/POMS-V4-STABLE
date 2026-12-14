import { Activity, Bell, CheckCircle2, ClipboardList, FileText, Inbox, Send, UserCheck, Users } from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useAuth } from '../../context/AuthContext';
import { apiRequest } from '../../lib/api';
import { ago, firstName, greetingFor, homeActions, homeProfile, PROFILE_TITLE, waitingLines, waitingTarget, type HomeAction, type HomeSummary, type WaitingLine } from '../../lib/homeModel';
import { cairo, fmtNum, numLocale } from '../../lib/locale';
import type { AppSection } from '../../types/poms';
import { Button, Card, EmptyState, Skeleton } from '../../ui';
import { TourBanner } from '../layout/OnboardingTour';
import type { FileDirection } from '../requests/NewFileDialog';

type Nav = (section: AppSection, filter?: 'ready' | 'awaiting_reply' | 'overdue') => void;
interface Presence { total: number; by: Record<string, number> }
interface CorrStats { awaiting_reply: number; overdue: number }

const REFRESH_MS = 20_000; // the same pace as the live follow-up screen, so the card never shows an older figure than that screen (only while the tab is in front)
const ACTION_ICON = { 'new-incoming': Inbox, 'new-outgoing': Send, waiting: UserCheck, reports: FileText, 'find-citizen': Users, incoming: Inbox, archive: FileText } as const;

/** A number tile that is one big button (≥ 44 px): the figure first, its word under it, red only when something is late. */
function Stat({ value, label, tone, testId }: { value: number; label: string; tone?: 'danger'; testId?: string }) {
  return (
    <div className="min-w-20 flex-1" data-testid={testId}>
      <div dir="ltr" className={`text-start text-3xl font-extrabold tabular-nums ${tone === 'danger' && value > 0 ? 'text-ui-danger' : 'text-ui-text'}`} style={{ unicodeBidi: 'isolate' }}>{fmtNum(value)}</div>
      <div className="text-base text-ui-muted">{label}</div>
    </div>
  );
}

/** Card title: an h2 under the page's h1 (the shared CardHeader is an h3, which would skip a level here). */
const SectionTitle = ({ children }: { children: ReactNode }) => <div className="border-b border-ui-border px-5 py-3.5"><h2 className="border-s-4 border-ui-accent ps-3 text-base font-extrabold leading-6">{children}</h2></div>;

/** Whole-card button: opens the screen behind the numbers. */
function TileCard({ title, icon: Icon, onOpen, testId, children }: { title: string; icon: typeof Inbox; onOpen: () => void; testId: string; children: ReactNode }) {
  return (
    <button type="button" onClick={onOpen} data-testid={testId} className="ui-focus ui-motion flex min-h-24 w-full flex-col gap-3 rounded-ui-md border border-ui-border bg-ui-surface p-5 text-start text-ui-text shadow-ui-1 hover:border-ui-accent">
      <span className="flex items-center gap-2 text-lg font-extrabold"><Icon className="size-5 text-ui-gold-ink" aria-hidden="true" />{title}</span>
      {children}
    </button>
  );
}

export function HomeDashboard({ onNavigate, onNewFile, refreshKey = 0 }: { onNavigate: Nav; onNewFile: (d: FileDirection) => void; refreshKey?: number }) {
  const { employee, hasPermission } = useAuth();
  const [data, setData] = useState<HomeSummary | null>(null); const [failed, setFailed] = useState(false);
  const [presence, setPresence] = useState<Presence | null>(null); const [corr, setCorr] = useState<CorrStats | null>(null);
  const canPresence = hasPermission('presence.all') || hasPermission('presence.team'); const canCorr = hasPermission('archive.view');

  const load = useCallback(() => {
    apiRequest<HomeSummary>('/api/home/summary').then((d) => { setData(d); setFailed(false); }).catch(() => setFailed(true));
    if (canPresence) apiRequest<{ employees: { status: string; isSelf: boolean }[] }>('/api/presence/today').then((p) => { const others = p.employees.filter((e) => !e.isSelf); setPresence({ total: others.length, by: others.reduce<Record<string, number>>((m, e) => ({ ...m, [e.status]: (m[e.status] ?? 0) + 1 }), {}) }); }).catch(() => setPresence(null));
    if (canCorr) apiRequest<CorrStats>('/api/corr/stats').then(setCorr).catch(() => setCorr(null));
  }, [canPresence, canCorr]);
  useEffect(() => { load(); const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, REFRESH_MS); return () => clearInterval(t); }, [load, refreshKey]);

  if (!employee) return null;
  const profile = homeProfile(employee.role);
  const hello = `${greetingFor(Number(cairo({ hour: 'numeric', hour12: false }).format(new Date())) % 24)}، ${firstName(employee.fullName)}`;
  const today = cairo({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
  const { primary, secondary } = homeActions(profile, hasPermission, data?.waiting.total ?? 0);
  const lines = data ? waitingLines(data.waiting) : [];

  const run = (a: HomeAction) => {
    if (a.kind === 'new-incoming') onNewFile('وارد');
    else if (a.kind === 'new-outgoing') onNewFile('صادر');
    else if (a.kind === 'waiting' && data) go(waitingTarget(data.waiting));
    else if (a.section) onNavigate(a.section);
  };
  const go = (s: WaitingLine['section']) => (s === 'notifications' ? window.dispatchEvent(new Event('poms:open-notifications')) : onNavigate(s));
  const testId = (a: HomeAction, main: boolean) => (a.kind === 'new-incoming' ? 'dash-new-incoming' : a.kind === 'new-outgoing' ? 'dash-new-outgoing' : main ? 'dash-primary' : `dash-action-${a.kind}`);
  const button = (a: HomeAction, main: boolean) => {
    const Icon = ACTION_ICON[a.kind];
    return <Button key={a.kind} size="lg" variant={main ? 'primary' : 'secondary'} icon={<Icon className="size-5" aria-hidden="true" />} data-testid={testId(a, main)} data-main={main ? 'true' : undefined} onClick={() => run(a)}>{a.label}</Button>;
  };

  return (
    <div dir="rtl" data-testid="home" aria-label={PROFILE_TITLE[profile]} data-profile={profile}>
      <TourBanner />
      <div className="mb-5">
        <h1 className="text-2xl font-extrabold leading-9 text-ui-link" data-testid="home-hello">{hello}</h1>
        <p className="text-base text-ui-muted" data-testid="home-date">{today}</p>
      </div>
      {(primary || secondary.length > 0) && (
        <div className="mb-6 flex flex-wrap gap-3" data-testid="dash-quick">
          {primary && button(primary, true)}
          {secondary.map((a) => button(a, false))}
        </div>
      )}

      {failed && !data && <Card className="mb-4 p-5" role="alert" data-testid="home-error"><p className="mb-3 text-base font-bold">تعذر تحميل الأرقام. تأكد من الاتصال ثم أعد المحاولة.</p><Button variant="secondary" size="lg" onClick={load}>أعد المحاولة</Button></Card>}
      {!data && !failed && <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" data-testid="home-loading">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-32 w-full" />)}</div>}

      {data && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" data-testid="home-cards">
          {data.files && (<>
            <TileCard title="الوارد" icon={Inbox} testId="home-incoming" onOpen={() => onNavigate('incoming')}>
              <div className="flex gap-4"><Stat value={data.files.incoming.open} label="مفتوح" testId="home-incoming-open" /><Stat value={data.files.incoming.overdue} label="متأخر" tone="danger" testId="home-incoming-overdue" /></div>
              {data.files.incoming.open === 0 && <p className="text-base text-ui-muted">لا توجد ملفات واردة مفتوحة الآن.</p>}
            </TileCard>
            <TileCard title="الصادر" icon={Send} testId="home-outgoing" onOpen={() => onNavigate('outgoing')}>
              <div className="flex gap-4"><Stat value={data.files.outgoing.open} label="مفتوح" testId="home-outgoing-open" /><Stat value={data.files.outgoing.overdue} label="متأخر" tone="danger" testId="home-outgoing-overdue" /></div>
              {data.files.outgoing.open === 0 && <p className="text-base text-ui-muted">لا توجد ملفات صادرة مفتوحة الآن.</p>}
              {corr && corr.awaiting_reply > 0 && <p className="text-base" data-testid="home-awaiting-reply">{fmtNum(corr.awaiting_reply)} خطاب بانتظار الرد{corr.overdue > 0 && <span className="text-ui-danger"> — {fmtNum(corr.overdue)} تأخر رده</span>}</p>}
            </TileCard>
          </>)}

          <Card className="sm:col-span-2 xl:col-span-1" data-testid="home-waiting">
            <SectionTitle>ما ينتظرني</SectionTitle>
            <div className="p-3">
              {lines.length === 0 ? <EmptyState icon={CheckCircle2} title="لا شيء ينتظرك الآن" /> : (
                <ul className="flex flex-col gap-1">
                  {lines.map((l) => (
                    <li key={l.key}><button type="button" onClick={() => go(l.section)} data-testid={`home-wait-${l.key}`} className="ui-focus ui-motion flex min-h-11 w-full items-center justify-between gap-3 rounded-ui-sm px-3 py-2 text-start text-base hover:bg-ui-surface-2"><span>{l.label}</span><b dir="ltr" className="text-lg tabular-nums text-ui-link">{fmtNum(l.count)}</b></button></li>
                  ))}
                </ul>
              )}
              {data.mine && data.mine.length > 0 && (
                <ul className="mt-2 flex flex-col gap-1 border-t border-ui-border pt-2" data-testid="home-mine">
                  {data.mine.map((f) => (
                    <li key={f.id}><button type="button" onClick={() => window.dispatchEvent(new CustomEvent('poms:open-request', { detail: f.id }))} className="ui-focus ui-motion flex min-h-11 w-full items-center justify-between gap-3 rounded-ui-sm px-3 py-2 text-start text-base hover:bg-ui-surface-2">
                      <span className="min-w-0 truncate">{f.title}</span>{f.overdue && <span className="shrink-0 font-bold text-ui-danger">متأخر</span>}</button></li>
                  ))}
                </ul>
              )}
            </div>
          </Card>

          {data.missions && (
            <TileCard title="المأموريات" icon={ClipboardList} testId="home-missions" onOpen={() => onNavigate('missions')}>
              <div className="flex flex-wrap gap-4">
                {data.missions.scope === 'office' && <Stat value={data.missions.pending + data.missions.submitted} label="تنتظر القرار" testId="home-missions-pending" />}
                <Stat value={data.missions.running} label="خارج المكتب الآن" testId="home-missions-running" />
                <Stat value={data.missions.approved} label="معتمدة قادمة" testId="home-missions-approved" />
              </div>
            </TileCard>
          )}

          {canPresence && presence && (
            <TileCard title="الحضور الآن" icon={Activity} testId="home-presence" onOpen={() => onNavigate('presence')}>
              {presence.total === 0 ? <p className="text-base text-ui-muted">لا يوجد موظفون لعرضهم.</p> : (
                <div className="flex flex-wrap gap-4">
                  <Stat value={presence.by.working ?? 0} label="يعملون الآن" testId="home-presence-working" />
                  <Stat value={presence.by.idle ?? 0} label="خاملون" testId="home-presence-idle" />
                  <Stat value={presence.by.absent ?? 0} label="لم يظهروا اليوم" testId="home-presence-absent" />
                </div>
              )}
            </TileCard>
          )}

          <Card className="sm:col-span-2 xl:col-span-3" data-testid="home-activity">
            <SectionTitle>{data.activity.scope === 'office' ? 'آخر ما حدث في المكتب' : 'آخر ما فعلته'}</SectionTitle>
            {data.activity.items.length === 0 ? <EmptyState icon={Bell} title="لا يوجد نشاط بعد" description="سيظهر هنا ما تسجله وما يسجله زملاؤك." /> : (
              <ul className="divide-y divide-ui-border">
                {data.activity.items.map((a) => (
                  <li key={a.id} className="flex min-h-11 items-center justify-between gap-3 px-5 py-2 text-base">
                    <span className="min-w-0">{data.activity.scope === 'office' && <b>{a.actor} — </b>}{a.action}</span>
                    <time dateTime={a.at} className="shrink-0 text-ui-muted">{ago(a.at, Date.now(), numLocale())}</time>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
