// Organised archive — one folder per citizen and per ministry / body, each with an auto-updated card (PDF, a new version whenever the data changes; old versions stay).
//   المواطنون / <name — national id> /  بطاقة البيانات · الطلبات (وارد وصادر) · الأوراق التي قدّمها
//   الوزارات والجهات / <name> /          بطاقة الجهة · الصادر إليها · الوارد منها والردود        (+ الصادر / <name> as a place for outgoing requests)
import { ARCHIVE_ROOTS, q, type FolderRow } from '../dms/store.ts';
import {
  archiveEnabled, ensureRoot, guarded, hideTree, injectedFault, showTree, mappedFolder, markArchived, storeAutoDoc, sub, audit, getItem,
} from './core.ts';
import { cairoText, renderPdf } from './pdfKit.ts';

export const SUB = { requests: 'الطلبات (وارد وصادر)', papers: 'الأوراق التي قدّمها', cardCitizen: 'بطاقة البيانات.pdf', cardMinistry: 'بطاقة الجهة.pdf', sentTo: 'الصادر إليها', receivedFrom: 'الوارد منها والردود' } as const;
export const NO_MINISTRY = 'بدون جهة';

interface CitizenRow {
  fp: string; id: string; full_name: string; national_id: string; registration_number: string; age: number; phone: string; whatsapp: string; governorate: string; center: string; village: string;
  detailed_address: string; review_status: string; registration_source: string; registered_by_name: string; review_notes: string; version: number; created_at: Date;
}
interface MinistryRow { fp: string; id: string; name: string; code: string; sector: string; contact_person: string; phone: string; email: string; address: string; departments: string[]; is_active: boolean; notes: string; version: number; created_at: Date }

export interface CitizenFolders { folder: FolderRow; requests: FolderRow; papers: FolderRow }
export interface MinistryFolders { folder: FolderRow; sentTo: FolderRow; receivedFrom: FolderRow; outRoot: FolderRow }

const citizenFolderName = (c: Pick<CitizenRow, 'full_name' | 'national_id'>) => `${c.full_name} — ${c.national_id}`;
/** The fingerprint of a record is computed by PostgreSQL, so the same expression selects the records whose card is out of date (sweep) and decides whether a new card version is needed. */
const CITIZEN_FP = (a: string) => `md5(concat_ws('|', ${a}.full_name, ${a}.national_id, ${a}.registration_number, ${a}.age::text, ${a}.phone, ${a}.whatsapp, ${a}.governorate, ${a}.center, ${a}.village, ${a}.detailed_address, ${a}.review_status, ${a}.registration_source, ${a}.review_notes, ${a}.version::text))`;
const MINISTRY_FP = (a: string) => `md5(concat_ws('|', ${a}.name, ${a}.code, ${a}.sector, ${a}.contact_person, ${a}.phone, ${a}.email, ${a}.address, ${a}.departments::text, ${a}.is_active::text, ${a}.notes, ${a}.version::text))`;

