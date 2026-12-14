// Organised archive — the daily archive. At 00:05 (Africa/Cairo) the previous day is archived as three PDFs under year/month folders:
//   التقارير اليومية / 2026 / 12 / 2026-12-13.pdf   the T05 activity report of the day (all employees, the owner's view)
//   حركة الموظفين  / 2026 / 12 / 2026-12-13.pdf   arrival, departure and activity ranges of each employee (T02 / T04 figures)         — owner and system administrator only
//   السجل الأمني   / 2026 / 12 / 2026-12-13.pdf   the audit log of the day (sign-ins, failed sign-ins, edits, deletions, restores, permission changes, backups) — owner and system administrator only
// A day that was missed (server down) is made up later; a day that exists is closed: running again changes nothing. «Now» can be injected in tests (POMS_TEST_ARCHIVE_NOW_FILE, never in production).
import fs from 'node:fs';
import { pool } from '../../src/db/index.ts';
import { ROLE_LABELS_AR } from '../rbac.ts';
import { firstLast } from '../presenceMath.ts';
import { ARCHIVE_ROOTS, q } from '../dms/store.ts';
import { archiveEnabled, audit, ensureRoot, fingerprintOf, getItem, guarded, injectedFault, storeAutoDoc, sub } from './core.ts';
import { cairoDay, cairoText, renderPdf, type PdfBlock } from './pdfKit.ts';

export const DAILY_KINDS = [
  { kind: 'daily-report', root: ARCHIVE_ROOTS.daily, label: 'تقرير نشاط اليوم', docType: 'تقرير يومي' },
  { kind: 'daily-staff', root: ARCHIVE_ROOTS.staff, label: 'حركة الموظفين', docType: 'حركة موظفين' },
  { kind: 'daily-security', root: ARCHIVE_ROOTS.security, label: 'السجل الأمني', docType: 'سجل أمني' },
] as const;
const MAX_BACK_DAYS = 400;
const MAX_AUDIT_LINES = 4000;

export function archiveNow(): Date {
  const file = process.env.POMS_TEST_ARCHIVE_NOW_FILE;
  if (file && process.env.NODE_ENV !== 'production') { try { const d = new Date(fs.readFileSync(file, 'utf8').trim()); if (!Number.isNaN(d.getTime())) return d; } catch { /* no injected clock: use the real one */ } }
  return new Date();
}
const addDays = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** The days that are due at `now`: every Cairo day strictly before (now − 5 minutes), i.e. yesterday is due from 00:05. */
export const lastDueDay = (now: Date) => addDays(cairoDay(new Date(now.getTime() - 5 * 60_000)), -1);

const dur = (sec: number) => { const s = Math.max(0, Math.round(sec)); return `${Math.floor(s / 3600)} س ${Math.floor((s % 3600) / 60)} د`; };
const hhmm = (epochSec: number | null) => (epochSec == null ? '—' : cairoText(epochSec * 1000).slice(11, 19));
const dayStart = `($1::date::timestamp AT TIME ZONE 'Africa/Cairo')`; const dayEnd = `(($1::date + 1)::timestamp AT TIME ZONE 'Africa/Cairo')`;

