// The sync engine. One run = read the whole sheet once, match columns by header text, identify every row by its stable key, then insert / update in bulk.
//   · idempotent: running it twice changes nothing the second time (same keys, same hashes);
//   · re-ordered rows keep their key (only source_row is refreshed); edited rows update the data but keep the staff review state (and are flagged "changed after review");
//   · a row that disappears from the sheet is only FLAGGED (missing_from_source) — it is never deleted, and it comes back if the row returns;
//   · one run per form at a time (PostgreSQL advisory lock); a second request answers "busy";
//   · any failure (no internet, revoked key, unshared sheet, renamed column) is written to the run log and the form, stored data stays untouched and visible, and a retry is scheduled with back-off.
import { pool, q } from '../dms/store.ts';
import { kickArchiveStructure } from '../archive/index.ts';
import { GoogleError, sheetRows, spreadsheetInfo, type ServiceAccount } from './google.ts';
import { newId, parseSheet, type FieldDef, type ParsedSheet } from './model.ts';
import { KeyError, unseal } from './vault.ts';

export class SyncError extends Error {}
export interface SyncResult { runId: string; busy?: boolean; status: 'success' | 'partial' | 'failed'; rowsRead: number; inserted: number; updated: number; unchanged: number; missing: number; skipped: number; duplicates: number; durationMs: number; error?: string }
const CHUNK = 500;
const userMessage = (e: unknown): string => {
  if (e instanceof GoogleError || e instanceof SyncError || e instanceof KeyError) return e.message.slice(0, 300);
  console.error('[POMS] e-forms sync internal error:', String((e as Error)?.message ?? e).replace(/\d{14}/g, '<id>').slice(0, 200));
  return 'خطأ داخلي أثناء المزامنة (سُجّل في سجل الخادم).';
};
const isRetryable = (e: unknown) => !(e instanceof GoogleError) || e.retryable || e.code === 'bad_response';
export const backoffMinutes = (failures: number) => Math.min(30, Math.max(1, 2 ** Math.max(0, failures - 1)));

export async function loadServiceAccount(credentialId: string | null): Promise<ServiceAccount> {
  if (!credentialId) throw new SyncError('الاستمارة غير مرتبطة بحساب خدمة.');
  const [c] = await q<{ encrypted_key: string; revoked_at: string | null; key_fingerprint: string; client_email: string }>('SELECT encrypted_key, revoked_at, key_fingerprint, client_email FROM ef_credentials WHERE id = $1', [credentialId]);
  if (!c) throw new SyncError('حساب الخدمة المرتبط محذوف.'); if (c.revoked_at) throw new SyncError('حساب الخدمة المرتبط ملغى: ارفع مفتاحًا جديدًا أو اربط الاستمارة بحساب آخر.');
  const k = JSON.parse(unseal(c.encrypted_key)) as { clientEmail: string; privateKey: string };
  return { clientEmail: k.clientEmail, privateKey: k.privateKey, fingerprint: c.key_fingerprint };
}

export interface FormRow { id: string; type_id: string; name: string; credential_id: string | null; spreadsheet_id: string; sheet_title: string; header_row: number; mapping: FieldDef[]; id_fields: string[]; consent_field: string; interval_minutes: number; enabled: boolean; status: string; consecutive_failures: number; retention_days: number }

