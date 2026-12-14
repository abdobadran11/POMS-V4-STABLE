// Organised archive — every reply that reaches an electronic form (Google Forms → sheet → POMS sync) is archived ONCE as a PDF, with its attachment links:
//   الاستمارات الإلكترونية / <form name> / <YYYY-MM> / <title — row>.pdf
// Keyed by the submission id (one document per reply, however many times the sync runs); an edited row (new row hash) becomes a new version of the same document. Each form's folder follows the
// permission of its own section (a reviewer of graduates never sees complaints): see hiddenRootPaths in dms/store.ts.
import { ARCHIVE_ROOTS, q } from '../dms/store.ts';
import type { FieldDef } from '../eforms/model.ts';
import { archiveEnabled, audit, ensureRoot, guarded, injectedFault, mappedFolder, storeAutoDoc, sub } from './core.ts';
import { cairoText, renderPdf, type PdfBlock } from './pdfKit.ts';

interface SubRow { id: string; form_id: string; row_hash: string; source_row: number; source_ts: string; data: Record<string, unknown>; imported_at: Date; form_name: string; mapping: FieldDef[]; type_label: string; version: number }
const DRIVE = /^https?:\/\/(drive|docs)\.google\.com\//i;
const text = (v: unknown) => (v == null ? '' : typeof v === 'string' ? v : typeof v === 'boolean' ? (v ? 'نعم' : 'لا') : String(v));

export async function archiveSubmission(id: string): Promise<'archived' | 'unchanged' | 'failed' | 'missing' | 'disabled'> {
  if (!archiveEnabled()) return 'disabled';
  const s = (await q<SubRow>(`SELECT s.id, s.form_id, s.row_hash, s.source_row, s.source_ts, s.data, s.imported_at, s.version, f.name AS form_name, f.mapping, t.label AS type_label
    FROM ef_submissions s JOIN ef_forms f ON f.id = s.form_id JOIN ef_types t ON t.id = f.type_id WHERE s.id = $1`, [id]))[0];
  if (!s) return 'missing';
  const r = await guarded('eform', s.id, async () => {
    injectedFault('eform');
    const month = cairoText(s.imported_at).slice(0, 7);
    const formFolder = await mappedFolder('eform-folder', s.form_id, await ensureRoot(ARCHIVE_ROOTS.eforms), s.form_name);
    const folder = await sub(formFolder, month);
    const fields = (s.mapping ?? []) as FieldDef[]; const data = s.data ?? {};
    const titleKey = fields.find((f) => f.title)?.key; const title = text(titleKey ? data[titleKey] : '') || `رد رقم ${s.source_row}`;
    const attachments: string[] = []; const blocks: PdfBlock[] = [{ t: 'kv', label: 'الاستمارة', value: `${s.form_name} (${s.type_label})` }, { t: 'kv', label: 'رقم الصف في الجدول', value: String(s.source_row) },
      { t: 'kv', label: 'وقت الرد المسجل في الجدول', value: s.source_ts }, { t: 'kv', label: 'وقت الاستيراد (القاهرة)', value: cairoText(s.imported_at) }, { t: 'title', text: 'البيانات' }];
    const known = new Set(fields.map((f) => f.key));
    for (const f of fields) { const v = text(data[f.key]); if (DRIVE.test(v.trim())) attachments.push(...v.split(/[\s,،]+/).filter((x) => DRIVE.test(x))); else blocks.push({ t: 'kv', label: f.label || f.key, value: v }); }
    for (const [k, v] of Object.entries(data)) if (!known.has(k)) blocks.push({ t: 'kv', label: k, value: text(v) });
    blocks.push({ t: 'title', text: `المرفقات (${attachments.length})` }, ...(attachments.length ? attachments.map((u) => ({ t: 'text' as const, text: u, size: 20 })) : [{ t: 'text' as const, text: 'لا توجد مرفقات في هذا الرد.' }]),
      { t: 'text', text: 'روابط المرفقات تفتح من حساب Google صاحب الاستمارة؛ النظام لا يحمّلها لأنه يعمل دون إنترنت.', size: 20, color: '#555555' });
    const pdf = await renderPdf({ heading: 'رد استمارة إلكترونية', subtitle: `${s.form_name} — ${month}`, footer: `${s.form_name} · ${s.source_row}`, blocks });
    const doc = await storeAutoDoc({ kind: 'eform', ref: s.id, folder, name: `${title.slice(0, 80)} — ${s.source_row}.pdf`, title: `${s.form_name}: ${title}`, pdf, fingerprint: s.row_hash, docType: 'رد استمارة', category: 'استمارات إلكترونية', note: `صف ${s.source_row} — إصدار ${s.version}` });
    if (doc.created) await audit('أرشفة رد استمارة', 'eform', s.id, `${s.form_name} ← ${doc.archiveNo}`);
    return doc.changed;
  });
  return r.ok ? (r.value ? 'archived' : 'unchanged') : 'failed';
}

export async function pendingSubmissionIds(limit: number, all = false): Promise<string[]> {
  return (await q<{ id: string }>(`SELECT s.id FROM ef_submissions s LEFT JOIN archive_items i ON i.kind = 'eform' AND i.ref = s.id
    WHERE i.ref IS NULL OR (i.next_attempt_at <= now() AND (i.status <> 'archived' OR i.fingerprint <> s.row_hash)) OR ($2::boolean AND i.status <> 'archived') ORDER BY s.imported_at, s.id LIMIT $1`, [limit, all])).map((r) => r.id);
}