export interface DayFigures {
  day: string; hasData: boolean; totals: { employees: number; observed: number; activeSeconds: number; idleSeconds: number; missions: number };
  employees: { uid: string; fullName: string; jobTitle: string; roleLabel: string; observed: boolean; activeSeconds: number; idleSeconds: number; firstSeen: number | null; lastSeen: number | null; activeRanges: [number, number][]; idleRanges: [number, number][]; missions: number; actions: number }[];
}
/** Same figures as the owner's view of GET /api/reports/activity?period=daily (T05): active employees (and disabled ones measured that day), every employee, no scope cut. */
export async function dayFigures(day: string): Promise<DayFigures> {
  const people = await pool.query(`SELECT e.uid, e.full_name, e.job_title, e.role, e.status, COALESCE(d.active_seconds, 0)::bigint AS active_seconds, COALESCE(d.idle_seconds, 0)::bigint AS idle_seconds,
      COALESCE(d.active_ranges, '[]'::jsonb) AS active_ranges, COALESCE(d.idle_ranges, '[]'::jsonb) AS idle_ranges, (d.employee_uid IS NOT NULL AND d.active_seconds + d.idle_seconds > 0) AS observed
    FROM employees e LEFT JOIN app_activity_days d ON d.employee_uid = e.uid AND d.local_day = $1::text
    WHERE e.role <> 'member' AND (e.status = 'active' OR d.active_seconds + d.idle_seconds > 0) ORDER BY e.full_name, e.uid`, [day]);
  const missions = await pool.query(`SELECT employee_uid, count(*)::int AS n FROM office_missions WHERE COALESCE(actual_start, planned_start) >= ${dayStart} AND COALESCE(actual_start, planned_start) < ${dayEnd} GROUP BY 1`, [day]);
  const actions = await pool.query(`SELECT actor_uid, count(*)::int AS n FROM audit_logs WHERE created_at >= ${dayStart} AND created_at < ${dayEnd} GROUP BY 1`, [day]);
  const mBy = new Map(missions.rows.map((r) => [r.employee_uid as string, r.n as number])); const aBy = new Map(actions.rows.map((r) => [r.actor_uid as string, r.n as number]));
  const employees = people.rows.map((r) => {
    const fl = firstLast((r.active_ranges ?? []) as [number, number][], (r.idle_ranges ?? []) as [number, number][]);
    return { uid: r.uid as string, fullName: r.full_name as string, jobTitle: r.job_title as string, roleLabel: ROLE_LABELS_AR[r.role as keyof typeof ROLE_LABELS_AR] ?? (r.role as string), observed: Boolean(r.observed),
      activeSeconds: Number(r.active_seconds), idleSeconds: Number(r.idle_seconds), firstSeen: fl.firstSeen, lastSeen: fl.lastSeen, activeRanges: (r.active_ranges ?? []) as [number, number][], idleRanges: (r.idle_ranges ?? []) as [number, number][], missions: mBy.get(r.uid) ?? 0, actions: aBy.get(r.uid) ?? 0 };
  });
  return { day, hasData: employees.some((e) => e.observed), employees, totals: { employees: employees.length, observed: employees.filter((e) => e.observed).length,
    activeSeconds: employees.reduce((s, e) => s + e.activeSeconds, 0), idleSeconds: employees.reduce((s, e) => s + e.idleSeconds, 0), missions: employees.reduce((s, e) => s + e.missions, 0) } };
}

const AUDIT_CLASSES: [string, RegExp][] = [
  ['دخول فاشل', /فاشلة/], ['دخول', /^تسجيل دخول$|تسجيل الدخول/], ['نسخ احتياطي واستعادة نظام', /نسخة احتياطية|استعادة النظام/], ['تغيير صلاحيات', /صلاح/],
  ['حذف', /حذف|نقل .* (إلى|الى) سلة/], ['استعادة', /استعادة|restore/], ['تعديل', /تعديل|تحديث|edit|rename|move/],
];
const classify = (action: string) => AUDIT_CLASSES.find(([, re]) => re.test(action))?.[0] ?? 'أخرى';