async function applyChanges(form: FormRow, parsed: ParsedSheet, existing: Map<string, { id: string; row_hash: string; source_row: number; missing_from_source: boolean }>, purged: Set<string>) {
  const ins: number[] = []; const upd: number[] = []; const touch: number[] = []; let unchanged = 0; let skipped = 0;
  parsed.keys.forEach((key, i) => {
    if (purged.has(key)) { skipped++; return; }
    const e = existing.get(key);
    if (!e) ins.push(i); else if (e.row_hash !== parsed.hashes[i]) upd.push(i); else { unchanged++; if (e.source_row !== parsed.rowNumbers[i] || e.missing_from_source) touch.push(i); }
  });
  const seen = parsed.keys.filter((k) => !purged.has(k));
  const c = await pool().connect();
  try {
    await c.query('BEGIN');
    for (let o = 0; o < ins.length; o += CHUNK) {
      const part = ins.slice(o, o + CHUNK);
      await c.query(`INSERT INTO ef_submissions (id, form_id, type_id, source_key, row_hash, source_row, source_ts, data, search_text, consent_ok)
        SELECT u.id, $1, $2, u.k, u.h, u.r, u.ts, u.d::jsonb, u.s, u.c FROM unnest($3::text[], $4::text[], $5::text[], $6::int[], $7::text[], $8::text[], $9::text[], $10::boolean[]) AS u(id, k, h, r, ts, d, s, c)
        ON CONFLICT (form_id, source_key) DO NOTHING`,
      [form.id, form.type_id, part.map(() => newId()), part.map((i) => parsed.keys[i]), part.map((i) => parsed.hashes[i]), part.map((i) => parsed.rowNumbers[i]), part.map((i) => tsOf(form, parsed.values[i])), part.map((i) => JSON.stringify(parsed.values[i])), part.map((i) => parsed.search[i]), part.map((i) => parsed.consent[i])]);
    }
    for (let o = 0; o < upd.length; o += CHUNK) {
      const part = upd.slice(o, o + CHUNK);
      await c.query(`UPDATE ef_submissions t SET row_hash = u.h, data = u.d::jsonb, search_text = u.s, source_row = u.r, source_ts = u.ts, consent_ok = u.c, last_seen_at = now(), updated_at = now(),
          missing_from_source = false, missing_since = NULL, changed_after_review = (t.changed_after_review OR t.status IN ('approved', 'rejected')), version = t.version + 1
        FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::int[], $6::text[], $7::boolean[]) AS u(k, h, d, s, r, ts, c) WHERE t.form_id = $8 AND t.source_key = u.k`,
      [part.map((i) => parsed.keys[i]), part.map((i) => parsed.hashes[i]), part.map((i) => JSON.stringify(parsed.values[i])), part.map((i) => parsed.search[i]), part.map((i) => parsed.rowNumbers[i]), part.map((i) => tsOf(form, parsed.values[i])), part.map((i) => parsed.consent[i]), form.id]);
    }
    for (let o = 0; o < touch.length; o += CHUNK) {
      const part = touch.slice(o, o + CHUNK);
      await c.query(`UPDATE ef_submissions t SET source_row = u.r, last_seen_at = now(), missing_from_source = false, missing_since = NULL FROM unnest($1::text[], $2::int[]) AS u(k, r) WHERE t.form_id = $3 AND t.source_key = u.k`, [part.map((i) => parsed.keys[i]), part.map((i) => parsed.rowNumbers[i]), form.id]);
    }
    const miss = await c.query(`UPDATE ef_submissions SET missing_from_source = true, missing_since = now() WHERE form_id = $1 AND missing_from_source = false AND NOT (source_key = ANY($2::text[]))`, [form.id, seen]);
    await c.query('COMMIT');
    return { inserted: ins.length, updated: upd.length, unchanged, missing: miss.rowCount ?? 0, skipped };
  } catch (e) { await c.query('ROLLBACK').catch(() => undefined); throw e; } finally { c.release(); }
}
const tsOf = (form: FormRow, v: Record<string, string>) => { const f = form.mapping.find((m) => m.semantic === 'timestamp'); return f ? (v[f.key] ?? '') : ''; };

export const MASS_CHANGE_MARK = 'تغيّر جماعي في هوية الصفوف';
/** Protection against the classic real-world accident: the identifying column changed its FORMAT (date locale, number format) or the header row moved, so every row looks new while every stored row looks gone.
 *  Nothing is written; an administrator can accept the change explicitly (acceptMassChange) when the sheet was really replaced. */
const massChange = (existing: number, keys: string[], ex: Map<string, unknown>, purged: Set<string>) => {
  if (existing < 20) return false; const fresh = keys.filter((k) => !ex.has(k) && !purged.has(k)).length; const kept = keys.filter((k) => ex.has(k)).length;
  return fresh >= existing / 2 && kept <= existing / 2;
};