/** Folder tree + card of one citizen. Idempotent; a changed record gets a new card version, an unchanged one costs a single comparison. */
export async function syncCitizen(citizenId: string): Promise<CitizenFolders | null> {
  if (!archiveEnabled()) return null;
  const c = (await q<CitizenRow>(`SELECT ${CITIZEN_FP('citizens')} AS fp, id, full_name, national_id, registration_number, age, phone, whatsapp, governorate, center, village, detailed_address, review_status, registration_source, registered_by_name, review_notes, version, created_at FROM citizens WHERE id = $1`, [citizenId]))[0];
  if (!c) return null;
  const r = await guarded('citizen', c.id, async () => {
    const root = await ensureRoot(ARCHIVE_ROOTS.citizens);
    const folder = await mappedFolder('citizen', c.id, root, citizenFolderName(c));
    const requests = await sub(folder, SUB.requests); const papers = await sub(folder, SUB.papers);
    const fp = c.fp; const item = (await getItem('citizen', c.id))!; const card = await getItem('citizen-card', c.id);
    if (item.fingerprint !== fp || !card?.document_id || item.status !== 'archived') {
      injectedFault('citizen-card');
      const pdf = await renderPdf({
        heading: 'بطاقة بيانات مواطن', subtitle: 'وثيقة آلية يحدّثها النظام عند تعديل البيانات — النسخ القديمة محفوظة', footer: `${c.registration_number} · ${c.national_id}`,
        blocks: [
          { t: 'kv', label: 'الاسم', value: c.full_name }, { t: 'kv', label: 'الرقم القومي', value: c.national_id }, { t: 'kv', label: 'رقم التسجيل', value: c.registration_number },
          { t: 'kv', label: 'السن', value: String(c.age) }, { t: 'kv', label: 'الهاتف', value: c.phone }, { t: 'kv', label: 'واتساب', value: c.whatsapp },
          { t: 'kv', label: 'المحافظة', value: c.governorate }, { t: 'kv', label: 'المركز', value: c.center }, { t: 'kv', label: 'القرية', value: c.village }, { t: 'kv', label: 'العنوان التفصيلي', value: c.detailed_address },
          { t: 'kv', label: 'حالة المراجعة', value: c.review_status }, { t: 'kv', label: 'مصدر التسجيل', value: c.registration_source }, { t: 'kv', label: 'سُجّل بواسطة', value: c.registered_by_name },
          { t: 'kv', label: 'تاريخ التسجيل', value: cairoText(c.created_at) }, { t: 'kv', label: 'ملاحظات المراجعة', value: c.review_notes },
          { t: 'gap' }, { t: 'text', text: `إصدار بيانات المواطن في النظام: ${c.version}`, size: 22, color: '#555555' },
        ],
      });
      const doc = await storeAutoDoc({ kind: 'citizen-card', ref: c.id, folder, name: SUB.cardCitizen, title: `بطاقة بيانات ${c.full_name}`, pdf, fingerprint: fp, docType: 'بطاقة بيانات', category: 'مواطن', note: `إصدار البيانات ${c.version}` });
      await markArchived('citizen', c.id, { folderId: folder.id, fingerprint: fp, version: doc.version });
      if (doc.created) await audit('إنشاء مجلد مواطن في الأرشيف', 'citizen', c.id, `${citizenFolderName(c)} ← ${doc.archiveNo}`);
      else if (doc.changed) await audit('تحديث بطاقة مواطن في الأرشيف', 'citizen', c.id, `${c.registration_number} إصدار ${doc.version}`);
    } else await markArchived('citizen', c.id, { folderId: folder.id });
    return { folder, requests, papers } satisfies CitizenFolders;
  });
  return r.ok ? r.value : null;
}

