// Automatic archiving of documents produced by POMS itself (approved letters, outgoing documents, reports). The archived copy is final and
// locked against unauthorised edits, linked (not duplicated) to the request / citizen / ministry it belongs to.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Document, Packer, Paragraph, TextRun, AlignmentType } from 'docx';
import { createDocument, createFolder, hashFile, mimeOf, putBlob, q, tmpDir } from './store.ts';
import { kickQueue } from './jobs.ts';

export interface AutoArchiveInput {
  fileName: string; buffer: Buffer; emp: { uid: string; fullName: string }; section: string; links: { type: string; id: string; label?: string }[];
  ministryId?: string | null; confidentiality?: number; docType?: string; category?: string; title?: string; dedupe?: { type: string; id: string };
}
const SECTION_FOLDERS: Record<string, string> = { letters: 'الخطابات الصادرة', reports: 'التقارير', requests: 'الطلبات', recommendations: 'التزكيات', generic: 'مستندات النظام' };

/** Saves a system-generated file into "المستندات الآلية/<section>/<year>/<month>" and returns its document id. Never throws: archiving must not break the action that triggered it. */
export async function archiveGenerated(i: AutoArchiveInput): Promise<{ id: string; archiveNo: string } | null> {
  try {
    if (i.dedupe) { const ex = await q<{ document_id: string }>(`SELECT l.document_id FROM dms_links l JOIN dms_documents d ON d.id = l.document_id WHERE l.target_type = $1 AND l.target_id = $2 AND d.source = 'system' AND d.deleted_at IS NULL LIMIT 1`, [i.dedupe.type, i.dedupe.id]); if (ex[0]) return null; }
    const now = new Date(); let parent = (await createFolder(null, 'المستندات الآلية', 'system')).id;
    await q('UPDATE dms_folders SET is_system = true WHERE id = $1', [parent]);
    for (const part of [SECTION_FOLDERS[i.section] ?? SECTION_FOLDERS.generic, String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0')]) parent = (await createFolder(parent, part, 'system')).id;
    const tmp = path.join(tmpDir(), `auto-${crypto.randomUUID()}`); fs.writeFileSync(tmp, i.buffer);
    const { sha, size } = await hashFile(tmp); await putBlob(tmp, sha, size, mimeOf(path.extname(i.fileName).slice(1).toLowerCase()));
    const d = await createDocument({ folderId: parent, name: i.fileName, sha256: sha, size, emp: i.emp, source: 'system', status: 'final', locked: true, confidentiality: i.confidentiality ?? 0, ministryId: i.ministryId ?? null, docType: i.docType ?? '', category: i.category ?? '', title: i.title ?? '' });
    for (const l of i.links) if (l.id) await q(`INSERT INTO dms_links (id, document_id, target_type, target_id, label, created_by_uid) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`, [crypto.randomUUID(), d.id, l.type, l.id, l.label ?? '', i.emp.uid]);
    kickQueue(); return d;
  } catch (e) { console.warn('[Smart Archive] auto-archive skipped:', (e as Error)?.message ?? e); return null; }
}

/** A readable, searchable Word copy of a letter: title block + the letter text (HTML tags removed). */
export async function letterToDocx(p: { title: string; ref: string; body: string; officeTitle?: string; deputyName?: string; signatureTitle?: string; footer?: string }): Promise<Buffer> {
  const text = p.body.replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|h\d|li|tr)>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n').trim();
  const para = (t: string, o: { bold?: boolean; center?: boolean; size?: number } = {}) => new Paragraph({ bidirectional: true, alignment: o.center ? AlignmentType.CENTER : AlignmentType.START, children: [new TextRun({ text: t, bold: o.bold, size: o.size ?? 26, rightToLeft: true, font: 'Arial' })] });
  const doc = new Document({ sections: [{ properties: { page: { size: { width: 11906, height: 16838 } } }, children: [
    ...(p.officeTitle ? [para(p.officeTitle, { bold: true, center: true, size: 30 })] : []), para(`رقم الصادر: ${p.ref}`), para(p.title, { bold: true, center: true, size: 30 }),
    ...text.split('\n').map((l) => para(l)), ...(p.deputyName ? [para(''), para(p.deputyName, { bold: true }), para(p.signatureTitle ?? '')] : []), ...(p.footer ? [para(''), para(p.footer, { size: 20 })] : []) ] }] });
  return Buffer.from(await Packer.toBuffer(doc));
}
