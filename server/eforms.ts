// Electronic forms API (/api/eforms/*): Google-Sheets connections (read-only service account), credentials vault, sync, per-section review inboxes, export, complaint → official request.
// Every permission is enforced HERE (a hidden section answers 404, a missing action 403); the UI only mirrors it. Audit entries never contain record values or keys.
import { kickRequestArchive } from './requestArchive.ts';
import { kickArchiveStructure } from './archive/index.ts';
import type { Express, Request, Response } from 'express';
import type { ChatContext } from './chat.ts';
import { appendAuditPg } from './pgStore.ts';
import { hasPermission } from './rbac.ts';
import { q, tx, type Emp } from './dms/store.ts';
import { accessToken, GoogleError, parseSpreadsheetRef, reachSheets, reachToken, spreadsheetInfo } from './eforms/google.ts';
import { arNorm, csvCell, newId, sectionPerm, STATUSES, STATUS_LABEL, validateMapping, ValidationError, type FieldDef, type Status } from './eforms/model.ts';
import { startEformsScheduler } from './eforms/scheduler.ts';
import { loadServiceAccount, probeSheet, syncForm } from './eforms/sync.ts';
import { KeyError, parseServiceAccountKey, seal, unseal } from './eforms/vault.ts';
import { describeVaultKey } from './eforms/vaultKeys.ts';

type R = Request & { employee: Emp };
const str = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const intIn = (v: unknown, def: number, min: number, max: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : def; };
interface TypeRow { id: string; key: string; label: string; section: string; description: string; builtin: boolean; active: boolean; sort: number }
const KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;
const ANY_VIEW = (e: Emp) => e.role === 'super_admin' || (e.permissions ?? []).some((p) => p.startsWith('eforms.'));
const can = (e: Emp, t: TypeRow, verb: 'view' | 'review' | 'export' | 'convert') => hasPermission(e, sectionPerm(t.section, verb));
const lastListAudit = new Map<string, number>();

