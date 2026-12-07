// Shared model of the e-forms feature: field mapping (validated), stable source keys, normalisation, consent parsing, CSV safety.
import crypto from 'node:crypto';

export const FIELD_TYPES = ['text', 'longtext', 'phone', 'nid', 'email', 'date', 'number', 'yesno'] as const;
export const SEMANTICS = ['name', 'nid', 'phone', 'email', 'consent', 'timestamp'] as const;
export interface FieldDef {
  key: string; label: string; header: string; type: (typeof FIELD_TYPES)[number];
  /** part of the stable row identity (at least one required) */ id?: boolean;
  /** shown as a column in the inbox list */ list?: boolean;
  /** used as the record's title */ title?: boolean;
  /** hidden from the list and from users without the section's review permission is NOT applied: «sensitive» fields are only shown in the detail view and excluded from exports unless noExport is false and the user may export */ sensitive?: boolean;
  /** never exported (e.g. attachments links, free personal notes) */ noExport?: boolean;
  semantic?: (typeof SEMANTICS)[number];
}
export const STATUSES = ['new', 'in_review', 'approved', 'rejected'] as const;
export type Status = (typeof STATUSES)[number];
export const STATUS_LABEL: Record<Status, string> = { new: 'جديد', in_review: 'قيد المراجعة', approved: 'معتمد', rejected: 'مرفوض' };
export type Section = 'graduates' | 'complaints' | 'memberships' | 'custom';
export const SECTIONS: Section[] = ['graduates', 'complaints', 'memberships', 'custom'];
export const sectionPerm = (section: string, verb: 'view' | 'review' | 'export' | 'convert') => `eforms.${SECTIONS.includes(section as Section) ? section : 'custom'}.${verb}`;