async function buildBlocks(kind: string, day: string): Promise<{ blocks: PdfBlock[]; heading: string; subtitle: string }> {
  if (kind === 'daily-security') {
    const rows = (await pool.query(`SELECT created_at, actor_name, actor_username, action, module, target_type, target_id, details, ip_address FROM audit_logs WHERE created_at >= ${dayStart} AND created_at < ${dayEnd} ORDER BY created_at, id`, [day])).rows;
    const counts = new Map<string, number>(); for (const r of rows) { const c = classify(r.action); counts.set(c, (counts.get(c) ?? 0) + 1); }
    const blocks: PdfBlock[] = [{ t: 'kv', label: 'اليوم', value: day }, { t: 'kv', label: 'عدد الأحداث المسجلة', value: String(rows.length) }, { t: 'title', text: 'ملخص حسب النوع' },
      ...(counts.size ? [...counts].map(([k, n]) => ({ t: 'text' as const, text: `${k}: ${n}` })) : [{ t: 'text' as const, text: 'لا أحداث مسجلة في هذا اليوم.' }]), { t: 'title', text: 'سجل التدقيق' }];
    for (const r of rows.slice(0, MAX_AUDIT_LINES)) blocks.push({ t: 'text', text: `${cairoText(r.created_at).slice(11)} — ${r.actor_name}${r.actor_username ? ` (${r.actor_username})` : ''} — ${r.action} — ${r.module}/${r.target_type}${r.target_id ? ` ${String(r.target_id).slice(0, 40)}` : ''}${r.details ? ` — ${String(r.details).slice(0, 160)}` : ''}${r.ip_address ? ` — ${r.ip_address}` : ''}`, size: 20 });
    if (rows.length > MAX_AUDIT_LINES) blocks.push({ t: 'text', text: `… و${rows.length - MAX_AUDIT_LINES} حدثًا إضافيًا محفوظًا في سجل التدقيق نفسه.` });
    return { blocks, heading: 'السجل الأمني اليومي', subtitle: `سجل التدقيق ليوم ${day} — بتوقيت القاهرة` };
  }
  const f = await dayFigures(day);
  if (kind === 'daily-staff') {
    const blocks: PdfBlock[] = [{ t: 'kv', label: 'اليوم', value: day }, { t: 'kv', label: 'عدد الموظفين', value: String(f.totals.employees) }, { t: 'kv', label: 'من رُصد منهم', value: String(f.totals.observed) }];
    for (const e of f.employees) {
      blocks.push({ t: 'title', text: `${e.fullName} — ${e.jobTitle || e.roleLabel}` });
      if (!e.observed) blocks.push({ t: 'text', text: 'لم يُرصد نشاط للتطبيق في هذا اليوم (لا تُقدَّر ساعات).' });
      else blocks.push({ t: 'text', text: `الحضور (أول ظهور): ${hhmm(e.firstSeen)} — الانصراف (آخر ظهور): ${hhmm(e.lastSeen)}` }, { t: 'text', text: `النشاط الفعلي: ${dur(e.activeSeconds)} — الخمول: ${dur(e.idleSeconds)}` },
        { t: 'text', text: `فترات النشاط: ${e.activeRanges.slice(0, 24).map(([a, b]) => `${hhmm(a).slice(0, 5)}–${hhmm(b).slice(0, 5)}`).join('، ') || '—'}`, size: 22 });
      blocks.push({ t: 'text', text: `عمليات مسجلة باسمه في النظام: ${e.actions} — مأموريات بدأت في اليوم: ${e.missions}`, size: 22 });
    }
    return { blocks, heading: 'حركة الموظفين اليومية', subtitle: `حضور وانصراف ونشاط ${day} — للمالك ومدير النظام فقط` };
  }
  const blocks: PdfBlock[] = [{ t: 'kv', label: 'اليوم', value: day }, { t: 'kv', label: 'النطاق', value: 'جميع الموظفين' }];
  if (!f.hasData) blocks.push({ t: 'text', text: 'لا توجد قياسات نشاط لهذا اليوم (لا تُقدَّر ولا تُملأ أرقام غير مقاسة).' });
  blocks.push({ t: 'kv', label: 'الموظفون', value: String(f.totals.employees) }, { t: 'kv', label: 'من رُصد منهم', value: String(f.totals.observed) },
    { t: 'kv', label: 'إجمالي النشاط الفعلي', value: dur(f.totals.activeSeconds) }, { t: 'kv', label: 'إجمالي الخمول', value: dur(f.totals.idleSeconds) }, { t: 'kv', label: 'المأموريات التي بدأت', value: String(f.totals.missions) }, { t: 'title', text: 'تفصيل الموظفين' });
  for (const e of f.employees) blocks.push({ t: 'text', text: `${e.fullName} — ${e.observed ? `نشاط ${dur(e.activeSeconds)} · خمول ${dur(e.idleSeconds)} · ${hhmm(e.firstSeen)} إلى ${hhmm(e.lastSeen)}` : 'لم يُرصد'} · مأموريات ${e.missions}` });
  return { blocks, heading: 'تقرير نشاط اليوم', subtitle: `ليوم ${day} — الأرقام من قياسات التطبيق نفسه (T02) كما في تقارير المتابعة (T05)` };
}

