import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { desc, eq, sql } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import {
  archiveDocs,
  auditLogs,
  backupRecords,
  citizenDocs,
  citizens,
  employees,
  letterTemplates,
  ministries,
  notifications,
  officeSettings,
  printedDocs,
  requestHistory,
  requestMinistries,
  requests,
  secretariats,
  trashItems,
  whatsappGroups,
  whatsappTemplates,
  chatAnnouncementAcks,
  chatConversations,
  chatMembers,
  chatMessageEdits,
  chatMessages,
  chatSettings,
} from '../src/db/schema.ts';
import {
  AppError,
  appendAuditPg,
  getOrCreateRuntimeSecret,
  isDbActive,
  syncLocalOfficeMirrorFromPg,
} from './pgStore.ts';
import { snapshotDms, verifyMirror, restoreDms, type DmsSnapshot } from './dms/backup.ts';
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

export interface BackupSnapshotPayload {
  format: 'POMS_V4_BACKUP';
  version: 1;
  createdAt: string;
  backupType: 'manual' | 'daily' | 'weekly' | 'pre_restore';
  tables: {
    secretariats: unknown[];
    employees: unknown[];
    citizens: unknown[];
    citizenDocs: unknown[];
    ministries: unknown[];
    requests: unknown[];
    requestMinistries?: unknown[];
    requestHistory: unknown[];
    archiveDocs: unknown[];
    letterTemplates: unknown[];
    printedDocs: unknown[];
    notifications: unknown[];
    trashItems: unknown[];
    officeSettings: unknown[];
    // Absent in backups made before the WhatsApp settings phase.
    whatsappGroups?: unknown[];
    whatsappTemplates?: unknown[];
    // Absent in backups made before the internal messenger existed.
    // Smart Archive metadata; absent in backups made before it existed (the current archive is then left untouched).
    dms?: DmsSnapshot;
    chat?: {
      conversations: unknown[];
      members: unknown[];
      messages: unknown[];
      edits: unknown[];
      acks: unknown[];
      settings: unknown[];
    };
  };
  files: Array<{ relPath: string; base64: string }>;
}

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

  const [
    secRows,
    empRows,
    citRows,
    citDocRows,
    minRows,
    reqRows,
    reqMinRows,
    histRows,
    archRows,
    tplRows,
    printRows,
    notifRows,
    trashRows,
    settingsRows,
    waGroupRows,
    waTemplateRows,
    chatConvRows,
    chatMemberRows,
    chatMessageRows,
    chatEditRows,
    chatAckRows,
    chatSettingRows,
  ] = await Promise.all([
    db.select().from(secretariats),
    db.select().from(employees),
    db.select().from(citizens),
    db.select().from(citizenDocs),
    db.select().from(ministries),
    db.select().from(requests),
    db.select().from(requestMinistries),
    db.select().from(requestHistory),
    db.select().from(archiveDocs),
    db.select().from(letterTemplates),
    db.select().from(printedDocs),
    db.select().from(notifications),
    db.select().from(trashItems),
    db.select().from(officeSettings),
    db.select().from(whatsappGroups),
    db.select().from(whatsappTemplates),
    db.select().from(chatConversations),
    db.select().from(chatMembers),
    db.select().from(chatMessages),
    db.select().from(chatMessageEdits),
    db.select().from(chatAnnouncementAcks),
    db.select().from(chatSettings),
  ]);

  const dmsSnapshot = await snapshotDms().catch((err) => { console.warn('[POMS-Backup] Smart Archive not included:', err?.message ?? err); return undefined; });
  const files = collectOfficeFilesForBackup();
  const nowIso = new Date().toISOString();
  const payload: BackupSnapshotPayload = {
    format: 'POMS_V4_BACKUP',
    version: 1,
    createdAt: nowIso,
    backupType: params.backupType,
    tables: {
      secretariats: secRows,
      employees: empRows,
      citizens: citRows,
      citizenDocs: citDocRows,
      ministries: minRows,
      requests: reqRows,
      requestMinistries: reqMinRows,
      requestHistory: histRows,
      archiveDocs: archRows,
      letterTemplates: tplRows,
      printedDocs: printRows,
      notifications: notifRows,
      trashItems: trashRows,
      officeSettings: settingsRows,
      whatsappGroups: waGroupRows,
      whatsappTemplates: waTemplateRows,
      chat: {
        conversations: chatConvRows,
        members: chatMemberRows,
        messages: chatMessageRows,
        edits: chatEditRows,
        acks: chatAckRows,
        settings: chatSettingRows,
      },
      dms: dmsSnapshot,
    },
    files,
  };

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
        `نسخة مشفرة AES-256-GCM (${citRows.length} مواطن، ${reqRows.length} طلب، ${files.length} ملف مرفق)`,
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
  return {
    verified: true,
    backupId: record.id,
    fileName: record.fileName,
    checksumSha256: actualSha,
    counts: {
      employees: snapshot.tables.employees.length,
      citizens: snapshot.tables.citizens.length,
      requests: snapshot.tables.requests.length,
      requestMinistries: (snapshot.tables.requestMinistries ?? []).length,
      ministries: snapshot.tables.ministries.length,
      archiveDocs: snapshot.tables.archiveDocs.length,
      whatsappGroups: (snapshot.tables.whatsappGroups ?? []).length,
      whatsappTemplates: (snapshot.tables.whatsappTemplates ?? []).length,
      chatMessages: (snapshot.tables.chat?.messages ?? []).length,
      files: snapshot.files.length,
      dmsDocuments: (snapshot.tables.dms?.tables.dms_documents ?? []).length,
      dmsFolders: (snapshot.tables.dms?.tables.dms_folders ?? []).length,
      dmsFilesInMirror: dms?.listed ?? 0,
    },
  };
}

