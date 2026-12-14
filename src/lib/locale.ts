/**
 * One place for how numbers and dates look on every screen. The person chooses Latin (1 2 3, the default) or Arabic-Indic (١ ٢ ٣) digits in the account menu;
 * the choice is kept in this browser and applied to dashboards, tables, dialogs and reports alike (the page reloads once after changing it).
 */
const KEY = 'poms_numerals';
export type Numerals = 'latn' | 'arab';

export function getNumerals(): Numerals {
  try { return localStorage.getItem(KEY) === 'arab' ? 'arab' : 'latn'; } catch { return 'latn'; }
}
export function setNumerals(v: Numerals): void {
  try { localStorage.setItem(KEY, v); } catch { /* the choice then lasts for this page only */ }
}
/** BCP-47 tag for Intl / toLocale*: Egyptian Arabic with the chosen digits. */
export const numLocale = (): string => (getNumerals() === 'arab' ? 'ar-EG' : 'ar-EG-u-nu-latn');

export const fmtNum = (n: number | string | null | undefined): string => (n === null || n === undefined || n === '' ? '—' : Number(n).toLocaleString(numLocale()));
export const fmtDate = (v?: string | Date | null, opts?: Intl.DateTimeFormatOptions): string => {
  if (!v) return '—'; const d = v instanceof Date ? v : new Date(v); return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString(numLocale(), opts);
};
export const fmtDateTime = (v?: string | Date | null, opts?: Intl.DateTimeFormatOptions): string => {
  if (!v) return '—'; const d = v instanceof Date ? v : new Date(v); return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString(numLocale(), opts);
};
/** Cairo office time (the screens that show «توقيت القاهرة»). */
export const cairo = (opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat => new Intl.DateTimeFormat(numLocale(), { timeZone: 'Africa/Cairo', ...opts });

const INDIC = '٠١٢٣٤٥٦٧٨٩';
/** Latin digits → Arabic-Indic when that is the chosen style (dd/mm/yyyy strings, counters built by hand). */
export const localizeDigits = (text: string): string => (getNumerals() === 'arab' ? text.replace(/[0-9]/g, (d) => INDIC[Number(d)]) : text);
