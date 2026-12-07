import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { desc, eq, sql } from 'drizzle-orm';
import { createPool, db } from '../src/db/index.ts';
import { backupRecords, officeSettings } from '../src/db/schema.ts';
import {
  AppError,
  appendAuditPg,
  getOrCreateRuntimeSecret,
  isDbActive,
  syncLocalOfficeMirrorFromPg,
} from './pgStore.ts';
import { snapshotDms, verifyMirror, restoreDms, type DmsSnapshot } from './dms/backup.ts';
import { executeRestore, planRestore, RestoreNeedsAcceptance, snapshotDatabase, v1ToGeneric, type RestorePlan, type RestoreReport } from './backupCore.ts';
import { OFFICE_BASE_DIR, resolveInsideOffice } from './storage.ts';

const BACKUP_DIR_REL = path.join('.system_db', 'encrypted_backups');

function getBackupAesKey(): Buffer {
  const rawSecret = getOrCreateRuntimeSecret('.backup_key', process.env.BACKUP_ENCRYPTION_KEY);
  return crypto.createHash('sha256').update(rawSecret, 'utf-8').digest();
}

function collectOfficeFilesForBackup(): Array<{ relPath: string; base64: string }> {
  const collected: Array<{ relPath: string; base64: string }> = [];
  const walk = (absDir: string, relPrefix: string) => {
    if (!fs.existsSync(absDir)) return;
    const entries = fs.readdirSync(absDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith('.system_db')) continue;
      if (entry.name.endsWith('.xlsx') && !relPrefix.includes('الأرشيف')) continue;
      const full = path.join(absDir, entry.name);
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(full, rel);
      } else if (entry.isFile()) {
        const stat = fs.statSync(full);
        // Back up uploaded docs/scans/ID cards/letters (skip huge transient files > 25MB)
        if (stat.size <= 25 * 1024 * 1024) {
          collected.push({
            relPath: rel.replace(/\\/g, '/'),
            base64: fs.readFileSync(full).toString('base64'),
          });
        }
      }
    }
  };
  walk(OFFICE_BASE_DIR, '');
  return collected;
}

/** Format v2 (current): every table of the database, taken from the catalog (server/backupCore.ts), in `db.tables`. Format v1 (older files): 22 hand-listed camelCase tables in `tables`; still restorable (converted on the fly). */
export interface BackupSnapshotPayload {
  format: 'POMS_V4_BACKUP';
  version: 1 | 2;
  createdAt: string;
  backupType: 'manual' | 'daily' | 'weekly' | 'pre_restore';
  tables: { dms?: DmsSnapshot } & Record<string, unknown>;
  db?: { tables: Record<string, Record<string, unknown>[]>; skipped: string[] };
  files: Array<{ relPath: string; base64: string }>;
}
/** The tables of a snapshot in generic (snake_case) form, whatever its format version. */
const genericTables = (snap: BackupSnapshotPayload): Record<string, Record<string, unknown>[]> => (snap.version === 2 && snap.db ? snap.db.tables : v1ToGeneric(snap.tables));

function encryptPayload(plainJson: string): { cipherBuffer: Buffer; sha256Plain: string; sha256Cipher: string } {
  const key = getBackupAesKey();
  const iv = crypto.randomBytes(12);
  const compressed = zlib.gzipSync(Buffer.from(plainJson, 'utf-8'));
  const sha256Plain = crypto.createHash('sha256').update(compressed).digest('hex');

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(compressed), cipher.final()]);
  const authTag = cipher.getAuthTag();

  // Envelope: magic(8) + iv(12) + tag(16) + encrypted(...)
  const magic = Buffer.from('POMSV4BK', 'ascii');
  const cipherBuffer = Buffer.concat([magic, iv, authTag, encrypted]);
  const sha256Cipher = crypto.createHash('sha256').update(cipherBuffer).digest('hex');
  return { cipherBuffer, sha256Plain, sha256Cipher };
}

