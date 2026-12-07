import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { desc, eq } from 'drizzle-orm';
import { createPool, db } from '../src/db/index.ts';
import { backupRecords, officeSettings } from '../src/db/schema.ts';
import { AppError, appendAuditPg, isDbActive, syncLocalOfficeMirrorFromPg } from './pgStore.ts';
import { snapshotDms, verifyMirror, restoreDms, type DmsSnapshot } from './dms/backup.ts';
import { ENCODING, executeRestore, planRestore, RestoreNeedsAcceptance, snapshotDatabase, v1ToGeneric, type RestorePlan, type RestoreReport } from './backupCore.ts';
import { activeKey, decryptWithRing, describeKeyStatus, encryptWithKey, isSeparated } from './backupKeys.ts';
import { collectFiles, filesExposure, restoreFiles, verifyMirroredFiles, type FileManifest, type InlineFile } from './backupFiles.ts';
import { OFFICE_BASE_DIR, resolveInsideOffice } from './storage.ts';

const BACKUP_DIR_REL = path.join('.system_db', 'encrypted_backups');
export { describeKeyStatus };

export interface Completeness { complete: boolean; issues: { kind: 'files_not_covered' | 'tables_excluded_unclassified' | 'key_not_separated'; detail: string }[] }
/** Format v2 (current): every table of the database, taken from the catalog (server/backupCore.ts), in `db.tables`. Format v1 (older files): 22 hand-listed camelCase tables in `tables`; still restorable (converted on the fly). */
export interface BackupSnapshotPayload {
  format: 'POMS_V4_BACKUP';
  version: 1 | 2;
  createdAt: string;
  backupType: 'manual' | 'daily' | 'weekly' | 'pre_restore';
  tables: { dms?: DmsSnapshot } & Record<string, unknown>;
  db?: { tables: Record<string, Record<string, unknown>[]>; skipped: string[]; encoding?: string; unclassified?: string[]; excludedUnclassified?: { table: string; columns: string[] }[] };
  files: InlineFile[];
  fileManifest?: FileManifest;       // large files live in the mirror folder and are listed here (see server/backupFiles.ts)
  completeness?: Completeness;       // v2: whether everything necessary is covered; an incomplete backup is never presented as complete
}
/** The tables of a snapshot in generic (snake_case) form, whatever its format version. */
const genericTables = (snap: BackupSnapshotPayload): Record<string, Record<string, unknown>[]> => (snap.version === 2 && snap.db ? snap.db.tables : v1ToGeneric(snap.tables));
const isLossless = (snap: BackupSnapshotPayload) => snap.version === 2 && snap.db?.encoding === ENCODING;

function encryptPayload(plainJson: string): { cipherBuffer: Buffer; sha256Plain: string; sha256Cipher: string; key: ReturnType<typeof activeKey> } {
  const key = activeKey();   // environment key, else the key directory OUTSIDE the office folder (see backupKeys.ts)
  const compressed = zlib.gzipSync(Buffer.from(plainJson, 'utf-8'));
  const sha256Plain = crypto.createHash('sha256').update(compressed).digest('hex');
  const cipherBuffer = encryptWithKey(compressed, key);
  return { cipherBuffer, sha256Plain, sha256Cipher: crypto.createHash('sha256').update(cipherBuffer).digest('hex'), key };
}

function decryptPayload(cipherBuffer: Buffer): { snapshot: BackupSnapshotPayload; sha256Plain: string; key: ReturnType<typeof decryptWithRing>['key'] } {
  const { compressed, key } = decryptWithRing(cipherBuffer);   // throws a precise AppError (damaged file / key not on this machine)
  try {
    const sha256Plain = crypto.createHash('sha256').update(compressed).digest('hex');
    const parsed = JSON.parse(zlib.gunzipSync(compressed).toString('utf-8')) as BackupSnapshotPayload;
    if (parsed.format !== 'POMS_V4_BACKUP' || !parsed.tables) throw new Error('Invalid snapshot structure');
    return { snapshot: parsed, sha256Plain, key };
  } catch {
    throw new AppError('تعذر قراءة النسخة الاحتياطية — الملف تالف.', 400);
  }
}

