/**
 * The home screen's decisions in one pure file (no React, no network): which kind of home a role gets, what its ONE main action is, which lines «ما ينتظرني» shows,
 * and how times are said in plain Arabic. The numbers themselves come from GET /api/home/summary, already cut by permission on the server;
 * everything here only decides what to SHOW, and never shows a block the account lacks the permission for.
 */
import type { AppSection } from '../types/poms';

export type HomeProfile = 'owner' | 'secretary_general' | 'leader' | 'employee';
export type Has = (permission: string) => boolean;

export const homeProfile = (role: string | undefined): HomeProfile =>
  role === 'office_owner' ? 'owner' : role === 'super_admin' || role === 'secretary_general' ? 'secretary_general' : role === 'secretariat_leader' ? 'leader' : 'employee';

export const PROFILE_TITLE: Record<HomeProfile, string> = {
  owner: 'نظرة سريعة على المكتب',
  secretary_general: 'متابعة عمل المكتب',
  leader: 'عمل أمانتك اليوم',
  employee: 'عملك اليوم',
};

export interface HomeSummary {
  generatedAt: string;
  files?: { incoming: { open: number; overdue: number }; outgoing: { open: number; overdue: number } };
  mine?: { id: string; number: string; title: string; status: string; direction: string; urgent: boolean; overdue: boolean }[];
  waiting: { assigned?: number; toApprove?: number; citizensReview?: number; missionsDecision?: number; tasks?: number; total: number };
  missions?: { scope: 'office' | 'mine'; pending: number; approved: number; running: number; submitted: number };
  activity: { scope: 'office' | 'mine'; items: { id: string; actor: string; action: string; module: string; at: string }[] };
}

export type ActionKind = 'new-incoming' | 'new-outgoing' | 'waiting' | 'reports' | 'find-citizen' | 'incoming' | 'archive';
export interface HomeAction { kind: ActionKind; label: string; section?: AppSection }

const ACTIONS: Record<ActionKind, (has: Has) => boolean> = {
  'new-incoming': (has) => has('requests.create'),
  'new-outgoing': (has) => has('requests.create'),
  waiting: () => true,
  reports: (has) => has('reports.view'),
  'find-citizen': (has) => has('c360.view') || has('citizens.view'),
  incoming: (has) => has('archive.view'),
  archive: (has) => has('archive.view'),
};
const LABEL: Record<ActionKind, string> = {
  'new-incoming': 'ملف وارد جديد', 'new-outgoing': 'ملف صادر جديد', waiting: 'ما ينتظر قراري', reports: 'افتح التقارير',
  'find-citizen': 'ابحث عن مواطن', incoming: 'افتح الوارد', archive: 'افتح الأرشيف',
};
const SECTION: Partial<Record<ActionKind, AppSection>> = { reports: 'reports', 'find-citizen': 'citizens360', incoming: 'incoming', archive: 'archive' };

/** Which actions each kind of home offers, best first. The first one the account may use is THE main button, the next ones are quiet buttons beside it. */
const ORDER: Record<HomeProfile, ActionKind[]> = {
  owner: ['waiting', 'reports', 'incoming'],
  secretary_general: ['new-outgoing', 'new-incoming', 'waiting'],
  leader: ['new-incoming', 'new-outgoing', 'waiting'],
  employee: ['new-incoming', 'new-outgoing', 'find-citizen'],
};
const FALLBACK: ActionKind[] = ['find-citizen', 'incoming', 'archive'];

/** The «waiting» button only makes sense when something waits: with nothing waiting the owner gets the reports instead. */
export function homeActions(profile: HomeProfile, has: Has, waitingTotal: number): { primary: HomeAction | null; secondary: HomeAction[] } {
  const usable = [...ORDER[profile], ...FALLBACK]
    .filter((k, i, a) => a.indexOf(k) === i)
    .filter((k) => ACTIONS[k](has) && (k !== 'waiting' || waitingTotal > 0))
    .map((kind): HomeAction => ({ kind, label: LABEL[kind], section: SECTION[kind] }));
  const owner = profile === 'owner';
  const picked = usable.slice(0, owner ? 2 : 3);
  return { primary: picked[0] ?? null, secondary: picked.slice(1) };
}

export interface WaitingLine { key: string; label: string; count: number; section: AppSection | 'notifications' }
/** «ما ينتظرني»: only lines with something in them, in plain words. */
export function waitingLines(w: HomeSummary['waiting']): WaitingLine[] {
  const all: WaitingLine[] = [
    { key: 'toApprove', label: 'ملفات تنتظر اعتمادك', count: w.toApprove ?? 0, section: 'requests' },
    { key: 'assigned', label: 'ملفات أُسندت إليك', count: w.assigned ?? 0, section: 'requests' },
    { key: 'missionsDecision', label: 'مأموريات تنتظر قرارك', count: w.missionsDecision ?? 0, section: 'missions' },
    { key: 'citizensReview', label: 'مواطنون جدد بانتظار مراجعتك', count: w.citizensReview ?? 0, section: 'citizens360' },
    { key: 'tasks', label: 'مهام وصلتك ولم تقرأها', count: w.tasks ?? 0, section: 'notifications' },
  ];
  return all.filter((l) => l.count > 0);
}

/** Where «ما ينتظر قراري» goes: the first line that has something in it. */
export const waitingTarget = (w: HomeSummary['waiting']): WaitingLine['section'] => waitingLines(w)[0]?.section ?? 'requests';

export const greetingFor = (hour: number): string => (hour >= 5 && hour < 12 ? 'صباح الخير' : hour >= 12 && hour < 18 ? 'مساء الخير' : 'مساء النور');
/** First word(s) of a full name for a friendly hello (never the job title). */
export const firstName = (fullName: string): string => fullName.trim().split(/\s+/).slice(0, 2).join(' ');

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [['day', 86400], ['hour', 3600], ['minute', 60]];
/** «قبل ٥ دقائق» / «الآن» in the digits the account chose. */
export function ago(iso: string, now: number, locale: string): string {
  const t = new Date(iso).getTime(); if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.round((now - t) / 1000)); if (s < 45) return 'الآن';
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  for (const [unit, size] of UNITS) if (s >= size) return rtf.format(-Math.floor(s / size), unit);
  return rtf.format(-1, 'minute');
}