export function registerEformsRoutes(app: Express, ctx: ChatContext) {
  const { requireAuth, requirePerm, asyncHandler } = ctx;
  const audit = (req: R, action: string, targetType: string, targetId: string, details: string, prev?: Record<string, unknown>, next?: Record<string, unknown>) =>
    appendAuditPg({ actorUid: req.employee.uid, actorUsername: req.employee.username, actorName: req.employee.fullName, action, module: 'eforms', targetType, targetId, details, ipAddress: ctx.getClientIp(req), userAgent: ctx.getUserAgent(req), prevValues: prev ?? null, newValues: next ?? null });
  const fail = (res: Response, status: number, error: string) => { res.status(status).json({ error }); };
  const typeById = async (idOrKey: string) => (await q<TypeRow>('SELECT * FROM ef_types WHERE (id = $1 OR key = $1) AND active', [idOrKey]))[0];
  const typesFor = async (e: Emp, verb: 'view' | 'review' | 'export' | 'convert' = 'view') => (await q<TypeRow>('SELECT * FROM ef_types WHERE active ORDER BY sort, label')).filter((t) => can(e, t, verb));
  const manage = [requireAuth, requirePerm('eforms.manage')] as const;
  // a body that is not valid JSON (e.g. a half-pasted key file) must never be echoed back by the generic error handler: it could carry a piece of the key
  app.use('/api/eforms', (err: unknown, _req: Request, res: Response, next: (e?: unknown) => void) => {
    const t = (err as { type?: string })?.type; if (t === 'entity.parse.failed') return fail(res, 400, 'الطلب ليس JSON صالحًا (قد يكون ملف المفتاح ناقصًا). اختر ملف المفتاح بزر «اختيار ملف» بدل لصقه.');
    if (t === 'entity.too.large') return fail(res, 413, 'الطلب أكبر من المسموح.'); next(err);
  });
  // a type the caller cannot view does not exist for them (404), exactly like hidden items elsewhere in POMS
  const viewableType = async (req: R, res: Response, idOrKey: string): Promise<TypeRow | null> => { const t = idOrKey ? await typeById(idOrKey) : undefined; if (!t || !can(req.employee, t, 'view')) { fail(res, 404, 'القسم غير موجود.'); return null; } return t; };
  const mappingsOf = async (typeId: string) => { const rows = await q<{ id: string; name: string; mapping: FieldDef[] }>('SELECT id, name, mapping FROM ef_forms WHERE type_id = $1 ORDER BY created_at', [typeId]); const fields = new Map<string, FieldDef>(); for (const f of rows) for (const m of f.mapping) if (!fields.has(m.key)) fields.set(m.key, m); return { forms: rows, fields: [...fields.values()] }; };

  // ------------------------------------------------------------------------------------------ overview, types
  app.get('/api/eforms/overview', requireAuth, asyncHandler(async (req, res) => {
    const e = (req as R).employee; if (!ANY_VIEW(e)) return fail(res, 403, 'لا تملك صلاحية الاستمارات الإلكترونية.');
    const types = (await q<TypeRow>('SELECT * FROM ef_types WHERE active ORDER BY sort, label')); const admin = hasPermission(e, 'eforms.manage'); const viewable = types.filter((t) => can(e, t, 'view'));
    const counts = await q<{ type_id: string; status: string; n: number; missing: number; changed: number }>(`SELECT type_id, status, count(*)::int n, count(*) FILTER (WHERE missing_from_source)::int missing, count(*) FILTER (WHERE changed_after_review)::int changed FROM ef_submissions WHERE type_id = ANY($1) GROUP BY type_id, status`, [viewable.map((t) => t.id)]);
    const forms = await q<{ type_id: string; status: string; enabled: boolean; last_sync_at: string | null; last_success_at: string | null; n: number }>(`SELECT type_id, status, enabled, last_sync_at, last_success_at, 1 n FROM ef_forms`);
    const out = types.filter((t) => admin || can(e, t, 'view')).map((t) => {
      const mine = counts.filter((c) => c.type_id === t.id); const total = mine.reduce((a, c) => a + c.n, 0); const by = (s: string) => mine.filter((c) => c.status === s).reduce((a, c) => a + c.n, 0); const fs = forms.filter((f) => f.type_id === t.id);
      return { id: t.id, key: t.key, label: t.label, section: t.section, canView: can(e, t, 'view'), canReview: can(e, t, 'review'), canExport: can(e, t, 'export'), canConvert: can(e, t, 'convert'),
        counts: can(e, t, 'view') ? { total, new: by('new'), in_review: by('in_review'), approved: by('approved'), rejected: by('rejected'), missing: mine.reduce((a, c) => a + c.missing, 0), changedAfterReview: mine.reduce((a, c) => a + c.changed, 0) } : null,
        connections: { total: fs.length, ok: fs.filter((f) => f.status === 'ok').length, error: fs.filter((f) => f.status === 'error').length, disconnected: fs.filter((f) => f.status === 'disconnected').length, waiting: fs.filter((f) => f.status === 'new').length },
        lastSyncAt: fs.map((f) => f.last_success_at).filter(Boolean).sort().at(-1) ?? null, lastAttemptAt: fs.map((f) => f.last_sync_at).filter(Boolean).sort().at(-1) ?? null };
    });
    const sum = (k: 'total' | 'new' | 'in_review' | 'approved' | 'rejected') => out.reduce((a, t) => a + (t.counts?.[k] ?? 0), 0);
    res.json({ types: out, totals: { total: sum('total'), new: sum('new'), in_review: sum('in_review'), approved: sum('approved'), rejected: sum('rejected'), lastSyncAt: out.map((t) => t.lastSyncAt).filter(Boolean).sort().at(-1) ?? null }, canManage: admin });
  }));

  app.get('/api/eforms/types/:id/fields', requireAuth, asyncHandler(async (req, res) => {
    const t = await viewableType(req as R, res, str(req.params.id, 80)); if (!t) return;
    const { forms, fields } = await mappingsOf(t.id);
    res.json({ type: { id: t.id, key: t.key, label: t.label, section: t.section }, forms: forms.map((f) => ({ id: f.id, name: f.name })), fields: fields.map((f) => ({ key: f.key, label: f.label, type: f.type, list: !!f.list && !f.sensitive, title: !!f.title, sensitive: !!f.sensitive, semantic: f.semantic ?? null })) });
  }));
  app.post('/api/eforms/types', ...manage, asyncHandler(async (req, res) => {
    const label = str(req.body?.label, 80); const description = str(req.body?.description, 300); if (label.length < 2) return fail(res, 400, 'اكتب اسم نوع الاستمارة.');
    if ((await q<{ n: number }>("SELECT count(*)::int n FROM ef_types WHERE section = 'custom'"))[0].n >= 30) return fail(res, 400, 'بلغتَ حد الأنواع المضافة (30).');
    const key = `custom_${newId().slice(0, 8)}`; const id = `ef_type_${key}`;
    await q(`INSERT INTO ef_types (id, key, label, section, description, builtin, sort) VALUES ($1, $2, $3, 'custom', $4, false, 100 + (SELECT count(*) FROM ef_types))`, [id, key, label, description]);
    await audit(req as R, 'إضافة نوع استمارة', 'eforms_type', id, `نوع جديد: ${label}`); res.json({ id, key, label, section: 'custom' });
  }));
  app.put('/api/eforms/types/:id', ...manage, asyncHandler(async (req, res) => {
    const [t] = await q<TypeRow>('SELECT * FROM ef_types WHERE id = $1', [str(req.params.id, 80)]); if (!t) return fail(res, 404, 'النوع غير موجود.');
    const label = str(req.body?.label, 80) || t.label; const active = t.builtin ? true : req.body?.active !== false;
    await q('UPDATE ef_types SET label = $2, description = $3, active = $4 WHERE id = $1', [t.id, label, str(req.body?.description, 300) || t.description, active]);
    await audit(req as R, 'تعديل نوع استمارة', 'eforms_type', t.id, `الاسم: ${label} · ${active ? 'مفعّل' : 'معطّل'}`); res.json({ ok: true });
  }));

  // ------------------------------------------------------------------------------------------ credentials (service accounts)
  const credOut = (c: any) => ({ id: c.id, label: c.label, clientEmail: c.client_email, projectId: c.project_id, fingerprint: c.key_fingerprint, createdAt: c.created_at, rotatedAt: c.rotated_at, revokedAt: c.revoked_at, lastVerifiedAt: c.last_verified_at, lastVerifyError: c.last_verify_error, usedBy: Number(c.used_by ?? 0) });
  const CRED_SQL = `SELECT c.id, c.label, c.client_email, c.project_id, c.key_fingerprint, c.created_at, c.rotated_at, c.revoked_at, c.last_verified_at, c.last_verify_error, (SELECT count(*) FROM ef_forms f WHERE f.credential_id = c.id) used_by FROM ef_credentials c`;
  app.get('/api/eforms/credentials', ...manage, asyncHandler(async (_req, res) => { res.json({ items: (await q(`${CRED_SQL} ORDER BY c.created_at`)).map(credOut) }); }));
  const verifyCred = async (id: string) => {
    try { const sa = await loadServiceAccount(id); const { accessToken, forgetToken } = await import('./eforms/google.ts'); forgetToken(sa); /* always a FRESH token request: a cached one would say «OK» without asking Google */ await accessToken(sa); await q(`UPDATE ef_credentials SET last_verified_at = now(), last_verify_error = '' WHERE id = $1`, [id]); return { ok: true as const }; }
    catch (e) { const msg = e instanceof GoogleError || e instanceof KeyError ? e.message : 'تعذّر التحقق من الحساب.'; await q(`UPDATE ef_credentials SET last_verify_error = $2 WHERE id = $1`, [id, msg]); return { ok: false as const, error: msg }; }
  };
  const sealKey = (k: ReturnType<typeof parseServiceAccountKey>) => seal(JSON.stringify({ clientEmail: k.clientEmail, privateKey: k.privateKey, projectId: k.projectId }));
  app.post('/api/eforms/credentials', ...manage, asyncHandler(async (req, res) => {
    const label = str(req.body?.label, 80); if (label.length < 2) return fail(res, 400, 'اكتب اسمًا للحساب.');
    let k; try { k = parseServiceAccountKey(String(req.body?.keyJson ?? '')); } catch (e) { return fail(res, 400, e instanceof KeyError ? e.message : 'ملف المفتاح غير صالح.'); }
    if ((await q<{ n: number }>('SELECT count(*)::int n FROM ef_credentials WHERE revoked_at IS NULL'))[0].n >= 20) return fail(res, 400, 'بلغتَ حد حسابات الخدمة (20).');
    const id = newId(); const emp = (req as R).employee;
    await q(`INSERT INTO ef_credentials (id, label, client_email, project_id, encrypted_key, key_fingerprint, created_by_uid, created_by_name) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, [id, label, k.clientEmail, k.projectId, sealKey(k), k.fingerprint, emp.uid, emp.fullName]);
    await audit(req as R, 'إضافة حساب خدمة Google', 'eforms_credential', id, `${label} · ${k.clientEmail} · بصمة ${k.fingerprint}`);
    const v = await verifyCred(id); res.json({ ...credOut((await q(`${CRED_SQL} WHERE c.id = $1`, [id]))[0]), verify: v });
  }));
  app.put('/api/eforms/credentials/:id/key', ...manage, asyncHandler(async (req, res) => {
    const id = str(req.params.id, 80); const [c] = await q('SELECT id, label FROM ef_credentials WHERE id = $1', [id]); if (!c) return fail(res, 404, 'الحساب غير موجود.');
    let k; try { k = parseServiceAccountKey(String(req.body?.keyJson ?? '')); } catch (e) { return fail(res, 400, e instanceof KeyError ? e.message : 'ملف المفتاح غير صالح.'); }
    await q(`UPDATE ef_credentials SET encrypted_key = $2, client_email = $3, project_id = $4, key_fingerprint = $5, rotated_at = now(), revoked_at = NULL, last_verify_error = '' WHERE id = $1`, [id, sealKey(k), k.clientEmail, k.projectId, k.fingerprint]);
    await q(`UPDATE ef_forms SET status = 'new', last_error = '', consecutive_failures = 0, next_run_at = NULL WHERE credential_id = $1 AND status IN ('disconnected', 'error')`, [id]);
    await audit(req as R, 'تغيير مفتاح حساب خدمة Google', 'eforms_credential', id, `${c.label} · بصمة جديدة ${k.fingerprint}`);
    res.json({ ...credOut((await q(`${CRED_SQL} WHERE c.id = $1`, [id]))[0]), verify: await verifyCred(id) });
  }));
  app.post('/api/eforms/credentials/:id/verify', ...manage, asyncHandler(async (req, res) => { const id = str(req.params.id, 80); if (!(await q('SELECT 1 FROM ef_credentials WHERE id = $1', [id])).length) return fail(res, 404, 'الحساب غير موجود.'); res.json(await verifyCred(id)); }));
  // Readiness checklist for the first REAL connection: vault, route to Google, this machine's clock, and (optionally) a real token request for one account. No secret is ever part of the answer.
  app.post('/api/eforms/diagnose', ...manage, asyncHandler(async (req, res) => {
    type Check = { id: string; label: string; ok: boolean; level: 'ok' | 'warn' | 'fail'; detail: string; hint: string };
    const checks: Check[] = []; const add = (id: string, label: string, level: Check['level'], detail: string, hint = '') => checks.push({ id, label, ok: level !== 'fail', level, detail, hint });
    try { const probe = 'poms-vault-selftest'; if (unseal(seal(probe)) !== probe) throw new Error('mismatch'); add('vault', 'خزنة المفاتيح (التشفير)', 'ok', 'التشفير وفكّه يعملان.'); }
    catch { add('vault', 'خزنة المفاتيح (التشفير)', 'fail', 'تعذّر تشغيل التشفير.', 'تأكد أن مجلد المكتب قابل للكتابة أو حدّد EFORMS_VAULT_KEY.'); }
    try { const v = describeVaultKey(); add('vault-key', 'مكان مفتاح الخزنة', v.separatedFromData ? 'ok' : 'warn', v.source === 'env' ? 'المفتاح في إعدادات الخدمة (خارج مجلد المكتب).' : v.separatedFromData ? 'المفتاح في مجلد المفاتيح الخاص بالمستخدم، خارج مجلد المكتب.' : 'المفتاح داخل مجلد المكتب (.system_db) بجوار النسخ الاحتياطية: من ينسخ المجلد يأخذ المفتاح معه.', v.separatedFromData ? '' : 'انسخ المفتاح (ولا تنقله) إلى مجلد المفاتيح بالأمر «npx tsx tools/dev/eforms-vault-key.ts copy-legacy» أو حدّد EFORMS_VAULT_KEY في إعدادات الخدمة؛ لا يُنقل المفتاح تلقائيًا حتى لا تضيع بيانات الاعتماد.'); } catch { /* the vault check above already reports a broken key store */ }
    const [tk, sh] = await Promise.all([reachToken(), reachSheets()]);
    add('token', 'الوصول إلى خادم دخول Google', tk.ok ? 'ok' : 'fail', tk.ok ? `وصل الرد خلال ${tk.ms} مللي ثانية.` : tk.error === 'timeout' ? 'انتهت المهلة.' : 'لا يوجد اتصال.', tk.ok ? '' : 'تحقق من إنترنت السيرفر ومن أن جدار الحماية/الوكيل يسمح بـ oauth2.googleapis.com عبر HTTPS (المنفذ 443).');
    add('sheets', 'الوصول إلى Google Sheets API', sh.ok ? 'ok' : 'fail', sh.ok ? `وصل الرد خلال ${sh.ms} مللي ثانية.` : sh.error === 'timeout' ? 'انتهت المهلة.' : 'لا يوجد اتصال.', sh.ok ? '' : 'اسمح بـ sheets.googleapis.com عبر HTTPS (المنفذ 443).');
    const skew = [tk.skewSeconds, sh.skewSeconds].find((v) => v !== undefined);
    if (skew === undefined) add('clock', 'ساعة هذا الجهاز', 'warn', 'لم يُحدَّد فرق الوقت.', 'تأكد يدويًا أن التاريخ والوقت صحيحان.');
    else { const a = Math.abs(skew); add('clock', 'ساعة هذا الجهاز', a <= 60 ? 'ok' : a <= 300 ? 'warn' : 'fail', a <= 60 ? `مضبوطة (فرق ${a} ثانية).` : `الفرق عن Google ${a} ثانية.`, a <= 60 ? '' : 'اضبط التاريخ والوقت والمنطقة الزمنية (يفضَّل مزامنة الوقت تلقائيًا)؛ فرق الوقت الكبير يجعل Google يرفض الدخول.'); }
    const creds = await q<{ id: string; label: string }>('SELECT id, label FROM ef_credentials WHERE revoked_at IS NULL ORDER BY created_at');
    if (!creds.length) add('credentials', 'حسابات الخدمة', 'warn', 'لم يُضَف حساب خدمة بعد.', 'أضف مفتاح JSON من «حسابات Google».');
    else {
      const want = str(req.body?.credentialId, 80); const list = want ? creds.filter((c) => c.id === want) : creds;
      for (const c of list) { const v = await verifyCred(c.id); add(`cred:${c.id}`, `تسجيل دخول الحساب «${c.label}» عند Google`, v.ok ? 'ok' : 'fail', v.ok ? 'قبل Google المفتاح وأصدر رمز دخول.' : v.error, v.ok ? '' : 'راجع الرسالة أعلاه؛ المفتاح لا يظهر هنا أبدًا.'); }
    }
    await audit(req as R, 'فحص جاهزية الاستمارات', 'eforms_diagnose', 'diagnose', `${checks.filter((c) => c.level === 'ok').length} سليم · ${checks.filter((c) => c.level === 'warn').length} تنبيه · ${checks.filter((c) => c.level === 'fail').length} فشل`);
    res.json({ checkedAt: new Date().toISOString(), ready: checks.every((c) => c.ok), checks });
  }));
  app.delete('/api/eforms/credentials/:id', ...manage, asyncHandler(async (req, res) => {
    const id = str(req.params.id, 80); const [c] = await q('SELECT label FROM ef_credentials WHERE id = $1', [id]); if (!c) return fail(res, 404, 'الحساب غير موجود.');
    await q(`UPDATE ef_credentials SET encrypted_key = '', revoked_at = now() WHERE id = $1`, [id]);   // the sealed key is destroyed, not just hidden
    const n = (await q(`UPDATE ef_forms SET status = 'disconnected', enabled = false, last_error = 'أُلغي حساب الخدمة', next_run_at = NULL WHERE credential_id = $1 AND status <> 'disconnected' RETURNING id`, [id])).length;
    await audit(req as R, 'إلغاء حساب خدمة Google', 'eforms_credential', id, `${c.label} · فُصلت ${n} استمارة (بياناتها المحفوظة باقية)`); res.json({ ok: true, disconnectedForms: n });
  }));

  // ------------------------------------------------------------------------------------------ forms (connections)
  const FORM_SQL = `SELECT f.*, t.label type_label, t.section, c.label credential_label, c.client_email, c.revoked_at credential_revoked,
      (SELECT count(*)::int FROM ef_submissions s WHERE s.form_id = f.id) records, (SELECT count(*)::int FROM ef_submissions s WHERE s.form_id = f.id AND s.missing_from_source) missing_records FROM ef_forms f JOIN ef_types t ON t.id = f.type_id LEFT JOIN ef_credentials c ON c.id = f.credential_id`;
  const formOut = (f: any) => ({ id: f.id, typeId: f.type_id, typeLabel: f.type_label, section: f.section, name: f.name, credentialId: f.credential_id, credentialLabel: f.credential_label, clientEmail: f.client_email, credentialRevoked: !!f.credential_revoked, spreadsheetId: f.spreadsheet_id, sheetTitle: f.sheet_title, headerRow: f.header_row, mapping: f.mapping, idFields: f.id_fields, purpose: f.purpose, consentText: f.consent_text, consentField: f.consent_field, requireConsent: f.require_consent, retentionDays: f.retention_days, intervalMinutes: f.interval_minutes, enabled: f.enabled, status: f.status, lastSyncAt: f.last_sync_at, lastSuccessAt: f.last_success_at, lastError: f.last_error, consecutiveFailures: f.consecutive_failures, nextRunAt: f.next_run_at, records: f.records, missingRecords: f.missing_records, createdAt: f.created_at });
  app.get('/api/eforms/forms', ...manage, asyncHandler(async (_req, res) => { res.json({ items: (await q(`${FORM_SQL} ORDER BY t.sort, f.created_at`)).map(formOut) }); }));

  const readFormBody = async (b: any, current?: any) => {
    const typeId = str(b?.typeId, 80) || current?.type_id; const [t] = await q<TypeRow>('SELECT * FROM ef_types WHERE id = $1 AND active', [typeId]); if (!t) throw new ValidationError('اختر نوع الاستمارة.');
    const name = str(b?.name, 100) || current?.name; if (!name || name.length < 2) throw new ValidationError('اكتب اسم الاستمارة.');
    const credentialId = str(b?.credentialId, 80) || current?.credential_id; if (!credentialId) throw new ValidationError('اختر حساب الخدمة.');
    const spreadsheetId = b?.url !== undefined ? parseSpreadsheetRef(String(b.url)) : current?.spreadsheet_id; if (!spreadsheetId) throw new ValidationError('رابط Google Sheets غير صالح (يجب أن يكون من docs.google.com/spreadsheets/d/…).');
    const sheetTitle = str(b?.sheet, 120) || current?.sheet_title; if (!sheetTitle) throw new ValidationError('اختر الورقة.');
    const { mapping, idFields } = validateMapping(b?.mapping ?? current?.mapping, b?.idFields ?? current?.id_fields);
    const consentField = str(b?.consentField, 40) ?? ''; if (consentField && !mapping.some((f) => f.key === consentField)) throw new ValidationError('حقل الموافقة غير موجود بين الحقول.');
    const interval = intIn(b?.intervalMinutes, current?.interval_minutes ?? 0, 0, 1440); if (interval !== 0 && interval < 5) throw new ValidationError('أقل فاصل للمزامنة التلقائية 5 دقائق (أو 0 للمزامنة اليدوية فقط).');
    return { t, name, credentialId, spreadsheetId, sheetTitle, headerRow: intIn(b?.headerRow, current?.header_row ?? 1, 1, 50), mapping, idFields, consentField, requireConsent: b?.requireConsent !== undefined ? !!b.requireConsent : (current?.require_consent ?? t.section === 'memberships'), purpose: str(b?.purpose, 600), consentText: str(b?.consentText, 1000), retentionDays: intIn(b?.retentionDays, current?.retention_days ?? 0, 0, 3650), interval };
  };
  const checkHeaders = async (credentialId: string, spreadsheetId: string, sheetTitle: string, headerRow: number, mapping: FieldDef[]) => {
    const sa = await loadServiceAccount(credentialId); const p = await probeSheet(sa, spreadsheetId, sheetTitle);
    const { sheetRows } = await import('./eforms/google.ts'); const rows = headerRow === 1 ? null : await sheetRows(sa, spreadsheetId, sheetTitle);
    const headers = (rows ? (rows[headerRow - 1] ?? []) : p.headers).map((h) => String(h).trim().toLowerCase()); const lacking = mapping.filter((f) => !headers.includes(f.header.trim().toLowerCase())).map((f) => f.header);
    if (lacking.length) throw new ValidationError(`أعمدة غير موجودة في الورقة: ${lacking.slice(0, 6).join('، ')}.`); return p;
  };
  const googleFail = (res: Response, e: unknown) => {
    if (e instanceof ValidationError) return fail(res, 400, e.message);
    if (e instanceof GoogleError) return fail(res, e.code === 'network' || e.code === 'quota' ? 503 : e.code === 'forbidden' ? 403 : e.code === 'not_found' ? 404 : 400, e.message);
    if (e instanceof KeyError) return fail(res, 400, e.message);
    throw e;
  };
  app.post('/api/eforms/forms/probe', ...manage, asyncHandler(async (req, res) => {
    try {
      const credentialId = str(req.body?.credentialId, 80); const id = parseSpreadsheetRef(String(req.body?.url ?? '')); if (!id) return fail(res, 400, 'رابط Google Sheets غير صالح (يجب أن يكون من docs.google.com/spreadsheets/d/…).');
      const sa = await loadServiceAccount(credentialId); const p = await probeSheet(sa, id, str(req.body?.sheet, 120) || undefined);
      await audit(req as R, 'اختبار اتصال استمارة', 'eforms_probe', id.slice(0, 8), `اختبار ملف «${p.title.slice(0, 60)}» عبر الحساب ${credentialId.slice(0, 8)}`); res.json({ ...p, spreadsheetId: id });
    } catch (e) { googleFail(res, e); }
  }));
  app.post('/api/eforms/forms', ...manage, asyncHandler(async (req, res) => {
    try {
      const f = await readFormBody(req.body); await checkHeaders(f.credentialId, f.spreadsheetId, f.sheetTitle, f.headerRow, f.mapping);   // the connection is TESTED before it is saved
      const id = newId(); const emp = (req as R).employee;
      await q(`INSERT INTO ef_forms (id, type_id, name, credential_id, spreadsheet_id, sheet_title, header_row, mapping, id_fields, purpose, consent_text, consent_field, require_consent, retention_days, interval_minutes, created_by_uid, created_by_name)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, $11, $12, $13, $14, $15, $16, $17)`, [id, f.t.id, f.name, f.credentialId, f.spreadsheetId, f.sheetTitle, f.headerRow, JSON.stringify(f.mapping), JSON.stringify(f.idFields), f.purpose, f.consentText, f.consentField, f.requireConsent, f.retentionDays, f.interval, emp.uid, emp.fullName]);
      await audit(req as R, 'ربط استمارة بـGoogle Sheets', 'eforms_form', id, `${f.name} · ${f.t.label} · ورقة «${f.sheetTitle}» · ${f.mapping.length} عمودًا · مزامنة كل ${f.interval || '—'} دقيقة`);
      res.json(formOut((await q(`${FORM_SQL} WHERE f.id = $1`, [id]))[0]));
    } catch (e) { googleFail(res, e); }
  }));
  app.put('/api/eforms/forms/:id', ...manage, asyncHandler(async (req, res) => {
    try {
      const id = str(req.params.id, 80); const [cur] = await q('SELECT * FROM ef_forms WHERE id = $1', [id]); if (!cur) return fail(res, 404, 'الاستمارة غير موجودة.');
      const f = await readFormBody(req.body, cur); const reconnect = req.body?.reconnect === true;
      if (req.body?.mapping || req.body?.url || req.body?.sheet || reconnect) await checkHeaders(f.credentialId, f.spreadsheetId, f.sheetTitle, f.headerRow, f.mapping);
      await q(`UPDATE ef_forms SET name = $2, credential_id = $3, spreadsheet_id = $4, sheet_title = $5, header_row = $6, mapping = $7::jsonb, id_fields = $8::jsonb, purpose = $9, consent_text = $10, consent_field = $11, require_consent = $12, retention_days = $13, interval_minutes = $14,
          enabled = $15, status = CASE WHEN $16 THEN 'new' ELSE status END, last_error = CASE WHEN $16 THEN '' ELSE last_error END, consecutive_failures = CASE WHEN $16 THEN 0 ELSE consecutive_failures END, next_run_at = NULL, updated_at = now(), version = version + 1 WHERE id = $1`,
        [id, f.name, f.credentialId, f.spreadsheetId, f.sheetTitle, f.headerRow, JSON.stringify(f.mapping), JSON.stringify(f.idFields), f.purpose, f.consentText, f.consentField, f.requireConsent, f.retentionDays, f.interval, reconnect ? true : req.body?.enabled !== false && cur.enabled, reconnect]);
      await audit(req as R, reconnect ? 'إعادة ربط استمارة' : 'تعديل ربط استمارة', 'eforms_form', id, `${f.name} · ${f.mapping.length} عمودًا · مزامنة كل ${f.interval || '—'} دقيقة · ${f.retentionDays ? `احتفاظ ${f.retentionDays} يوم` : 'بلا حد احتفاظ'}`);
      res.json(formOut((await q(`${FORM_SQL} WHERE f.id = $1`, [id]))[0]));
    } catch (e) { googleFail(res, e); }
  }));
  app.delete('/api/eforms/forms/:id', ...manage, asyncHandler(async (req, res) => {
    const id = str(req.params.id, 80); const r = await q(`UPDATE ef_forms SET status = 'disconnected', enabled = false, next_run_at = NULL, updated_at = now() WHERE id = $1 RETURNING name`, [id]); if (!r.length) return fail(res, 404, 'الاستمارة غير موجودة.');
    await audit(req as R, 'إلغاء اتصال استمارة', 'eforms_form', id, `${r[0].name} · البيانات المحفوظة باقية ولا تُحذف`); res.json({ ok: true });
  }));
  app.post('/api/eforms/forms/:id/sync', ...manage, asyncHandler(async (req, res) => {
    const id = str(req.params.id, 80); if (!(await q('SELECT 1 FROM ef_forms WHERE id = $1', [id])).length) return fail(res, 404, 'الاستمارة غير موجودة.');
    const accept = req.body?.acceptMassChange === true; const r = await syncForm(id, 'manual', (req as R).employee.uid, { acceptMassChange: accept });
    if (accept) await audit(req as R, 'قبول تغيير جماعي في هوية صفوف استمارة', 'eforms_form', id, 'مزامنة يدوية مع قبول التغيير الجماعي');
    if (r.busy) return fail(res, 409, 'مزامنة هذه الاستمارة جارية الآن.');
    await audit(req as R, 'مزامنة يدوية لاستمارة', 'eforms_form', id, `${r.status === 'failed' ? 'فشلت' : 'نجحت'} · قُرئ ${r.rowsRead} · جديد ${r.inserted} · محدَّث ${r.updated} · ${r.durationMs}ms`);
    res.status(r.status === 'failed' ? 502 : 200).json(r);
  }));
  app.get('/api/eforms/forms/:id/runs', ...manage, asyncHandler(async (req, res) => { res.json({ items: await q(`SELECT * FROM ef_sync_runs WHERE form_id = $1 ORDER BY started_at DESC LIMIT $2`, [str(req.params.id, 80), intIn(req.query.limit, 30, 1, 200)]) }); }));
  app.get('/api/eforms/runs', ...manage, asyncHandler(async (req, res) => {
    const page = intIn(req.query.page, 1, 1, 100000); const size = intIn(req.query.pageSize, 25, 1, 200);
    const total = (await q<{ n: number }>('SELECT count(*)::int n FROM ef_sync_runs'))[0].n;
    const items = await q(`SELECT r.*, f.name form_name, t.label type_label FROM ef_sync_runs r JOIN ef_forms f ON f.id = r.form_id JOIN ef_types t ON t.id = f.type_id ORDER BY r.started_at DESC LIMIT $1 OFFSET $2`, [size, (page - 1) * size]);
    res.json({ items, total, page, pageSize: size });
  }));
  app.post('/api/eforms/forms/:id/purge-expired', ...manage, asyncHandler(async (req, res) => {
    const id = str(req.params.id, 80); const [f] = await q<{ id: string; name: string; retention_days: number }>('SELECT id, name, retention_days FROM ef_forms WHERE id = $1', [id]); if (!f) return fail(res, 404, 'الاستمارة غير موجودة.');
    if (f.retention_days <= 0) return fail(res, 400, 'لا يوجد حد احتفاظ مضبوط لهذه الاستمارة.');
    const n = await tx(async (c) => {
      const del = (await c.query(`DELETE FROM ef_submissions WHERE form_id = $1 AND imported_at < now() - make_interval(days => $2) AND linked_request_id IS NULL RETURNING source_key`, [id, f.retention_days])).rows as { source_key: string }[];
      if (del.length) await c.query(`INSERT INTO ef_purged (form_id, source_key) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING`, [id, del.map((d) => d.source_key)]);   // so the next sync does not bring them back
      return del.length;
    });
    await audit(req as R, 'حذف سجلات منتهية الاحتفاظ', 'eforms_form', id, `${f.name} · حُذف ${n} سجلًا أقدم من ${f.retention_days} يومًا (السجلات المحوَّلة إلى طلبات لا تُحذف)`); res.json({ deleted: n });
  }));

  // ------------------------------------------------------------------------------------------ inbox
  const SORTS: Record<string, string> = { imported: 's.imported_at', updated: 's.updated_at', status: 's.status', ts: 's.source_ts' };
  const buildWhere = (typeId: string, qy: Request['query'], params: unknown[]) => {
    const w = ['s.type_id = $1']; params.push(typeId); const P = (v: unknown) => { params.push(v); return `$${params.length}`; };
    const form = str(qy.form, 80); if (form && form !== 'all') w.push(`s.form_id = ${P(form)}`);
    const st = str(qy.status, 20); if (st === 'missing') w.push('s.missing_from_source'); else if (st === 'changed') w.push('s.changed_after_review'); else if ((STATUSES as readonly string[]).includes(st)) w.push(`s.status = ${P(st)}`);
    const consent = str(qy.consent, 10); if (consent === 'ok') w.push('s.consent_ok IS TRUE'); else if (consent === 'no') w.push('s.consent_ok IS FALSE'); else if (consent === 'unknown') w.push('s.consent_ok IS NULL');
    if (str(qy.converted, 5) === '1') w.push('s.linked_request_id IS NOT NULL'); if (str(qy.converted, 5) === '0') w.push('s.linked_request_id IS NULL');
    const text = str(qy.q, 100); if (text) { w.push(`s.search_text LIKE ${P(`%${arNorm(text).replace(/[%_\\]/g, '\\$&')}%`)}`); }
    const from = str(qy.from, 10); if (/^\d{4}-\d{2}-\d{2}$/.test(from)) w.push(`s.imported_at >= ${P(from)}::date`); const to = str(qy.to, 10); if (/^\d{4}-\d{2}-\d{2}$/.test(to)) w.push(`s.imported_at < ${P(to)}::date + 1`);
    return w.join(' AND ');
  };

  app.get('/api/eforms/submissions', requireAuth, asyncHandler(async (req, res) => {
    const r = req as R; const t = await viewableType(r, res, str(req.query.type, 80)); if (!t) return;
    const { fields } = await mappingsOf(t.id); const listFields = fields.filter((f) => f.list && !f.sensitive).slice(0, 6);
    const params: unknown[] = []; const where = buildWhere(t.id, req.query, params); const whereParams = [...params];
    const sortKey = str(req.query.sort, 60) || 'imported'; const dir = str(req.query.dir, 4) === 'asc' ? 'ASC' : 'DESC'; let col = SORTS[sortKey];
    if (!col && sortKey.startsWith('f:') && /^[a-z][a-z0-9_]{0,39}$/.test(sortKey.slice(2)) && fields.some((f) => f.key === sortKey.slice(2))) { params.push(sortKey.slice(2)); col = `lower(s.data->>$${params.length})`; }
    col = col ?? SORTS.imported;
    const page = intIn(req.query.page, 1, 1, 1_000_000); const size = intIn(req.query.pageSize, 50, 1, 200);
    const total = (await q<{ n: number }>(`SELECT count(*)::int n FROM ef_submissions s WHERE ${where}`, whereParams))[0].n;
    const rows = await q(`SELECT s.id, s.form_id, f.name form_name, s.status, s.imported_at, s.updated_at, s.source_ts, s.source_row, s.missing_from_source, s.changed_after_review, s.consent_ok, s.linked_request_id, rq.request_number, s.data
        FROM ef_submissions s JOIN ef_forms f ON f.id = s.form_id LEFT JOIN requests rq ON rq.id = s.linked_request_id WHERE ${where} ORDER BY ${col} ${dir}, s.id LIMIT ${size} OFFSET ${(page - 1) * size}`, params);
    const key = `${r.employee.uid}:${t.id}`; const now = Date.now();
    if (now - (lastListAudit.get(key) ?? 0) > 60_000) { lastListAudit.set(key, now); await audit(r, 'اطلاع على قائمة استمارات', 'eforms_inbox', t.id, `قسم «${t.label}» · ${total} سجلًا ضمن المرشّحات${str(req.query.q) ? ' · بحث' : ''}`); }
    res.json({ items: rows.map((s: any) => ({ id: s.id, formId: s.form_id, formName: s.form_name, status: s.status, statusLabel: STATUS_LABEL[s.status as Status] ?? s.status, importedAt: s.imported_at, updatedAt: s.updated_at, sourceTs: s.source_ts, sourceRow: s.source_row, missing: s.missing_from_source, changedAfterReview: s.changed_after_review, consentOk: s.consent_ok, linkedRequestId: s.linked_request_id, linkedRequestNumber: s.request_number ?? null, fields: Object.fromEntries(listFields.map((f) => [f.key, s.data?.[f.key] ?? ''])) })), total, page, pageSize: size, columns: listFields.map((f) => ({ key: f.key, label: f.label, title: !!f.title })) });
  }));

  const loadSubmission = async (id: string) => (await q<any>(`SELECT s.*, f.name form_name, f.mapping, f.require_consent, f.purpose, f.consent_text, f.retention_days, t.section, t.label type_label FROM ef_submissions s JOIN ef_forms f ON f.id = s.form_id JOIN ef_types t ON t.id = s.type_id WHERE s.id = $1`, [id]))[0];
  const asType = (s: any): TypeRow => ({ id: s.type_id, key: '', label: s.type_label, section: s.section, description: '', builtin: false, active: true, sort: 0 });
  app.get('/api/eforms/submissions/:id', requireAuth, asyncHandler(async (req, res) => {
    const r = req as R; const s = await loadSubmission(str(req.params.id, 80)); if (!s || !can(r.employee, asType(s), 'view')) return fail(res, 404, 'السجل غير موجود.');
    const events = await q('SELECT at, actor_name, action, from_status, to_status, note FROM ef_events WHERE submission_id = $1 ORDER BY at DESC LIMIT 100', [s.id]);
    const nidField = (s.mapping as FieldDef[]).find((f) => f.semantic === 'nid'); let suggested = null;
    if (nidField && s.data?.[nidField.key] && hasPermission(r.employee, 'citizens.view')) { const nid = String(s.data[nidField.key]).replace(/\D/g, ''); suggested = (await q('SELECT id, full_name, registration_number FROM citizens WHERE national_id = $1 LIMIT 1', [nid]))[0] ?? null; }
    await audit(r, 'اطلاع على سجل استمارة', 'eforms_submission', s.id, `قسم «${s.type_label}» · استمارة «${s.form_name}» · الحالة ${STATUS_LABEL[s.status as Status] ?? s.status}`);
    const rq = s.linked_request_id ? (await q('SELECT id, request_number FROM requests WHERE id = $1', [s.linked_request_id]))[0] : null;
    res.json({ id: s.id, formId: s.form_id, formName: s.form_name, typeLabel: s.type_label, section: s.section, status: s.status, statusLabel: STATUS_LABEL[s.status as Status], reviewNote: s.review_note, reviewedByName: s.reviewed_by_name, reviewedAt: s.reviewed_at, version: s.version, importedAt: s.imported_at, updatedAt: s.updated_at, sourceRow: s.source_row, missing: s.missing_from_source, missingSince: s.missing_since, changedAfterReview: s.changed_after_review, consentOk: s.consent_ok, requireConsent: s.require_consent, purpose: s.purpose, consentText: s.consent_text, retentionDays: s.retention_days,
      fields: (s.mapping as FieldDef[]).map((f) => ({ key: f.key, label: f.label, type: f.type, sensitive: !!f.sensitive, value: s.data?.[f.key] ?? '' })), events, linkedRequest: rq ? { id: rq.id, requestNumber: rq.request_number } : null, suggestedCitizen: suggested ? { id: (suggested as any).id, fullName: (suggested as any).full_name, registrationNumber: (suggested as any).registration_number } : null,
      permissions: { review: can(r.employee, asType(s), 'review'), convert: can(r.employee, asType(s), 'convert') && hasPermission(r.employee, 'requests.create') } });
  }));
  app.patch('/api/eforms/submissions/:id', requireAuth, asyncHandler(async (req, res) => {
    const r = req as R; const id = str(req.params.id, 80); const s0 = await loadSubmission(id); if (!s0 || !can(r.employee, asType(s0), 'view')) return fail(res, 404, 'السجل غير موجود.');
    if (!can(r.employee, asType(s0), 'review')) return fail(res, 403, 'لا تملك صلاحية مراجعة هذا القسم.');
    const status = str(req.body?.status, 20) as Status; if (!(STATUSES as readonly string[]).includes(status)) return fail(res, 400, 'حالة غير صالحة.'); const note = str(req.body?.note, 1000);
    const out = await tx(async (c) => {
      const s = (await c.query('SELECT s.status, s.version, s.consent_ok, s.review_note, f.require_consent FROM ef_submissions s JOIN ef_forms f ON f.id = s.form_id WHERE s.id = $1 FOR UPDATE OF s', [id])).rows[0];
      if (req.body?.expectedVersion !== undefined && Number(req.body.expectedVersion) !== s.version) return { error: 409, message: 'عدّل موظف آخر هذا السجل؛ حدّث الصفحة.' } as const;
      if (status === 'approved' && s.require_consent && s.consent_ok !== true) return { error: 409, message: 'لا يمكن اعتماد سجل بلا موافقة صريحة من صاحب البيانات على الاستمارة.' } as const;
      await c.query(`UPDATE ef_submissions SET status = $2, review_note = $3, reviewed_by_uid = $4, reviewed_by_name = $5, reviewed_at = now(), changed_after_review = false, updated_at = now(), version = version + 1 WHERE id = $1`, [id, status, note || s.review_note, r.employee.uid, r.employee.fullName]);
      await c.query(`INSERT INTO ef_events (id, submission_id, actor_uid, actor_name, action, from_status, to_status, note) VALUES ($1, $2, $3, $4, 'review', $5, $6, $7)`, [newId(), id, r.employee.uid, r.employee.fullName, s.status, status, note]);
      return { from: s.status as string };
    });
    if ('error' in out && out.error) return fail(res, out.error, out.message ?? '');
    await audit(r, status === 'approved' ? 'اعتماد سجل استمارة' : 'تحديث حالة سجل استمارة', 'eforms_submission', id, `قسم «${s0.type_label}» · ${STATUS_LABEL[out.from as Status]} ← ${STATUS_LABEL[status]}${note ? ' · مع ملاحظة' : ''}`, { status: out.from }, { status });
    res.json({ ok: true, status, version: s0.version + 1 });
  }));

  app.post('/api/eforms/submissions/:id/convert', requireAuth, asyncHandler(async (req, res) => {
    const r = req as R; const id = str(req.params.id, 80); const s0 = await loadSubmission(id); if (!s0 || !can(r.employee, asType(s0), 'view')) return fail(res, 404, 'السجل غير موجود.');
    if (s0.section !== 'complaints') return fail(res, 400, 'التحويل إلى طلب متاح للشكاوى فقط.');
    if (!can(r.employee, asType(s0), 'convert') || !hasPermission(r.employee, 'requests.create')) return fail(res, 403, 'يلزم تحويل الشكاوى وإنشاء الطلبات.');
    const citizenId = str(req.body?.citizenId, 80); const priority = ['عادي', 'عاجل', 'عاجل جداً'].includes(str(req.body?.priority, 20)) ? str(req.body.priority, 20) : 'عادي';
    const result = await tx(async (c) => {
      const s = (await c.query('SELECT status, linked_request_id, data FROM ef_submissions WHERE id = $1 FOR UPDATE', [id])).rows[0];
      if (s.linked_request_id) { const rq = (await c.query('SELECT id, request_number FROM requests WHERE id = $1', [s.linked_request_id])).rows[0]; return { already: true as const, requestId: rq?.id, requestNumber: rq?.request_number }; }   // converting twice answers with the first conversion
      if (s.status !== 'approved') return { error: 409, message: 'يجب اعتماد الشكوى قبل تحويلها إلى طلب رسمي.' } as const;
      if (!citizenId) return { error: 400, message: 'اختر المواطن صاحب الشكوى من السجل (لا يُنشأ ملف مواطن تلقائيًا).' } as const;
      const cz = (await c.query('SELECT id, full_name, national_id, phone FROM citizens WHERE id = $1', [citizenId])).rows[0]; if (!cz) return { error: 404, message: 'المواطن غير موجود في السجل.' } as const;
      await c.query(`SELECT pg_advisory_xact_lock(hashtext('portal-request-number'))`);
      const year = new Date().getFullYear(); const n = (await c.query(`SELECT COALESCE(MAX(CAST(substring(request_number from '[0-9]+$') AS int)), 0)::int n FROM requests WHERE request_number LIKE $1`, [`REQ-${year}-%`])).rows[0].n;
      const requestNumber = `REQ-${year}-${String(n + 1).padStart(5, '0')}`; const reqId = newId(); const mapping = s0.mapping as FieldDef[];
      const titleField = mapping.find((f) => f.title) ?? mapping.find((f) => f.list); const title = str(req.body?.title, 150) || `${str(String(s.data?.[titleField?.key ?? ''] ?? ''), 100) || 'شكوى'} (استمارة إلكترونية)`;
      const body = mapping.filter((f) => !f.noExport).map((f) => `${f.label}: ${s.data?.[f.key] ?? ''}`).join('\n');
      await c.query(`INSERT INTO requests (id, request_number, direction, wared_number, request_type, title, description, citizen_id, citizen_name, citizen_national_id, citizen_phone, status, priority, created_by_uid, created_by_name, submission_date, ready_for_print)
        VALUES ($1, $2, 'وارد', $3, 'شكوى', $4, $5, $6, $7, $8, $9, 'جديد', $10, $11, $12, $13, false)`,
      [reqId, requestNumber, `WAR-${year}-${requestNumber.slice(-5)}`, title, `مصدر الطلب: استمارة إلكترونية «${s0.form_name}» (سجل ${id.slice(0, 8)})\n\n${body}`, cz.id, cz.full_name, cz.national_id, cz.phone, priority, r.employee.uid, r.employee.fullName, new Date().toISOString().slice(0, 10)]);
      await c.query(`INSERT INTO request_history (id, request_id, request_number, from_status, to_status, action_note, actor_uid, actor_name) VALUES ($1, $2, $3, 'مسودة', 'جديد', $4, $5, $6)`, [newId(), reqId, requestNumber, `أُنشئ من استمارة إلكترونية معتمدة (${id.slice(0, 8)})`, r.employee.uid, r.employee.fullName]);
      await c.query(`UPDATE ef_submissions SET linked_request_id = $2, converted_at = now(), converted_by_uid = $3, updated_at = now(), version = version + 1 WHERE id = $1 AND linked_request_id IS NULL`, [id, reqId, r.employee.uid]);
      await c.query(`INSERT INTO ef_events (id, submission_id, actor_uid, actor_name, action, note) VALUES ($1, $2, $3, $4, 'convert', $5)`, [newId(), id, r.employee.uid, r.employee.fullName, requestNumber]);
      return { already: false as const, requestId: reqId, requestNumber };
    });
    if ('error' in result && result.error) return fail(res, result.error, result.message ?? '');
    if (!result.already) { kickRequestArchive(); kickArchiveStructure(); }
    if (!result.already) await audit(r, 'تحويل شكوى إلى طلب رسمي', 'eforms_submission', id, `أُنشئ الطلب ${result.requestNumber} من شكوى معتمدة`, undefined, { requestNumber: result.requestNumber });
    res.json({ alreadyConverted: result.already, requestId: result.requestId, requestNumber: result.requestNumber });
  }));

  app.get('/api/eforms/export', requireAuth, asyncHandler(async (req, res) => {
    const r = req as R; const t = await viewableType(r, res, str(req.query.type, 80)); if (!t) return; if (!can(r.employee, t, 'export')) return fail(res, 403, 'لا تملك صلاحية تصدير هذا القسم.');
    const { fields } = await mappingsOf(t.id); const cols = fields.filter((f) => !f.noExport); const params: unknown[] = []; const where = buildWhere(t.id, req.query, params);
    const rows = await q(`SELECT s.data, s.status, s.imported_at, s.consent_ok, f.name form_name FROM ef_submissions s JOIN ef_forms f ON f.id = s.form_id WHERE ${where} ORDER BY s.imported_at DESC LIMIT 50001`, params);
    if (rows.length > 50000) return fail(res, 413, 'عدد السجلات أكبر من حد التصدير (50,000)؛ ضيّق المرشّحات.');
    const head = [...cols.map((f) => f.label), 'الحالة', 'الاستمارة', 'تاريخ الاستيراد', 'الموافقة'];
    const body = rows.map((s: any) => [...cols.map((f) => s.data?.[f.key] ?? ''), STATUS_LABEL[s.status as Status] ?? s.status, s.form_name, new Date(s.imported_at).toISOString().slice(0, 16).replace('T', ' '), s.consent_ok === true ? 'نعم' : s.consent_ok === false ? 'لا' : '—'].map(csvCell).join(','));
    await audit(r, 'تصدير استمارات', 'eforms_export', t.id, `قسم «${t.label}» · ${rows.length} سجلًا · ${cols.length} عمودًا`);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8'); res.setHeader('Content-Disposition', `attachment; filename="eforms-${t.key}-${new Date().toISOString().slice(0, 10)}.csv"`); res.setHeader('Cache-Control', 'no-store');
    res.send(`﻿${head.map(csvCell).join(',')}\n${body.join('\n')}\n`);
  }));

  startEformsScheduler();
}