export async function syncForm(formId: string, trigger: 'manual' | 'auto' | 'retry', byUid = '', opts: { acceptMassChange?: boolean } = {}): Promise<SyncResult> {
  const [form] = await q<FormRow>('SELECT * FROM ef_forms WHERE id = $1', [formId]); if (!form) throw new SyncError('الاستمارة غير موجودة.');
  const lock = await pool().connect(); const t0 = performance.now(); const runId = newId();
  const empty = (status: SyncResult['status'], extra: Partial<SyncResult> = {}): SyncResult => ({ runId, status, rowsRead: 0, inserted: 0, updated: 0, unchanged: 0, missing: 0, skipped: 0, duplicates: 0, durationMs: Math.round(performance.now() - t0), ...extra });
  try {
    const got = (await lock.query('SELECT pg_try_advisory_lock(hashtext($1)) AS ok', [`ef-sync:${formId}`])).rows[0].ok as boolean;
    if (!got) return empty('failed', { busy: true, error: 'مزامنة هذه الاستمارة جارية الآن.' });
    await q(`INSERT INTO ef_sync_runs (id, form_id, trigger, by_uid) VALUES ($1, $2, $3, $4)`, [runId, formId, trigger, byUid]);
    let res: SyncResult;
    try {
      if (form.status === 'disconnected') throw new SyncError('الاتصال ملغى؛ أعد ربط الاستمارة أولًا.');
      const sa = await loadServiceAccount(form.credential_id);
      const rows = await sheetRows(sa, form.spreadsheet_id, form.sheet_title);
      const parsed = parseSheet(form.id, rows, form.header_row, form.mapping, form.id_fields, form.consent_field);
      if (parsed.missingHeaders.length) throw new SyncError(`أعمدة غير موجودة في الورقة (أُعيدت تسميتها أو حُذفت): ${parsed.missingHeaders.slice(0, 6).join('، ')}. لم يُغيَّر أي سجل.`);
      const ex = new Map((await q<{ id: string; source_key: string; row_hash: string; source_row: number; missing_from_source: boolean }>('SELECT id, source_key, row_hash, source_row, missing_from_source FROM ef_submissions WHERE form_id = $1', [form.id])).map((r) => [r.source_key, r]));
      const purged = new Set((await q<{ source_key: string }>('SELECT source_key FROM ef_purged WHERE form_id = $1', [form.id])).map((r) => r.source_key));
      if (!opts.acceptMassChange && massChange(ex.size, parsed.keys, ex, purged)) throw new SyncError(`${MASS_CHANGE_MARK}: كل الصفوف تقريبًا بدت جديدة وكل المخزَّن بدا مفقودًا (السبب المعتاد: تغيير تنسيق عمود التاريخ/الرقم الذي يُعرّف الصف، أو إزاحة صف العناوين، أو استبدال الملف). لم يُغيَّر أي سجل. أعد التنسيق السابق، أو اعتمد التغيير من زر «مزامنة مع قبول التغيير».`);
      const r = await applyChanges(form, parsed, ex, purged);
      res = empty(parsed.duplicates > 0 ? 'partial' : 'success', { rowsRead: Math.max(0, rows.length - form.header_row), ...r, skipped: r.skipped + parsed.skipped, duplicates: parsed.duplicates });
      await q(`UPDATE ef_forms SET status = 'ok', last_sync_at = now(), last_success_at = now(), last_error = '', consecutive_failures = 0, next_run_at = CASE WHEN interval_minutes > 0 THEN now() + make_interval(mins => interval_minutes) END WHERE id = $1`, [form.id]);
    } catch (e) {
      const msg = userMessage(e); const n = form.consecutive_failures + 1;
      res = empty('failed', { error: msg });
      await q(`UPDATE ef_forms SET status = CASE WHEN status = 'disconnected' THEN status ELSE 'error' END, last_sync_at = now(), last_error = $2, consecutive_failures = $3, next_run_at = CASE WHEN interval_minutes > 0 AND $5 THEN now() + make_interval(mins => $4) END WHERE id = $1`, [form.id, msg, n, backoffMinutes(n), isRetryable(e)]);
    }
    await q(`UPDATE ef_sync_runs SET finished_at = now(), status = $2, rows_read = $3, inserted = $4, updated = $5, unchanged = $6, missing = $7, skipped = $8, duplicates = $9, error_message = $10, duration_ms = $11 WHERE id = $1`, [runId, res.status, res.rowsRead, res.inserted, res.updated, res.unchanged, res.missing, res.skipped, res.duplicates, res.error ?? '', res.durationMs = Math.round(performance.now() - t0)]);
    if (res.inserted + res.updated > 0) kickArchiveStructure(); // every new / edited reply becomes one archive document (idempotent)
    return res;
  } finally { await lock.query('SELECT pg_advisory_unlock(hashtext($1))', [`ef-sync:${formId}`]).catch(() => undefined); lock.release(); }
}

/** What the "test connection" button shows before anything is saved: file title, sheets, the header row and a few rows. */
export async function probeSheet(sa: ServiceAccount, spreadsheetId: string, sheetTitle?: string) {
  const info = await spreadsheetInfo(sa, spreadsheetId); const title = sheetTitle || info.sheets[0]?.title;
  if (!title || !info.sheets.some((s) => s.title === title)) throw new GoogleError('not_found', 'اسم الورقة غير موجود في الملف.');
  const rows = await sheetRows(sa, spreadsheetId, title);
  return { title: info.title, sheets: info.sheets, sheet: title, headers: (rows[0] ?? []).map((h) => String(h).trim()), rowCount: Math.max(0, rows.length - 1), sample: rows.slice(1, 4) };
}

export async function markInterruptedRuns() { await q(`UPDATE ef_sync_runs SET status = 'failed', finished_at = now(), error_message = 'انقطعت المزامنة (أُعيد تشغيل الخادم).' WHERE status = 'running' AND started_at < now() - interval '2 minutes'`).catch(() => undefined); }