function reviveDates<T extends Record<string, unknown>>(rows: T[], dateFields: string[]): T[] {
  return rows.map((r) => {
    const copy = { ...r } as Record<string, unknown>;
    for (const f of dateFields) {
      const val = copy[f];
      if (typeof val === 'string' && val) {
        const d = new Date(val);
        copy[f] = Number.isNaN(d.getTime()) ? new Date() : d;
      }
    }
    return copy as T;
  });
}

export async function restoreFromEncryptedBackup(params: {
  backupId: string;
  actorUid: string;
  actorName: string;
}) {
  const verification = await verifyBackupIntegrity(params.backupId);
  const [record] = await db.select().from(backupRecords).where(eq(backupRecords.id, params.backupId)).limit(1);
  if (!record) throw new AppError('النسخة الاحتياطية غير موجودة.', 404);

  const absPath = resolveInsideOffice(record.relFilePath);
  const cipherBuffer = fs.readFileSync(absPath);
  const { snapshot } = decryptPayload(cipherBuffer);

  await db.transaction(async (tx) => {
    // WhatsApp groups reference ministries, so they are removed first and re-inserted after the ministries.
    // Backups made before WhatsApp settings existed don't contain them: keep the current rows in that case.
    const groupsToRestore = (snapshot.tables.whatsappGroups ??
      (await tx.select().from(whatsappGroups))) as Array<Record<string, unknown>>;
    const templatesToRestore = snapshot.tables.whatsappTemplates as Array<Record<string, unknown>> | undefined;
    await tx.delete(whatsappGroups);
    if (templatesToRestore) await tx.delete(whatsappTemplates);
    // Chat rows reference requests / ministries / employees: take them out first and put them back at the end.
    // Older backups have no chat section, so the current conversations are kept in that case.
    const chatToRestore = snapshot.tables.chat ?? {
      conversations: await tx.select().from(chatConversations),
      members: await tx.select().from(chatMembers),
      messages: await tx.select().from(chatMessages),
      edits: await tx.select().from(chatMessageEdits),
      acks: await tx.select().from(chatAnnouncementAcks),
      settings: await tx.select().from(chatSettings),
    };
    await tx.delete(chatAnnouncementAcks);
    await tx.delete(chatMessageEdits);
    await tx.delete(chatMessages);
    await tx.delete(chatMembers);
    await tx.delete(chatConversations);
    await tx.delete(requestHistory);
    await tx.delete(citizenDocs);
    await tx.delete(requestMinistries);
    await tx.delete(requests);
    await tx.delete(citizens);
    await tx.delete(archiveDocs);
    await tx.delete(letterTemplates);
    await tx.delete(printedDocs);
    await tx.delete(notifications);
    await tx.delete(trashItems);
    await tx.delete(ministries);
    await tx.delete(secretariats);

    if (snapshot.tables.secretariats.length > 0) {
      await tx.insert(secretariats).values(
        reviveDates(snapshot.tables.secretariats as Array<Record<string, unknown>>, ['createdAt', 'updatedAt']) as Array<
          typeof secretariats.$inferInsert
        >
      );
    }
    if (snapshot.tables.employees.length > 0) {
      for (const emp of reviveDates(
        snapshot.tables.employees as Array<Record<string, unknown>>,
        ['lockedUntil', 'lastLoginAt', 'lastActivityAt', 'createdAt', 'updatedAt']
      ) as Array<typeof employees.$inferInsert>) {
        await tx
          .insert(employees)
          .values(emp)
          .onConflictDoUpdate({
            target: employees.id,
            set: {
              fullName: emp.fullName,
              role: emp.role,
              permissions: emp.permissions,
              status: emp.status,
              department: emp.department,
              secretariatId: emp.secretariatId,
              jobTitle: emp.jobTitle,
              updatedAt: new Date(),
            },
          });
      }
    }
    if (snapshot.tables.ministries.length > 0) {
      await tx.insert(ministries).values(
        reviveDates(snapshot.tables.ministries as Array<Record<string, unknown>>, ['createdAt', 'updatedAt']) as Array<
          typeof ministries.$inferInsert
        >
      );
    }
    if (snapshot.tables.citizens.length > 0) {
      await tx.insert(citizens).values(
        reviveDates(snapshot.tables.citizens as Array<Record<string, unknown>>, ['createdAt', 'updatedAt']) as Array<
          typeof citizens.$inferInsert
        >
      );
    }
    if (snapshot.tables.citizenDocs.length > 0) {
      await tx.insert(citizenDocs).values(
        reviveDates(snapshot.tables.citizenDocs as Array<Record<string, unknown>>, ['createdAt']) as Array<
          typeof citizenDocs.$inferInsert
        >
      );
    }
    if (snapshot.tables.requests.length > 0) {
      await tx.insert(requests).values(
        reviveDates(snapshot.tables.requests as Array<Record<string, unknown>>, ['createdAt', 'updatedAt']) as Array<
          typeof requests.$inferInsert
        >
      );
    }
    const restoredRequestMinistries = snapshot.tables.requestMinistries ?? [];
    if (restoredRequestMinistries.length > 0) {
      const restoreRows = restoredRequestMinistries as Array<Record<string, unknown>>;
      const restoredRequestsById = new Map(
        (snapshot.tables.requests as Array<Record<string, unknown>>).map((r) => [
          String(r.id), String(r.requestNumber || '')
        ])
      );
      const legacyGroups = new Map<string, Array<Record<string, unknown>>>();
      const usedMinistryNumbers = new Set(
        restoreRows
          .map((row) => String(row.ministryRequestNumber || '').trim())
          .filter(Boolean)
      );

      for (const row of restoreRows) {
        if (typeof row.ministryRequestNumber === 'string' && row.ministryRequestNumber.trim()) continue;
        const requestId = String(row.requestId || '');
        const group = legacyGroups.get(requestId) || [];
        group.push(row);
        legacyGroups.set(requestId, group);
      }

      for (const [requestId, rows] of legacyGroups) {
        const parentNumber = restoredRequestsById.get(requestId);
        if (!parentNumber) throw new AppError('تعذر استعادة رقم الطلب الأصلي لأحد روابط الوزارات.', 422);

        rows.sort((a, b) =>
          String(a.ministryName || '').localeCompare(String(b.ministryName || ''), 'ar') ||
          String(a.id || '').localeCompare(String(b.id || ''))
        );

        let suffix = 1;
        for (const row of rows) {
          let candidate = '';
          do {
            candidate = `${parentNumber}-${String(suffix).padStart(2, '0')}`;
            suffix += 1;
          } while (usedMinistryNumbers.has(candidate));

          row.ministryRequestNumber = candidate;
          usedMinistryNumbers.add(candidate);
        }
      }
      await tx.insert(requestMinistries).values(
        reviveDates(restoreRows, ['sentAt', 'createdAt', 'updatedAt']) as Array<typeof requestMinistries.$inferInsert>
      );
    }
    if (snapshot.tables.requestHistory.length > 0) {
      await tx.insert(requestHistory).values(
        reviveDates(snapshot.tables.requestHistory as Array<Record<string, unknown>>, ['createdAt']) as Array<
          typeof requestHistory.$inferInsert
        >
      );
    }
    if (snapshot.tables.archiveDocs.length > 0) {
      await tx.insert(archiveDocs).values(
        reviveDates(snapshot.tables.archiveDocs as Array<Record<string, unknown>>, ['createdAt']) as Array<
          typeof archiveDocs.$inferInsert
        >
      );
    }
    if (snapshot.tables.letterTemplates.length > 0) {
      await tx.insert(letterTemplates).values(
        reviveDates(snapshot.tables.letterTemplates as Array<Record<string, unknown>>, ['createdAt', 'updatedAt']) as Array<
          typeof letterTemplates.$inferInsert
        >
      );
    }
    if (snapshot.tables.printedDocs.length > 0) {
      await tx.insert(printedDocs).values(
        reviveDates(snapshot.tables.printedDocs as Array<Record<string, unknown>>, ['createdAt', 'updatedAt']) as Array<
          typeof printedDocs.$inferInsert
        >
      );
    }
    if (snapshot.tables.notifications.length > 0) {
      await tx.insert(notifications).values(
        reviveDates(snapshot.tables.notifications as Array<Record<string, unknown>>, ['readAt', 'createdAt']) as Array<
          typeof notifications.$inferInsert
        >
      );
    }
    if (snapshot.tables.trashItems.length > 0) {
      await tx.insert(trashItems).values(
        reviveDates(snapshot.tables.trashItems as Array<Record<string, unknown>>, ['deletedAt']) as Array<
          typeof trashItems.$inferInsert
        >
      );
    }
    if (snapshot.tables.officeSettings.length > 0) {
      for (const s of reviveDates(snapshot.tables.officeSettings as Array<Record<string, unknown>>, ['updatedAt']) as Array<
        typeof officeSettings.$inferInsert
      >) {
        await tx
          .insert(officeSettings)
          .values(s)
          .onConflictDoUpdate({
            target: officeSettings.id,
            set: {
              officeName: s.officeName,
              deputyName: s.deputyName,
              governorate: s.governorate,
              address: s.address,
              phone: s.phone,
              email: s.email,
              defaultFooter: s.defaultFooter,
              customDistricts: s.customDistricts,
              updatedAt: new Date(),
            },
          });
      }
    }
    if (groupsToRestore.length > 0) {
      const restoredMinistryIds = new Set(
        (snapshot.tables.ministries as Array<{ id?: string }>).map((m) => m.id).filter(Boolean)
      );
      const rows = reviveDates(groupsToRestore, ['createdAt', 'updatedAt']).map((g) => ({
        ...g,
        ministryId: g.ministryId && restoredMinistryIds.has(String(g.ministryId)) ? g.ministryId : null,
      }));
      await tx.insert(whatsappGroups).values(rows as Array<typeof whatsappGroups.$inferInsert>);
    }
    if (templatesToRestore && templatesToRestore.length > 0) {
      await tx
        .insert(whatsappTemplates)
        .values(
          reviveDates(templatesToRestore, ['createdAt', 'updatedAt']) as Array<typeof whatsappTemplates.$inferInsert>
        );
    }
    {
      const restoredRequestIds = new Set((snapshot.tables.requests as Array<{ id?: string }>).map((r) => r.id));
      const restoredMinistryIds = new Set((snapshot.tables.ministries as Array<{ id?: string }>).map((m) => m.id));
      const employeeUids = new Set((await tx.select({ uid: employees.uid }).from(employees)).map((e) => e.uid));
      const convs = reviveDates(chatToRestore.conversations as Array<Record<string, unknown>>, ['lastMessageAt', 'createdAt', 'updatedAt']).map((c): Record<string, unknown> => ({
        ...c,
        requestId: c.requestId && restoredRequestIds.has(String(c.requestId)) ? c.requestId : null,
        ministryId: c.ministryId && restoredMinistryIds.has(String(c.ministryId)) ? c.ministryId : null,
      }));
      const convIds = new Set(convs.map((c) => String(c.id)));
      const members = reviveDates(chatToRestore.members as Array<Record<string, unknown>>, ['joinedAt']).filter(
        (m) => convIds.has(String(m.conversationId)) && employeeUids.has(String(m.employeeUid))
      );
      const msgs = reviveDates(chatToRestore.messages as Array<Record<string, unknown>>, ['editedAt', 'deletedAt', 'createdAt']).filter((m) =>
        convIds.has(String(m.conversationId))
      );
      const msgIds = new Set(msgs.map((m) => String(m.id)));
      const edits = reviveDates(chatToRestore.edits as Array<Record<string, unknown>>, ['createdAt']).filter((e) => msgIds.has(String(e.messageId)));
      const acks = reviveDates(chatToRestore.acks as Array<Record<string, unknown>>, ['ackedAt']).filter((a) => msgIds.has(String(a.messageId)));
      const chunks = <T,>(list: T[], size = 500) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, i * size + size));
      for (const part of chunks(convs)) await tx.insert(chatConversations).values(part as Array<typeof chatConversations.$inferInsert>);
      for (const part of chunks(members)) await tx.insert(chatMembers).values(part as Array<typeof chatMembers.$inferInsert>);
      for (const part of chunks(msgs)) await tx.insert(chatMessages).values(part as Array<typeof chatMessages.$inferInsert>);
      for (const part of chunks(edits)) await tx.insert(chatMessageEdits).values(part as Array<typeof chatMessageEdits.$inferInsert>);
      for (const part of chunks(acks)) await tx.insert(chatAnnouncementAcks).values(part as Array<typeof chatAnnouncementAcks.$inferInsert>);
      for (const st of reviveDates(chatToRestore.settings as Array<Record<string, unknown>>, ['updatedAt']) as Array<typeof chatSettings.$inferInsert>) {
        await tx.insert(chatSettings).values(st).onConflictDoUpdate({ target: chatSettings.id, set: { settings: st.settings, updatedAt: new Date() } });
      }
      // Keep the message sequence ahead of the restored rows so new messages never collide.
      await tx.execute(sql`select setval(pg_get_serial_sequence('chat_messages', 'seq'), greatest(coalesce((select max(seq) from chat_messages), 0), 1))`);
    }
  });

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
    details: `${record.fileName} (${verification.counts.citizens} مواطن، ${verification.counts.requests} طلب${dmsReport ? `، ${dmsReport.documents} مستند أرشيف` : ''})`,
  });

  await syncLocalOfficeMirrorFromPg();
  return { ...verification, dms: dmsReport };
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

export { auditLogs };