/** Folders of one ministry / body (+ its place under «الصادر»). */
export async function syncMinistry(ministryId: string): Promise<MinistryFolders | null> {
  if (!archiveEnabled()) return null;
  const m = (await q<MinistryRow>(`SELECT ${MINISTRY_FP('ministries')} AS fp, id, name, code, sector, contact_person, phone, email, address, departments, is_active, notes, version, created_at FROM ministries WHERE id = $1`, [ministryId]))[0];
  if (!m) return null;
  const r = await guarded('ministry', m.id, async () => {
    const root = await ensureRoot(ARCHIVE_ROOTS.ministries);
    const folder = await mappedFolder('ministry', m.id, root, m.name);
    const sentTo = await sub(folder, SUB.sentTo); const receivedFrom = await sub(folder, SUB.receivedFrom);
    const outRoot = await mappedFolder('ministry-out', m.id, await ensureRoot(ARCHIVE_ROOTS.outgoing), m.name);
    const fp = m.fp; const item = (await getItem('ministry', m.id))!; const card = await getItem('ministry-card', m.id);
    if (item.fingerprint !== fp || !card?.document_id || item.status !== 'archived') {
      injectedFault('ministry-card');
      const pdf = await renderPdf({
        heading: 'بطاقة جهة', subtitle: 'وثيقة آلية يحدّثها النظام عند تعديل بيانات الجهة — النسخ القديمة محفوظة', footer: `${m.code}`,
        blocks: [
          { t: 'kv', label: 'الجهة', value: m.name }, { t: 'kv', label: 'الرمز', value: m.code }, { t: 'kv', label: 'القطاع', value: m.sector }, { t: 'kv', label: 'مسؤول الاتصال', value: m.contact_person },
          { t: 'kv', label: 'الهاتف', value: m.phone }, { t: 'kv', label: 'البريد الإلكتروني', value: m.email }, { t: 'kv', label: 'العنوان', value: m.address },
          { t: 'kv', label: 'الإدارات', value: (m.departments ?? []).join('، ') }, { t: 'kv', label: 'الحالة', value: m.is_active ? 'نشطة' : 'غير نشطة' }, { t: 'kv', label: 'ملاحظات', value: m.notes },
          { t: 'kv', label: 'تاريخ الإضافة', value: cairoText(m.created_at) },
        ],
      });
      const doc = await storeAutoDoc({ kind: 'ministry-card', ref: m.id, folder, name: SUB.cardMinistry, title: `بطاقة جهة ${m.name}`, pdf, fingerprint: fp, docType: 'بطاقة جهة', category: 'جهة', ministryId: m.id, note: `إصدار البيانات ${m.version}` });
      await markArchived('ministry', m.id, { folderId: folder.id, fingerprint: fp, version: doc.version });
      if (doc.created) await audit('إنشاء مجلد جهة في الأرشيف', 'ministry', m.id, `${m.name} ← ${doc.archiveNo}`);
      else if (doc.changed) await audit('تحديث بطاقة جهة في الأرشيف', 'ministry', m.id, `${m.name} إصدار ${doc.version}`);
    } else await markArchived('ministry', m.id, { folderId: folder.id });
    return { folder, sentTo, receivedFrom, outRoot } satisfies MinistryFolders;
  });
  return r.ok ? r.value : null;
}

/** «الصادر / بدون جهة»: the place of outgoing requests that name no ministry. */
export async function noMinistryOutRoot(): Promise<FolderRow> { return sub(await ensureRoot(ARCHIVE_ROOTS.outgoing), NO_MINISTRY); }

/** Citizens that need work: no item yet, a failed / pending attempt that is due, a changed record (fingerprint differs), or every unfinished one when `all` (the explicit run ignores the back-off). */
export async function pendingCitizenIds(limit: number, all = false): Promise<string[]> {
  return (await q<{ id: string }>(`SELECT t.id FROM citizens t LEFT JOIN archive_items i ON i.kind = 'citizen' AND i.ref = t.id
    WHERE i.ref IS NULL OR (i.next_attempt_at <= now() AND (i.status <> 'archived' OR i.fingerprint <> ${CITIZEN_FP('t')})) OR ($2::boolean AND i.status <> 'archived')
    ORDER BY t.created_at, t.id LIMIT $1`, [limit, all])).map((r) => r.id);
}
export async function pendingMinistryIds(limit: number, all = false): Promise<string[]> {
  return (await q<{ id: string }>(`SELECT t.id FROM ministries t LEFT JOIN archive_items i ON i.kind = 'ministry' AND i.ref = t.id
    WHERE i.ref IS NULL OR (i.next_attempt_at <= now() AND (i.status <> 'archived' OR i.fingerprint <> ${MINISTRY_FP('t')})) OR ($2::boolean AND i.status <> 'archived')
    ORDER BY t.created_at, t.id LIMIT $1`, [limit, all])).map((r) => r.id);
}

/** A deleted citizen leaves the folders with the record (trash); restoring the citizen brings the same folder, card versions and papers back. */
export async function suspendCitizenFolder(citizenId: string) { if (archiveEnabled()) await hideTree('citizen', citizenId); }
export async function resumeCitizenFolder(citizenId: string) { if (!archiveEnabled()) return; await showTree('citizen', citizenId); await syncCitizen(citizenId); }