export interface DailyOutcome { day: string; kind: string; status: 'archived' | 'failed' | 'exists'; archiveNo?: string; error?: string }
export async function archiveDay(day: string, kind: (typeof DAILY_KINDS)[number], ignoreBackoff = false): Promise<DailyOutcome> {
  const item = await getItem(kind.kind, day);
  if (item?.status === 'archived' && item.document_id) return { day, kind: kind.kind, status: 'exists' };
  if (item?.status === 'failed' && !ignoreBackoff && new Date(item.next_attempt_at).getTime() > Date.now()) return { day, kind: kind.kind, status: 'failed', error: item.last_error };
  const r = await guarded(kind.kind, day, async () => {
    injectedFault('daily');
    const [y, m] = day.split('-');
    const folder = await sub(await sub(await ensureRoot(kind.root), y), m);
    const built = await buildBlocks(kind.kind, day);
    const pdf = await renderPdf({ heading: built.heading, subtitle: built.subtitle, footer: `${kind.label} ${day}`, blocks: built.blocks });
    const doc = await storeAutoDoc({ kind: kind.kind, ref: day, folder, name: `${day}.pdf`, title: `${kind.label} ${day}`, pdf, fingerprint: fingerprintOf(kind.kind, day), docType: kind.docType, category: 'أرشفة يومية' });
    if (doc.created) await audit('أرشفة يومية تلقائية', 'daily', day, `${kind.label} ← ${doc.archiveNo}`);
    return doc.archiveNo;
  });
  return r.ok ? { day, kind: kind.kind, status: 'archived', archiveNo: r.value } : { day, kind: kind.kind, status: 'failed', error: r.error };
}

export interface DailyRun { due: string; from: string | null; days: number; created: number; failed: number; remaining: number }
/** Makes up every due day that is not archived yet (oldest first, `maxDays` per call so a long outage never blocks the server), then reports what is left. */
export async function runDailyArchive(opts: { now?: Date; maxDays?: number; pauseMs?: number; ignoreBackoff?: boolean } = {}): Promise<DailyRun> {
  const now = opts.now ?? archiveNow(); const due = lastDueDay(now);
  if (!archiveEnabled()) return { due, from: null, days: 0, created: 0, failed: 0, remaining: 0 };
  const first = (await q<{ d: string | null }>(`SELECT LEAST(
      (SELECT to_char(min(created_at) AT TIME ZONE 'Africa/Cairo', 'YYYY-MM-DD') FROM audit_logs), (SELECT min(local_day) FROM app_activity_days)) AS d`))[0]?.d ?? null;
  const oldest = addDays(due, -MAX_BACK_DAYS + 1);
  const from = first ? (first < oldest ? oldest : first) : null;
  const run: DailyRun = { due, from, days: 0, created: 0, failed: 0, remaining: 0 };
  if (!from || from > due) return run;
  const todo: string[] = []; for (let d = from; d <= due; d = addDays(d, 1)) todo.push(d);
  // a day is skipped cheaply when all three of its documents exist; the loop below only touches days with something missing
  const done = new Set((await q<{ ref: string; n: number }>(`SELECT ref, count(*)::int AS n FROM archive_items WHERE kind = ANY($1::text[]) AND status = 'archived' AND ref = ANY($2::text[]) GROUP BY ref`, [DAILY_KINDS.map((k) => k.kind), todo])).filter((x) => x.n >= DAILY_KINDS.length).map((x) => x.ref));
  const missing = todo.filter((d) => !done.has(d)); const batch = missing.slice(0, opts.maxDays ?? 31);
  for (const day of batch) {
    run.days++;
    for (const k of DAILY_KINDS) { const o = await archiveDay(day, k, opts.ignoreBackoff); if (o.status === 'archived') run.created++; else if (o.status === 'failed') run.failed++; }
    if (opts.pauseMs) await new Promise((r) => setTimeout(r, opts.pauseMs));
  }
  run.remaining = missing.length - batch.length;
  return run;
}