const completenessOf = (manifest: FileManifest, ex: { table: string; columns: string[] }[], key: { separated: boolean }): Completeness => {
  const issues: Completeness['issues'] = []; const bad = (['too_large', 'unreadable', 'mirror_failed'] as const).filter((r) => (manifest.excludedCount[r] ?? 0) > 0);
  if (bad.length) issues.push({ kind: 'files_not_covered', detail: bad.map((r) => `${manifest.excludedCount[r]} ملفًا (${r === 'too_large' ? `أكبر من ${manifest.limits.maxFileMb}MB` : r === 'unreadable' ? 'تعذّرت قراءته' : 'فشل نسخه'})`).join('، ') });
  if (ex.length) issues.push({ kind: 'tables_excluded_unclassified', detail: `جداول مستبعدة لأن فيها أعمدة تبدو أسرارًا/خاصة بالجهاز ولم تُحدَّد لها سياسة نسخ: ${ex.map((x) => `${x.table} (${x.columns.join('، ')})`).join('، ')}` });
  if (!key.separated) issues.push({ kind: 'key_not_separated', detail: 'مفتاح التشفير بجوار النسخ (تعذّر إنشاء مجلد مفاتيح مستقل)؛ اضبط POMS_KEY_DIR أو BACKUP_ENCRYPTION_KEY.' });
  return { complete: !issues.some((i) => i.kind !== 'key_not_separated'), issues };
};

export async function createEncryptedBackup(params: {
  backupType: 'manual' | 'daily' | 'weekly' | 'pre_restore';
  actorUid: string;
  actorName: string;
  notes?: string;
}) {
  if (!isDbActive()) {
    throw new AppError('النسخ الاحتياطي المشفر يتطلب اتصالاً بقاعدة بيانات PostgreSQL.', 503);
  }

  // every table, from one consistent read-only transaction; tables added by future migrations are included automatically
  const dbSnap = await snapshotDatabase(createPool());
  const dmsSnapshot = await snapshotDms().catch((err) => { console.warn('[POMS-Backup] Smart Archive not included:', err?.message ?? err); return undefined; });
  const { inline: files, manifest } = await collectFiles();   // small files inside, large ones streamed to the mirror, anything not covered is listed
  const nowIso = new Date().toISOString();
  const keyInfo = activeKey();
  const completeness = completenessOf(manifest, dbSnap.excludedUnclassified, keyInfo);
  const payload: BackupSnapshotPayload = {
    format: 'POMS_V4_BACKUP',
    version: 2,
    createdAt: nowIso,
    backupType: params.backupType,
    tables: { dms: dmsSnapshot },
    db: { tables: dbSnap.tables, skipped: dbSnap.skipped, encoding: dbSnap.encoding, unclassified: dbSnap.unclassified, excludedUnclassified: dbSnap.excludedUnclassified },
    files,
    fileManifest: manifest,
    completeness,
  };
  const citRows = dbSnap.tables.citizens ?? []; const reqRows = dbSnap.tables.requests ?? [];

  const { cipherBuffer, sha256Cipher } = encryptPayload(JSON.stringify(payload));
  const absBackupDir = path.join(OFFICE_BASE_DIR, BACKUP_DIR_REL);
  fs.mkdirSync(absBackupDir, { recursive: true });

  const stamp = nowIso.replace(/[:.]/g, '-').slice(0, 19);
  // two backups can start within the same second (a restore takes its safety backup right after the one being used…): a random suffix and an exclusive write mean one can NEVER overwrite another
  const fileName = `poms_v4_${params.backupType}_${stamp}_${crypto.randomBytes(3).toString('hex')}.pomsbak`;
  const relFilePath = path.join(BACKUP_DIR_REL, fileName).replace(/\\/g, '/');
  const absFilePath = resolveInsideOffice(relFilePath);
  fs.writeFileSync(absFilePath, cipherBuffer, { mode: 0o600, flag: 'wx' });

  const id = crypto.randomUUID();
  const [record] = await db
    .insert(backupRecords)
    .values({
      id,
      backupType: params.backupType,
      fileName,
      relFilePath,
      sizeBytes: cipherBuffer.length,
      checksumSha256: sha256Cipher,
      encrypted: true,
      status: completeness.complete ? 'verified' : 'partial',
      createdByUid: params.actorUid,
      createdByName: params.actorName,
      notes:
        (params.notes ||
        `نسخة مشفرة AES-256-GCM (${Object.keys(dbSnap.tables).length} جدولًا، ${citRows.length} مواطن، ${reqRows.length} طلب، ${files.length} ملف داخل النسخة، ${manifest.mirrored.length} ملف كبير في مرآة الملفات)`) +
        (completeness.complete ? '' : ` — ⚠ نسخة غير كاملة: ${completeness.issues.filter((i) => i.kind !== 'key_not_separated').map((i) => i.detail).join(' | ')}`),
    })
    .returning();

  await appendAuditPg({
    actorUid: params.actorUid,
    actorName: params.actorName,
    action: 'إنشاء نسخة احتياطية مشفرة',
    module: 'backup',
    targetType: 'backup',
    targetId: record.id,
    details: `${fileName} (${cipherBuffer.length} bytes)${completeness.complete ? '' : ' · غير كاملة'}`,
    newValues: { fileName, checksumSha256: sha256Cipher, sizeBytes: cipherBuffer.length, complete: completeness.complete, keyId: keyInfo.id, keySeparated: keyInfo.separated },
  });

  return {
    ...record,
    createdAt: record.createdAt.toISOString(),
    completeness,
  };
}