function decryptPayload(cipherBuffer: Buffer): { snapshot: BackupSnapshotPayload; sha256Plain: string } {
  if (cipherBuffer.length < 36 || cipherBuffer.subarray(0, 8).toString('ascii') !== 'POMSV4BK') {
    throw new AppError('ملف النسخة الاحتياطية تالف أو غير صالح.', 400);
  }
  const key = getBackupAesKey();
  const iv = cipherBuffer.subarray(8, 20);
  const authTag = cipherBuffer.subarray(20, 36);
  const encrypted = cipherBuffer.subarray(36);

  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const compressed = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    const sha256Plain = crypto.createHash('sha256').update(compressed).digest('hex');
    const plainJson = zlib.gunzipSync(compressed).toString('utf-8');
    const parsed = JSON.parse(plainJson) as BackupSnapshotPayload;
    if (parsed.format !== 'POMS_V4_BACKUP' || !parsed.tables) {
      throw new Error('Invalid snapshot structure');
    }
    return { snapshot: parsed, sha256Plain };
  } catch {
    throw new AppError('تعذر فك تشفير النسخة الاحتياطية — قد يكون المفتاح مختلفاً أو الملف تالفاً.', 400);
  }
}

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
  const files = collectOfficeFilesForBackup();
  const nowIso = new Date().toISOString();
  const payload: BackupSnapshotPayload = {
    format: 'POMS_V4_BACKUP',
    version: 2,
    createdAt: nowIso,
    backupType: params.backupType,
    tables: { dms: dmsSnapshot },
    db: { tables: dbSnap.tables, skipped: dbSnap.skipped },
    files,
  };
  const citRows = dbSnap.tables.citizens ?? []; const reqRows = dbSnap.tables.requests ?? [];

  const { cipherBuffer, sha256Cipher } = encryptPayload(JSON.stringify(payload));
  const absBackupDir = path.join(OFFICE_BASE_DIR, BACKUP_DIR_REL);
  fs.mkdirSync(absBackupDir, { recursive: true });

  const stamp = nowIso.replace(/[:.]/g, '-').slice(0, 19);
  const fileName = `poms_v4_${params.backupType}_${stamp}.pomsbak`;
  const relFilePath = path.join(BACKUP_DIR_REL, fileName).replace(/\\/g, '/');
  const absFilePath = resolveInsideOffice(relFilePath);
  fs.writeFileSync(absFilePath, cipherBuffer, { mode: 0o600 });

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
      status: 'verified',
      createdByUid: params.actorUid,
      createdByName: params.actorName,
      notes:
        params.notes ||
        `نسخة مشفرة AES-256-GCM (${Object.keys(dbSnap.tables).length} جدولًا، ${citRows.length} مواطن، ${reqRows.length} طلب، ${files.length} ملف مرفق)`,
    })
    .returning();

  await appendAuditPg({
    actorUid: params.actorUid,
    actorName: params.actorName,
    action: 'إنشاء نسخة احتياطية مشفرة',
    module: 'backup',
    targetType: 'backup',
    targetId: record.id,
    details: `${fileName} (${cipherBuffer.length} bytes)`,
    newValues: { fileName, checksumSha256: sha256Cipher, sizeBytes: cipherBuffer.length },
  });

  return {
    ...record,
    createdAt: record.createdAt.toISOString(),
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
  const { snapshot } = decryptPayload(cipherBuffer);
  const dms = snapshot.tables.dms ? await verifyMirror(snapshot.tables.dms, false) : null;
  if (dms && (dms.missing.length || dms.corrupt.length)) throw new AppError(`ملفات الأرشيف الذكي ناقصة أو تالفة في مرآة النسخ الاحتياطي (${dms.missing.length} مفقود، ${dms.corrupt.length} تالف).`, 422);
  const generic = genericTables(snapshot); const rows = (t: string) => (generic[t] ?? []).length;
  return {
    verified: true,
    backupId: record.id,
    fileName: record.fileName,
    checksumSha256: actualSha,
    formatVersion: snapshot.version,
    tableCount: Object.keys(generic).length,
    tables: Object.fromEntries(Object.entries(generic).map(([t, r]) => [t, r.length])),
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
      files: snapshot.files.length,
      dmsDocuments: (snapshot.tables.dms?.tables.dms_documents ?? []).length,
      dmsFolders: (snapshot.tables.dms?.tables.dms_folders ?? []).length,
      dmsFilesInMirror: dms?.listed ?? 0,
    },
  };
}

export type RestoreOutcome = Awaited<ReturnType<typeof verifyBackupIntegrity>> & { dms: Awaited<ReturnType<typeof restoreDms>> | null; plan: RestorePlan; report: RestoreReport; preRestoreBackupId: string };
export interface RestorePreview { dryRun: true; verification: Awaited<ReturnType<typeof verifyBackupIntegrity>>; plan: RestorePlan }