const KEY = /^[a-z][a-z0-9_]{0,39}$/;
export class ValidationError extends Error {}
/** Validates and cleans a mapping coming from the UI. Throws ValidationError with an Arabic message. */
export function validateMapping(raw: unknown, idFieldsRaw?: unknown): { mapping: FieldDef[]; idFields: string[] } {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 60) throw new ValidationError('حدّد من 1 إلى 60 عمودًا للربط.');
  const seen = new Set<string>(); const out: FieldDef[] = [];
  for (const r of raw) {
    const key = String(r?.key ?? '').trim(); const label = String(r?.label ?? '').trim().slice(0, 80); const header = String(r?.header ?? '').trim().slice(0, 200);
    if (!KEY.test(key)) throw new ValidationError(`مفتاح الحقل «${key}» غير صالح (حروف إنجليزية صغيرة وأرقام و_ ويبدأ بحرف).`);
    if (seen.has(key)) throw new ValidationError(`المفتاح «${key}» مكرر.`); seen.add(key);
    if (!label) throw new ValidationError(`اسم الحقل «${key}» فارغ.`); if (!header) throw new ValidationError(`عنوان العمود في الورقة للحقل «${key}» فارغ.`);
    const type = (FIELD_TYPES as readonly string[]).includes(r?.type) ? r.type : 'text';
    const semantic = (SEMANTICS as readonly string[]).includes(r?.semantic) ? r.semantic : undefined;
    out.push({ key, label, header, type, id: !!r?.id, list: !!r?.list, title: !!r?.title, sensitive: !!r?.sensitive, noExport: !!r?.noExport, ...(semantic ? { semantic } : {}) });
  }
  const ids = Array.isArray(idFieldsRaw) ? idFieldsRaw.map(String) : out.filter((f) => f.id).map((f) => f.key);
  if (!ids.length) throw new ValidationError('اختر عمودًا واحدًا على الأقل يُعرّف الصف تعريفًا ثابتًا (مثل الطابع الزمني أو الرقم القومي).');
  for (const k of ids) if (!seen.has(k)) throw new ValidationError(`عمود المعرّف «${k}» غير موجود بين الحقول.`);
  for (const f of out) f.id = ids.includes(f.key);
  return { mapping: out, idFields: ids };
}

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩'; const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
export const latinDigits = (s: string) => s.replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d))).replace(/[۰-۹]/g, (d) => String(FA_DIGITS.indexOf(d)));
const cleanCell = (s: unknown) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F‎‏‪-‮]/g, '').trim().slice(0, 4000);
/** Arabic-insensitive text for search: lower case, no diacritics/tatweel, أإآ→ا ى→ي ة→ه, Arabic digits → Latin. */
export const arNorm = (s: string) => latinDigits(s).toLowerCase().replace(/[ً-ٰٟـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim();
const idNorm = (type: string, v: string) => (type === 'nid' || type === 'phone' || type === 'number' ? latinDigits(v).replace(/\D/g, '') : arNorm(v));

export const sourceKey = (formId: string, fields: FieldDef[], ids: string[], values: Record<string, string>) =>
  crypto.createHash('sha256').update(`${formId}␟${ids.map((k) => idNorm(fields.find((f) => f.key === k)?.type ?? 'text', values[k] ?? '')).join('␟')}`).digest('hex').slice(0, 40);
export const rowHash = (fields: FieldDef[], values: Record<string, string>) => crypto.createHash('sha256').update(JSON.stringify(fields.map((f) => values[f.key] ?? ''))).digest('hex').slice(0, 40);

const TRUE_WORDS = new Set(['نعم', 'اوافق', 'أوافق', 'موافق', 'موافقه', 'موافقة', 'yes', 'y', 'true', '1', 'agree', 'agreed', 'i agree', 'ok', '✓', '✔']);
export function parseConsent(v: string): boolean { const s = arNorm(v); return TRUE_WORDS.has(s) || [...TRUE_WORDS].some((w) => w.length > 3 && s.startsWith(arNorm(w))); }

export interface ParsedSheet { values: Record<string, string>[]; rowNumbers: number[]; skipped: number; duplicates: number; keys: string[]; hashes: string[]; consent: (boolean | null)[]; search: string[]; missingHeaders: string[]; headers: string[] }
/** Turns raw sheet rows into mapped records with stable keys. Columns are matched by HEADER TEXT (so re-ordering columns does not break the link); rows are identified by the id fields (so re-ordering rows does not duplicate). */
export function parseSheet(formId: string, rows: string[][], headerRow: number, mapping: FieldDef[], idFields: string[], consentField: string): ParsedSheet {
  const hdr = (rows[headerRow - 1] ?? []).map((h) => arNorm(String(h ?? ''))); const headers = (rows[headerRow - 1] ?? []).map((h) => String(h ?? '').trim());
  const idx = new Map<string, number>(); hdr.forEach((h, i) => { if (h && !idx.has(h)) idx.set(h, i); });
  const missingHeaders = mapping.filter((f) => !idx.has(arNorm(f.header))).map((f) => f.header);
  const out: ParsedSheet = { values: [], rowNumbers: [], skipped: 0, duplicates: 0, keys: [], hashes: [], consent: [], search: [], missingHeaders, headers };
  if (missingHeaders.length) return out;
  const seen = new Set<string>();
  for (let i = headerRow; i < rows.length; i++) {
    const row = rows[i] ?? []; const values: Record<string, string> = {}; let any = false;
    for (const f of mapping) { const v = cleanCell(row[idx.get(arNorm(f.header))!]); values[f.key] = v; if (v) any = true; }
    if (!any || idFields.some((k) => !values[k])) { out.skipped++; continue; }
    const key = sourceKey(formId, mapping, idFields, values);
    if (seen.has(key)) { out.duplicates++; continue; } seen.add(key);
    out.values.push(values); out.rowNumbers.push(i + 1); out.keys.push(key); out.hashes.push(rowHash(mapping, values));
    out.consent.push(consentField ? parseConsent(values[consentField] ?? '') : null);
    out.search.push(arNorm(mapping.map((f) => values[f.key]).filter(Boolean).join(' ')).slice(0, 2000));
  }
  return out;
}

/** CSV cell safe against spreadsheet formula injection. */
export const csvCell = (v: unknown) => { let s = v == null ? '' : String(v); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const newId = () => crypto.randomUUID();