export async function listBackupsPg() {
  if (!isDbActive()) return [];
  const rows = await db.select().from(backupRecords).orderBy(desc(backupRecords.createdAt)).limit(100);
  return rows.map((r) => ({
    ...r,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function verifyBackupIntegrity(backupId: string) {
  const [record] = await db.select().from(backupRecords).where(eq(backupRecords.id, backupId)).limit(1);
  if (!record) throw new AppError('سجل النسخة الاحتياطية غير موجود.', 404);
  const absPath = resolveInsideOffice(record.relFilePath);
  if (!fs.existsSync(absPath)) {
    await db.update(backupRecords).set({ status: 'missing' }).where(eq(backupRecords.id, backupId));
    throw new AppError('ملف النسخة الاحتياطية غير موجود على القرص.', 404);
  }
  const cipherBuffer = fs.readFileSync(absPath);
  const actualSha = crypto.createHash('sha256').update(cipherBuffer).digest('hex');
  if (actualSha !== record.checksumSha256) {
    await db.update(backupRecords).set({ status: 'corrupted' }).where(eq(backupRecords.id, backupId));
    throw new AppError('فشل التحقق من البصمة الرقمية (SHA-256) — الملف قد يكون معدلاً أو تالفاً.', 422);
  }
  const { snapshot, key } = decryptPayload(cipherBuffer);
  const dms = snapshot.tables.dms ? await verifyMirror(snapshot.tables.dms, false) : null;
  if (dms && (dms.missing.length || dms.corrupt.length)) throw new AppError(`ملفات الأرشيف الذكي ناقصة أو تالفة في مرآة النسخ الاحتياطي (${dms.missing.length} مفقود، ${dms.corrupt.length} تالف).`, 422);
  const mirror = await verifyMirroredFiles(snapshot.fileManifest);
  const generic = genericTables(snapshot); const rows = (t: string) => (generic[t] ?? []).length;
  const completeness: Completeness = snapshot.completeness ?? { complete: true, issues: [] };
  const manifest = snapshot.fileManifest;
  return {
    verified: true,
    /** false when something necessary is NOT covered or cannot be returned (large files missing from the mirror, files over the limit, tables excluded for lack of a policy). */
    complete: completeness.complete && mirror.missing.length === 0 && mirror.corrupt.length === 0,
    completeness,
    backupId: record.id,
    fileName: record.fileName,
    checksumSha256: actualSha,
    formatVersion: snapshot.version,
    key: { id: key.id, source: key.source, separatedFromBackups: isSeparated(key) },
    tableCount: Object.keys(generic).length,
    tables: Object.fromEntries(Object.entries(generic).map(([t, r]) => [t, r.length])),
    files: {
      inline: snapshot.files.length,
      mirrored: manifest?.mirrored.length ?? 0,
      mirroredBytes: manifest?.summary.mirroredBytes ?? 0,
      notCovered: Object.fromEntries(Object.entries(manifest?.excludedCount ?? {}).filter(([k, n]) => n && ['too_large', 'unreadable', 'mirror_failed'].includes(k))),
      notNeeded: Object.fromEntries(Object.entries(manifest?.excludedCount ?? {}).filter(([k, n]) => n && !['too_large', 'unreadable', 'mirror_failed'].includes(k))),
      missingFromMirror: [...mirror.missing, ...mirror.corrupt].slice(0, 50),
      missingFromMirrorCount: mirror.missing.length + mirror.corrupt.length,
    },
    counts: {
      employees: rows('employees'),
      citizens: rows('citizens'),
      requests: rows('requests'),
      requestMinistries: rows('request_ministries'),
      ministries: rows('ministries'),
      archiveDocs: rows('archive_docs'),
      whatsappGroups: rows('whatsapp_groups'),
      whatsappTemplates: rows('whatsapp_templates'),
      chatMessages: rows('chat_messages'),
      files: snapshot.files.length + (manifest?.mirrored.length ?? 0),
      dmsDocuments: (snapshot.tables.dms?.tables.dms_documents ?? []).length,
      dmsFolders: (snapshot.tables.dms?.tables.dms_folders ?? []).length,
      dmsFilesInMirror: dms?.listed ?? 0,
    },
  };
}

/** What did NOT come back clean after the database was restored. Empty = everything verified. */
export interface RestoreProblems { missingFiles: string[]; failedFiles: string[]; dmsUnrecoverable: number; stageErrors: ('files' | 'smart-archive')[]; /** rows of the backup that could NOT be restored (their parent record no longer exists), per table */ skippedRows: Record<string, number> }
export type RestoreOutcome = Awaited<ReturnType<typeof verifyBackupIntegrity>> & { dms: Awaited<ReturnType<typeof restoreDms>> | null; plan: RestorePlan; report: RestoreReport; preRestoreBackupId: string; filesReport: Awaited<ReturnType<typeof restoreFiles>>;
  /** `restored` only when every file and verification is clean; otherwise `restored_with_problems` (the database part IS restored — see problems). */
  outcome: 'restored' | 'restored_with_problems'; restoreComplete: boolean; problems: RestoreProblems };
export interface RestorePreview { dryRun: true; verification: Awaited<ReturnType<typeof verifyBackupIntegrity>>; plan: RestorePlan }

/** The plan for a backup against the CURRENT database (no changes): tables, data at risk, collateral, files, and the token that an acceptance must quote. */
async function buildPlan(snapshot: BackupSnapshotPayload) {
  const generic = genericTables(snapshot); const lossless = isLossless(snapshot);
  const mirror = await verifyMirroredFiles(snapshot.fileManifest); const missingFiles = [...mirror.missing, ...mirror.corrupt];
  const extra = missingFiles.length ? ['missing-mirrored-files'] : [];
  const c = await createPool().connect();
  try {
    const { plan } = await planRestore(c, generic, { lossless, extraTokenParts: extra });
    const fx = await filesExposure(snapshot.files, snapshot.fileManifest);
    plan.files = { inBackup: fx.inBackup, willOverwrite: fx.willOverwrite + fx.unknown, missingFromMirror: missingFiles.length, notRecoverable: Object.entries(snapshot.fileManifest?.excludedCount ?? {}).filter(([k]) => ['too_large', 'unreadable', 'mirror_failed'].includes(k)).reduce((a, [, n]) => a + (n ?? 0), 0) };
    return { plan, generic, lossless, extra };
  } finally { c.release(); }
}

/** Read-only: what a restore would do (tables replaced, merged, left alone, data at risk, collateral needing explicit acceptance, files). Nothing is changed. */
export async function previewRestore(backupId: string): Promise<RestorePreview> {
  const verification = await verifyBackupIntegrity(backupId);
  const [record] = await db.select().from(backupRecords).where(eq(backupRecords.id, backupId)).limit(1);
  const { snapshot } = decryptPayload(fs.readFileSync(resolveInsideOffice(record!.relFilePath)));
  return { dryRun: true, verification, plan: (await buildPlan(snapshot)).plan };
}

export async function restoreFromEncryptedBackup(params: {
  backupId: string;
  actorUid: string;
  actorName: string;
  /** the planToken shown by the dry run: the acceptance is valid ONLY for that plan (anything new that appeared since is refused) */
  acceptPlan?: string;
}): Promise<RestoreOutcome> {
  const verification = await verifyBackupIntegrity(params.backupId);
  const [record] = await db.select().from(backupRecords).where(eq(backupRecords.id, params.backupId)).limit(1);
  if (!record) throw new AppError('النسخة الاحتياطية غير موجودة.', 404);

  const absPath = resolveInsideOffice(record.relFilePath);
  const cipherBuffer = fs.readFileSync(absPath);
  const { snapshot } = decryptPayload(cipherBuffer);

  // refuse BEFORE touching anything when the restore would delete data the backup does not contain (or cannot return files) and the administrator has not accepted THIS plan
  const first = await buildPlan(snapshot); const { generic, lossless, extra } = first;
  if ((first.plan.collateral.length || extra.length) && params.acceptPlan !== first.plan.planToken) throw new RestoreNeedsAcceptance(first.plan, params.acceptPlan ? 'plan_changed' : first.plan.collateral.length ? 'collateral' : 'missing_files');
  // a restore is itself reversible: the current state is saved first, and a failure to save it stops the restore
  let pre: Awaited<ReturnType<typeof createEncryptedBackup>>;
  try { pre = await createEncryptedBackup({ backupType: 'pre_restore', actorUid: params.actorUid, actorName: params.actorName, notes: `نسخة أمان تلقائية قبل استعادة ${record.fileName}` }); }
  catch { throw new AppError('تعذّر أخذ نسخة أمان قبل الاستعادة، فلم تبدأ الاستعادة ولم يُغيَّر شيء.', 500); }

  // all database changes happen in ONE transaction: any failure rolls everything back; the plan is computed AGAIN under table locks and must still match what was accepted
  const pool = createPool(); const client = await pool.connect(); let outcome: Awaited<ReturnType<typeof executeRestore>>;
  try {
    await client.query('BEGIN');
    outcome = await executeRestore(client, generic, { lossless, extraTokenParts: extra, acceptPlan: params.acceptPlan });
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (err instanceof AppError) throw err;
    console.error('[POMS-Backup] restore failed and was rolled back:', String((err as Error)?.message ?? err).replace(/\d{14}/g, '<id>').slice(0, 300));
    throw new AppError('فشلت الاستعادة وأُلغيت بالكامل؛ بيانات النظام كما كانت قبل المحاولة.', 500);
  } finally { client.release(); }

  // The database transaction above is ATOMIC and already COMMITTED. Everything below is NOT part of it (files and the Smart Archive have their own steps), so each step is isolated and any problem is
  // reported instead of being hidden behind a success message: «restored» only when every file and every verification came back clean (see docs/BACKUP-RESTORE.md, «حدود الذرّية»).
  const problems: RestoreProblems = { missingFiles: [], failedFiles: [], dmsUnrecoverable: 0, stageErrors: [], skippedRows: Object.fromEntries(Object.entries(outcome.report.skippedRows).filter(([t]) => outcome.plan.replace.some((x) => x.table === t) || outcome.plan.insertMissing.some((x) => x.table === t))) };
  let filesReport: Awaited<ReturnType<typeof restoreFiles>> = { written: 0, missing: [], failed: [] };
  try { filesReport = await restoreFiles(snapshot.files, snapshot.fileManifest); problems.missingFiles = filesReport.missing; problems.failedFiles = filesReport.failed; }
  catch (err) { problems.stageErrors.push('files'); console.error('[POMS-Backup] restoring office files failed after the database was restored:', String((err as Error)?.message ?? err).slice(0, 200)); }
  let dmsReport: Awaited<ReturnType<typeof restoreDms>> | null = null;
  if (snapshot.tables.dms) {
    try { dmsReport = await restoreDms(snapshot.tables.dms); problems.dmsUnrecoverable = dmsReport.unrecoverable.length; }
    catch (err) { problems.stageErrors.push('smart-archive'); console.error('[POMS-Backup] restoring the Smart Archive failed after the database was restored:', String((err as Error)?.message ?? err).slice(0, 200)); }
  }
  const clean = !problems.missingFiles.length && !problems.failedFiles.length && !problems.dmsUnrecoverable && !problems.stageErrors.length && !Object.keys(problems.skippedRows).length;
  const verdict: RestoreOutcome['outcome'] = clean ? 'restored' : 'restored_with_problems';

  await appendAuditPg({
    actorUid: params.actorUid,
    actorName: params.actorName,
    action: clean ? 'استعادة النظام من نسخة احتياطية مشفرة' : 'استعادة النظام من نسخة احتياطية مشفرة — مع مشاكل',
    module: 'backup',
    targetType: 'backup',
    targetId: record.id,
    details: `${record.fileName} · ${outcome.plan.replace.length} جدولًا مستعادًا${Object.keys(outcome.report.cleared).length ? ` · مسح ${Object.keys(outcome.report.cleared).length} جدولًا تابعًا بموافقة صريحة` : ''} · ${filesReport.written} ملفًا${clean ? '' : ` · مشاكل: ${problems.missingFiles.length} ملف مفقود، ${problems.failedFiles.length} ملف تالف/فشل، ${problems.dmsUnrecoverable} ملف أرشيف غير قابل للاسترجاع${Object.keys(problems.skippedRows).length ? `، ${Object.values(problems.skippedRows).reduce((a, b) => a + b, 0)} سجلًا لم يُستعد` : ''}${problems.stageErrors.length ? `، فشل مرحلة: ${problems.stageErrors.join('+')}` : ''}`} · نسخة الأمان ${pre.fileName}${dmsReport ? ` · ${dmsReport.documents} مستند أرشيف` : ''}`,
  });

  await syncLocalOfficeMirrorFromPg();
  return { ...verification, dms: dmsReport, plan: outcome.plan, report: outcome.report, preRestoreBackupId: pre.id, filesReport, outcome: verdict, restoreComplete: clean, problems };
}

export function getBackupAbsolutePath(relFilePath: string): string {
  return resolveInsideOffice(relFilePath);
}

let schedulerTimer: NodeJS.Timeout | null = null;

export function startAutomatedBackupScheduler(): void {
  if (schedulerTimer || !isDbActive() || process.env.POMS_DISABLE_AUTOMATED_BACKUP === '1') return;
  // Run check every 6 hours; create daily/weekly snapshot if due
  schedulerTimer = setInterval(async () => {
    try {
      const [settings] = await db.select().from(officeSettings).where(eq(officeSettings.id, 'main')).limit(1);
      const schedule = settings?.backupSchedule || 'daily';
      if (schedule === 'manual') return;
      const latest = await db
        .select()
        .from(backupRecords)
        .orderBy(desc(backupRecords.createdAt))
        .limit(1);
      const lastTs = latest[0]?.createdAt ? latest[0].createdAt.getTime() : 0;
      const intervalMs = schedule === 'weekly' ? 7 * 24 * 60 * 60 * 1000 : 24 * 60 * 60 * 1000;
      if (Date.now() - lastTs >= intervalMs) {
        await createEncryptedBackup({
          backupType: schedule === 'weekly' ? 'weekly' : 'daily',
          actorUid: 'system_scheduler',
          actorName: 'الجدولة التلقائية للنسخ الاحتياطي',
        });
      }
    } catch (err) {
      console.error('[POMS-Backup] Automated backup check failed:', err);
    }
  }, 6 * 60 * 60 * 1000);
  if (typeof schedulerTimer.unref === 'function') {
    schedulerTimer.unref();
  }
}