/** Read-only: what a restore would do (tables replaced, merged, left alone, and the collateral that needs explicit acceptance). Nothing is changed. */
export async function previewRestore(backupId: string): Promise<RestorePreview> {
  const verification = await verifyBackupIntegrity(backupId);
  const [record] = await db.select().from(backupRecords).where(eq(backupRecords.id, backupId)).limit(1);
  const { snapshot } = decryptPayload(fs.readFileSync(resolveInsideOffice(record!.relFilePath)));
  const c = await createPool().connect();
  try { return { dryRun: true, verification, plan: (await planRestore(c, genericTables(snapshot))).plan }; } finally { c.release(); }
}

export async function restoreFromEncryptedBackup(params: {
  backupId: string;
  actorUid: string;
  actorName: string;
  acceptCollateral?: boolean;
}): Promise<RestoreOutcome> {
  const verification = await verifyBackupIntegrity(params.backupId);
  const [record] = await db.select().from(backupRecords).where(eq(backupRecords.id, params.backupId)).limit(1);
  if (!record) throw new AppError('النسخة الاحتياطية غير موجودة.', 404);

  const absPath = resolveInsideOffice(record.relFilePath);
  const cipherBuffer = fs.readFileSync(absPath);
  const { snapshot } = decryptPayload(cipherBuffer);
  const generic = genericTables(snapshot);

  // refuse BEFORE touching anything when the restore would delete data that the backup does not contain
  const pool = createPool();
  {
    const c = await pool.connect();
    try { const { plan } = await planRestore(c, generic); if (plan.collateral.length && !params.acceptCollateral) throw new RestoreNeedsAcceptance(plan); } finally { c.release(); }
  }
  // a restore is itself reversible: the current state is saved first, and a failure to save it stops the restore
  let pre: Awaited<ReturnType<typeof createEncryptedBackup>>;
  try { pre = await createEncryptedBackup({ backupType: 'pre_restore', actorUid: params.actorUid, actorName: params.actorName, notes: `نسخة أمان تلقائية قبل استعادة ${record.fileName}` }); }
  catch { throw new AppError('تعذّر أخذ نسخة أمان قبل الاستعادة، فلم تبدأ الاستعادة ولم يُغيَّر شيء.', 500); }

  // all database changes happen in ONE transaction: any failure rolls everything back
  const client = await pool.connect(); let outcome: Awaited<ReturnType<typeof executeRestore>>;
  try {
    await client.query('BEGIN');
    outcome = await executeRestore(client, generic, params.acceptCollateral === true);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    if (err instanceof AppError) throw err;
    console.error('[POMS-Backup] restore failed and was rolled back:', String((err as Error)?.message ?? err).replace(/\d{14}/g, '<id>').slice(0, 300));
    throw new AppError('فشلت الاستعادة وأُلغيت بالكامل؛ بيانات النظام كما كانت قبل المحاولة.', 500);
  } finally { client.release(); }

  // Restore physical files safely inside OFFICE_BASE_DIR
  for (const file of snapshot.files) {
    const absTarget = resolveInsideOffice(file.relPath);
    fs.mkdirSync(path.dirname(absTarget), { recursive: true });
    fs.writeFileSync(absTarget, Buffer.from(file.base64, 'base64'));
  }

  // Smart Archive: metadata back in one transaction, original files verified and returned from the mirror, indexes rebuilt in the background.
  const dmsReport = snapshot.tables.dms ? await restoreDms(snapshot.tables.dms) : null;

  await appendAuditPg({
    actorUid: params.actorUid,
    actorName: params.actorName,
    action: 'استعادة النظام من نسخة احتياطية مشفرة',
    module: 'backup',
    targetType: 'backup',
    targetId: record.id,
    details: `${record.fileName} · ${outcome.plan.replace.length} جدولًا مستعادًا${Object.keys(outcome.report.cleared).length ? ` · مسح ${Object.keys(outcome.report.cleared).length} جدولًا تابعًا بموافقة صريحة` : ''} · نسخة الأمان ${pre.fileName}${dmsReport ? ` · ${dmsReport.documents} مستند أرشيف` : ''}`,
  });

  await syncLocalOfficeMirrorFromPg();
  return { ...verification, dms: dmsReport, plan: outcome.plan, report: outcome.report, preRestoreBackupId: pre.id };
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

