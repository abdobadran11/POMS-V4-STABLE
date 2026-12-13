// T05 activity reports: period boundaries as half-open ranges of Africa/Cairo LOCAL days [start, endExclusive). Pure date arithmetic on 'YYYY-MM-DD' strings:
// the clock never enters, so a 23-hour or 25-hour day (Egypt's daylight-saving change) is still exactly one day.
export type ReportPeriod = 'daily' | 'weekly' | 'monthly' | 'yearly';
export const REPORT_PERIODS: ReportPeriod[] = ['daily', 'weekly', 'monthly', 'yearly'];
export interface PeriodRange { period: ReportPeriod; start: string; endExclusive: string; endInclusive: string; days: number; bucket: 'none' | 'day' | 'month' }
const MIN_YEAR = 2000, MAX_YEAR = 2100;
export function parseLocalDate(s: unknown): Date | null {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const [y, m, d] = s.split('-').map(Number);
  if (y < MIN_YEAR || y > MAX_YEAR) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? dt : null;
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + n));
// Weeks run Saturday to Friday (Egypt's working week); months and years are calendar ones.
export function periodRange(period: ReportPeriod, anchor: unknown): PeriodRange | null {
  const a = parseLocalDate(anchor);
  if (!a || !REPORT_PERIODS.includes(period)) return null;
  let start: Date, end: Date, bucket: PeriodRange['bucket'];
  if (period === 'daily') { start = a; end = addDays(a, 1); bucket = 'none'; }
  else if (period === 'weekly') { start = addDays(a, -((a.getUTCDay() + 1) % 7)); end = addDays(start, 7); bucket = 'day'; }
  else if (period === 'monthly') { start = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), 1)); end = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth() + 1, 1)); bucket = 'day'; }
  else { start = new Date(Date.UTC(a.getUTCFullYear(), 0, 1)); end = new Date(Date.UTC(a.getUTCFullYear() + 1, 0, 1)); bucket = 'month'; }
  return { period, start: iso(start), endExclusive: iso(end), endInclusive: iso(addDays(end, -1)), days: Math.round((+end - +start) / 86400000), bucket };
}
