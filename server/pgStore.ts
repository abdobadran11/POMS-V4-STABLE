import { drizzle } from 'drizzle-orm/node-postgres';
import type { PoolClient } from 'pg';
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { and, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { db, isPostgresConfigured } from '../src/db/index.ts';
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
  sessions,
  trashItems,
} from '../src/db/schema.ts';
import { DEFAULT_EGYPT_MINISTRIES } from './defaultMinistries.ts';
import {
  OFFICE_BASE_DIR,
  hashPassword,
  removePhysicalFileIfExists,
  resolveInsideOffice,
  syncAllExcelAndFolders,
  type PomsStore,
} from './storage.ts';
import { ALL_PERMISSION_KEYS } from './rbac.ts';

export class AppError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

function handleDbError(context: string, err: unknown): never {
  if (err instanceof AppError) throw err;
  const pgCode = (err as { code?: string })?.code;
  console.error(`[POMS-PG] Database error in ${context}:`, err);
  if (pgCode === '23505') {
    throw new AppError('يوجد سجل مسجل بالفعل بنفس القيمة الفريدة.', 409);
  }
  if (pgCode === '23503') {
    throw new AppError('لا يمكن إتمام العملية لوجود ارتباطات بسجلات أخرى في النظام.', 409);
  }
  throw new AppError('تعذر تنفيذ العملية على قاعدة البيانات حالياً. يرجى المحاولة لاحقاً.', 500);
}

export function isDbActive(): boolean {
  return isPostgresConfigured();
}

export function getOrCreateRuntimeSecret(fileName: string, envValue?: string): string {
  const fromEnv = (envValue || '').trim();
  if (fromEnv.length >= 16) return fromEnv;
  const sysDir = path.join(OFFICE_BASE_DIR, '.system_db');
  fs.mkdirSync(sysDir, { recursive: true });
  const secretPath = path.join(sysDir, fileName);
  if (fs.existsSync(secretPath)) {
    const existing = fs.readFileSync(secretPath, 'utf-8').trim();
    if (existing.length >= 32) return existing;
  }
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(secretPath, generated, { encoding: 'utf-8', mode: 0o600 });
  return generated;
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token, 'utf-8').digest('hex');
}

export function parseDeviceName(userAgent: string): string {
  const ua = (userAgent || '').toLowerCase();
  if (ua.includes('electron') || ua.includes('poms-desktop')) return 'تطبيق سطح المكتب (Desktop)';
  if (ua.includes('capacitor') || ua.includes('android')) return 'جهاز أندرويد';
  if (ua.includes('iphone') || ua.includes('ipad')) return 'جهاز آيفون / آيباد';
  if (ua.includes('windows')) return 'متصفح ويندوز';
  if (ua.includes('linux')) return 'متصفح لينكس';
  if (ua.includes('mac os')) return 'متصفح ماك';
  return 'متصفح ويب';
}

export function mapEmployeeRow(row: typeof employees.$inferSelect) {
  return {
    id: row.id,
    uid: row.uid,
    firebaseUid: row.firebaseUid || null,
    username: row.username,
    email: row.email || '',
    passwordHash: row.passwordHash,
    fullName: row.fullName,
    phone: row.phone,
    nationalId: row.nationalId,
    jobTitle: row.jobTitle,
    department: row.department,
    secretariatId: row.secretariatId || '',
    role: row.role,
    permissions: Array.isArray(row.permissions) ? row.permissions : [],
    status: row.status as 'active' | 'inactive' | 'suspended',
    notes: row.notes,
    activeSeconds: row.activeSeconds,
    citizensRegisteredCount: row.citizensRegisteredCount,
    requestsCreatedCount: row.requestsCreatedCount,
    lettersCreatedCount: row.lettersCreatedCount,
    printsCount: row.printsCount,
    completedRequestsCount: row.completedRequestsCount,
    failedLoginAttempts: row.failedLoginAttempts,
    lockedUntil: row.lockedUntil ? row.lockedUntil.toISOString() : null,
    lastActivityLabel: row.lastActivityLabel,
    lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
    lastActivityAt: row.lastActivityAt ? row.lastActivityAt.toISOString() : null,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function mapCitizenRow(row: typeof citizens.$inferSelect) {
  return {
    id: row.id,
    seqNumber: row.seqNumber,
    registrationNumber: row.registrationNumber,
    fullName: row.fullName,
    age: row.age,
    nationalId: row.nationalId,
    phone: row.phone,
    whatsapp: row.whatsapp,
    governorate: row.governorate,
    center: row.center,
    village: row.village,
    detailedAddress: row.detailedAddress,
    reviewStatus: row.reviewStatus,
    registrationSource: row.registrationSource as 'بوابة المواطن' | 'استقبال المكتب' | 'استيراد',
    registeredByUid: row.registeredByUid,
    registeredByName: row.registeredByName,
    initialRequestType: row.initialRequestType,
    initialRequestDescription: row.initialRequestDescription,
    reviewNotes: row.reviewNotes,
    hasFrontId: row.hasFrontId,
    hasBackId: row.hasBackId,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function mapRequestRow(row: typeof requests.$inferSelect) {
  return {
    id: row.id,
    requestNumber: row.requestNumber,
    direction: row.direction as 'وارد' | 'صادر',
    saderNumber: row.saderNumber,
    waredNumber: row.waredNumber,
    requestType: row.requestType,
    title: row.title,
    description: row.description,
    citizenId: row.citizenId,
    citizenName: row.citizenName,
    citizenNationalId: row.citizenNationalId,
    citizenPhone: row.citizenPhone,
    ministryId: row.ministryId,
    ministryName: row.ministryName,
    secretariatId: row.secretariatId,
    status: row.status,
    priority: row.priority,
    assignedToUid: row.assignedToUid,
    assignedToName: row.assignedToName,
    createdByUid: row.createdByUid,
    createdByName: row.createdByName,
    submissionDate: row.submissionDate,
    deadlineDate: row.deadlineDate,
    completionDate: row.completionDate,
    officialResponse: row.officialResponse,
    readyForPrint: row.readyForPrint,
    handwrittenAttachments: Array.isArray(row.handwrittenAttachments) ? row.handwrittenAttachments : [],
    ministryReplyAttachments: Array.isArray(row.ministryReplyAttachments) ? row.ministryReplyAttachments : [],
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function ensurePgBootstrapDefaults(): Promise<void> {
  try {
    const [existingSettings] = await db
      .select()
      .from(officeSettings)
      .where(eq(officeSettings.id, 'main'))
      .limit(1);

    if (!existingSettings) {
      await db
        .insert(officeSettings)
        .values({
          id: 'main',
          officeName: 'مكتب النائب محمد كليب',
          deputyName: 'السيد النائب محمد كليب',
          governorate: 'القاهرة',
          address: '',
          phone: '',
          email: '',
          defaultFooter: 'مكتب النائب محمد كليب لخدمة المواطنين – المراسلات الرسمية',
          backupSchedule: 'daily',
          backupRetentionDays: 30,
          customDistricts: {},
          defaultMinistriesSeeded: true,
        })
        .onConflictDoNothing();
    }

    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(ministries);

    if (count === 0) {
      await seedOfficialMinistriesPg();
    }

    const [{ count: secCount }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(secretariats);

    if (secCount === 0) {
      await db
        .insert(secretariats)
        .values([
          {
            id: 'sec_general',
            code: 'SEC-01',
            name: 'الأمانة العامة للمكتب',
            description: 'الإشراف العام والتنسيق الإداري والبرلماني',
            isActive: true,
          },
          {
            id: 'sec_citizens',
            code: 'SEC-02',
            name: 'أمانة خدمة المواطنين والاستقبال',
            description: 'تسجيل المواطنين واستلام الطلبات والشكاوى',
            isActive: true,
          },
          {
            id: 'sec_ministries',
            code: 'SEC-03',
            name: 'أمانة المتابعة والجهات الحكومية',
            description: 'متابعة المراسلات والردود مع الوزارات والهيئات',
            isActive: true,
          },
          {
            id: 'sec_archive',
            code: 'SEC-04',
            name: 'أمانة الأرشيف والتوثيق والطباعة',
            description: 'حفظ الوثائق والأرشيف الرسمي وإصدار الخطابات',
            isActive: true,
          },
        ])
        .onConflictDoNothing();
    }
  } catch (err) {
    handleDbError('ensurePgBootstrapDefaults', err);
  }
}

export async function seedOfficialMinistriesPg(): Promise<number> {
  try {
    const existingRows = await db.select({ name: ministries.name, code: ministries.code }).from(ministries);
    const nameSet = new Set(existingRows.map((m) => m.name.trim()));
    const codeSet = new Set(existingRows.map((m) => m.code.trim()));
    let added = 0;
    const toInsert: Array<typeof ministries.$inferInsert> = [];

    for (const seed of DEFAULT_EGYPT_MINISTRIES) {
      if (nameSet.has(seed.name.trim())) continue;
      let code = seed.code.trim();
      if (codeSet.has(code)) {
        code = `${code}-${existingRows.length + added + 1}`;
      }
      codeSet.add(code);
      nameSet.add(seed.name.trim());
      toInsert.push({
        id: crypto.randomUUID(),
        name: seed.name.trim(),
        code,
        sector: seed.sector.trim(),
        contactPerson: '',
        phone: '',
        email: '',
        address: 'القاهرة - جمهورية مصر العربية',
        departments: [...seed.departments],
        isActive: true,
        notes: 'جهة رسمية مضافة تلقائياً ضمن قاعدة الوزارات والهيئات المصرية',
      });
      added++;
    }

    if (toInsert.length > 0) {
      await db.insert(ministries).values(toInsert).onConflictDoNothing();
      await db
        .update(officeSettings)
        .set({ defaultMinistriesSeeded: true, updatedAt: new Date() })
        .where(eq(officeSettings.id, 'main'));
    }
    return added;
  } catch (err) {
    handleDbError('seedOfficialMinistriesPg', err);
  }
}

export async function appendAuditPg(params: {
  actorUid: string;
  actorUsername?: string;
  actorName: string;
  action: string;
  module?: string;
  targetType: string;
  targetId: string;
  details: string;
  ipAddress?: string;
  userAgent?: string;
  prevValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
}, options: { required?: boolean; client?: PoolClient } = {}): Promise<void> {
  try {
    await (options.client ? drizzle(options.client) : db).insert(auditLogs).values({
      id: crypto.randomUUID(),
      actorUid: params.actorUid,
      actorUsername: (params.actorUsername || '').slice(0, 80),
      actorName: params.actorName.slice(0, 120),
      action: params.action.slice(0, 120),
      module: (params.module || 'system').slice(0, 60),
      targetType: params.targetType.slice(0, 60),
      targetId: params.targetId.slice(0, 128),
      details: params.details.slice(0, 600),
      ipAddress: (params.ipAddress || '').slice(0, 64),
      userAgent: (params.userAgent || '').slice(0, 240),
      prevValues: params.prevValues ?? null,
      newValues: params.newValues ?? null,
    });
    auditEvents.emit('appended', {
      action: params.action,
      module: params.module || 'system',
      actorName: params.actorName,
      details: params.details.slice(0, 200),
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[POMS-PG] Audit append error:', err);
    if (options.required) throw Object.assign(new Error('تعذّر تسجيل الحركة. حاول مرة أخرى.'), { statusCode: 503 });
  }
}

/** Live feed of new audit entries (the executive dashboard listens through the realtime socket). */
export const auditEvents = new EventEmitter();
auditEvents.setMaxListeners(50);

export async function createSessionPg(params: {
  employeeId: string;
  employeeUid: string;
  rawToken: string;
  ipAddress: string;
  userAgent: string;
  ttlMs: number;
}): Promise<void> {
  try {
    await db.insert(sessions).values({
      id: crypto.randomUUID(),
      tokenHash: hashSessionToken(params.rawToken),
      employeeId: params.employeeId,
      employeeUid: params.employeeUid,
      deviceName: parseDeviceName(params.userAgent),
      userAgent: params.userAgent.slice(0, 240),
      ipAddress: params.ipAddress.slice(0, 64),
      isRevoked: false,
      lastActiveAt: new Date(),
      expiresAt: new Date(Date.now() + params.ttlMs),
    });
  } catch (err) {
    handleDbError('createSessionPg', err);
  }
}

export async function verifySessionAndLoadEmployeePg(rawToken: string) {
  try {
    const tokenHash = hashSessionToken(rawToken);
    const [sess] = await db
      .select()
      .from(sessions)
      .where(and(eq(sessions.tokenHash, tokenHash), eq(sessions.isRevoked, false)))
      .limit(1);

    if (!sess) return null;
    if (sess.expiresAt.getTime() < Date.now()) {
      await db.update(sessions).set({ isRevoked: true }).where(eq(sessions.id, sess.id));
      return null;
    }

    const [empRow] = await db
      .select()
      .from(employees)
      .where(eq(employees.uid, sess.employeeUid))
      .limit(1);

    if (!empRow || empRow.status !== 'active') return null;

    await db
      .update(sessions)
      .set({ lastActiveAt: new Date() })
      .where(eq(sessions.id, sess.id));

    return { session: sess, employee: mapEmployeeRow(empRow) };
  } catch (err) {
    handleDbError('verifySessionAndLoadEmployeePg', err);
  }
}

export async function revokeSessionByTokenPg(rawToken: string): Promise<void> {
  try {
    const tokenHash = hashSessionToken(rawToken);
    await db.update(sessions).set({ isRevoked: true }).where(eq(sessions.tokenHash, tokenHash));
  } catch (err) {
    console.error('[POMS-PG] revokeSessionByTokenPg error:', err);
  }
}

export async function revokeAllUserSessionsPg(employeeUid: string, exceptSessionId?: string): Promise<void> {
  try {
    if (exceptSessionId) {
      await db
        .update(sessions)
        .set({ isRevoked: true })
        .where(and(eq(sessions.employeeUid, employeeUid), sql`${sessions.id} <> ${exceptSessionId}`));
    } else {
      await db.update(sessions).set({ isRevoked: true }).where(eq(sessions.employeeUid, employeeUid));
    }
  } catch (err) {
    handleDbError('revokeAllUserSessionsPg', err);
  }
}

export async function listSessionsPg(employeeUid?: string) {
  try {
    const rows = employeeUid
      ? await db
          .select()
          .from(sessions)
          .where(eq(sessions.employeeUid, employeeUid))
          .orderBy(desc(sessions.lastActiveAt))
          .limit(100)
      : await db.select().from(sessions).orderBy(desc(sessions.lastActiveAt)).limit(200);

    return rows.map((s) => ({
      id: s.id,
      employeeUid: s.employeeUid,
      deviceName: s.deviceName,
      userAgent: s.userAgent,
      ipAddress: s.ipAddress,
      isRevoked: s.isRevoked,
      lastActiveAt: s.lastActiveAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
      createdAt: s.createdAt.toISOString(),
    }));
  } catch (err) {
    handleDbError('listSessionsPg', err);
  }
}

export async function revokeSessionByIdPg(sessionId: string): Promise<boolean> {
  try {
    const updated = await db
      .update(sessions)
      .set({ isRevoked: true })
      .where(eq(sessions.id, sessionId))
      .returning({ id: sessions.id });
    return updated.length > 0;
  } catch (err) {
    handleDbError('revokeSessionByIdPg', err);
  }
}

export async function pushNotificationPg(params: {
  recipientUid: string;
  recipientName: string;
  senderUid: string;
  senderName: string;
  senderJobTitle?: string;
  category: string;
  priority?: string;
  title: string;
  message: string;
  targetSection: string;
  targetRef?: string;
}) {
  try {
    const [row] = await db
      .insert(notifications)
      .values({
        id: crypto.randomUUID(),
        recipientUid: params.recipientUid,
        recipientName: params.recipientName,
        senderUid: params.senderUid,
        senderName: params.senderName,
        senderJobTitle: params.senderJobTitle || '',
        category: params.category,
        priority: params.priority || 'عادي',
        title: params.title.slice(0, 140),
        message: params.message.slice(0, 600),
        targetSection: params.targetSection,
        targetRef: (params.targetRef || '').slice(0, 120),
        isRead: false,
      })
      .returning();
    return {
      ...row,
      readAt: row.readAt ? row.readAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
    };
  } catch (err) {
    console.error('[POMS-PG] pushNotificationPg error:', err);
    return null;
  }
}

export async function notifyAdminsPg(
  actor: { uid: string; fullName: string; jobTitle?: string },
  params: {
    kind: 'edit' | 'delete';
    urgent?: boolean;
    title: string;
    message: string;
    targetSection: string;
    targetRef?: string;
  }
) {
  try {
    const admins = await db
      .select()
      .from(employees)
      .where(and(eq(employees.status, 'active'), eq(employees.role, 'super_admin')));
    for (const admin of admins) {
      if (admin.uid === actor.uid) continue;
      await pushNotificationPg({
        recipientUid: admin.uid,
        recipientName: admin.fullName,
        senderUid: actor.uid,
        senderName: actor.fullName,
        senderJobTitle: actor.jobTitle || '',
        category: params.kind === 'delete' ? 'admin_delete_alert' : 'admin_edit_alert',
        priority: params.kind === 'delete' || params.urgent ? 'طارئ' : 'عاجل',
        title: params.title,
        message: params.message,
        targetSection: params.targetSection,
        targetRef: params.targetRef,
      });
    }
  } catch (err) {
    console.error('[POMS-PG] notifyAdminsPg error:', err);
  }
}

/**
 * Exports all PostgreSQL records to the local Excel & organized office folder mirror
 * without altering PostgreSQL state. Safe to run in background after writes.
 */
export async function syncLocalOfficeMirrorFromPg(): Promise<void> {
  try {
    const [
      empRows,
      citRows,
      citDocRows,
      minRows,
      reqRows,
      reqMinistryRows,
      histRows,
      archRows,
      tplRows,
      printRows,
      notifRows,
      trashRows,
      auditRows,
      settingsRows,
    ] = await Promise.all([
      db.select().from(employees),
      db.select().from(citizens).orderBy(desc(citizens.createdAt)),
      db.select().from(citizenDocs),
      db.select().from(ministries),
      db.select().from(requests).orderBy(desc(requests.createdAt)),
      db.select().from(requestMinistries).orderBy(desc(requestMinistries.createdAt)),
      db.select().from(requestHistory).orderBy(desc(requestHistory.createdAt)),
      db.select().from(archiveDocs).orderBy(desc(archiveDocs.createdAt)),
      db.select().from(letterTemplates).orderBy(desc(letterTemplates.createdAt)),
      db.select().from(printedDocs).orderBy(desc(printedDocs.createdAt)),
      db.select().from(notifications).orderBy(desc(notifications.createdAt)).limit(500),
      db.select().from(trashItems).orderBy(desc(trashItems.deletedAt)),
      db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(500),
      db.select().from(officeSettings).where(eq(officeSettings.id, 'main')).limit(1),
    ]);

    const mainSettings = settingsRows[0];
    const snapshotStore: PomsStore = {
      employees: empRows.map(mapEmployeeRow) as unknown as PomsStore['employees'],
      citizens: citRows.map(mapCitizenRow),
      citizenDocs: citDocRows.map((d) => ({
        ...d,
        docType: d.docType as 'front_id' | 'back_id',
        createdAt: d.createdAt.toISOString(),
      })),
      ministries: minRows.map((m) => ({
        ...m,
        departments: Array.isArray(m.departments) ? m.departments : [],
        createdAt: m.createdAt.toISOString(),
        updatedAt: m.updatedAt.toISOString(),
      })),
      requests: reqRows.map(mapRequestRow) as unknown as PomsStore['requests'],
      requestMinistries: reqMinistryRows.map((r) => ({
        ...r,
        sentAt: r.sentAt ? r.sentAt.toISOString() : null,
        replyAttachments: Array.isArray(r.replyAttachments)
          ? (r.replyAttachments as PomsStore['requestMinistries'][number]['replyAttachments'])
          : [],
        createdAt: r.createdAt.toISOString(),
        updatedAt: r.updatedAt.toISOString(),
      })),
      requestHistory: histRows.map((h) => ({ ...h, createdAt: h.createdAt.toISOString() })),
      archiveDocs: archRows.map((a) => ({
        ...a,
        fileFormat: a.fileFormat as 'pdf' | 'docx' | 'image' | 'video',
        sourceType: a.sourceType as PomsStore['archiveDocs'][number]['sourceType'],
        createdAt: a.createdAt.toISOString(),
      })),
      letterTemplates: tplRows.map((t) => ({
        ...t,
        createdAt: t.createdAt.toISOString(),
        updatedAt: t.updatedAt.toISOString(),
      })),
      printedDocs: printRows.map((p) => ({
        ...p,
        status: p.status as 'pending_print' | 'printed',
        createdAt: p.createdAt.toISOString(),
        updatedAt: p.updatedAt.toISOString(),
      })),
      notifications: notifRows.map((n) => ({
        ...n,
        category: n.category as PomsStore['notifications'][number]['category'],
        priority: n.priority as 'عادي' | 'عاجل' | 'طارئ',
        readAt: n.readAt ? n.readAt.toISOString() : null,
        createdAt: n.createdAt.toISOString(),
      })),
      trashItems: trashRows.map((t) => ({
        ...t,
        entityType: t.entityType as PomsStore['trashItems'][number]['entityType'],
        relatedDocs: Array.isArray(t.relatedDocs) ? (t.relatedDocs as PomsStore['citizenDocs']) : undefined,
        relatedHistory: Array.isArray(t.relatedHistory)
          ? (t.relatedHistory as PomsStore['requestHistory'])
          : undefined,
        relatedArchiveDocs: Array.isArray(t.relatedArchiveDocs)
          ? (t.relatedArchiveDocs as PomsStore['archiveDocs'])
          : undefined,
        deletedAt: t.deletedAt.toISOString(),
      })),
      auditLogs: auditRows.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })),
      officeSettings: mainSettings
        ? {
            officeName: mainSettings.officeName,
            deputyName: mainSettings.deputyName,
            governorate: mainSettings.governorate,
            address: mainSettings.address,
            phone: mainSettings.phone,
            email: mainSettings.email,
            defaultFooter: mainSettings.defaultFooter,
            updatedAt: mainSettings.updatedAt.toISOString(),
          }
        : {
            officeName: 'مكتب النائب محمد كليب',
            deputyName: 'السيد النائب محمد كليب',
            governorate: 'القاهرة',
            updatedAt: new Date().toISOString(),
          },
      customDistricts: (mainSettings?.customDistricts as Record<string, string[]>) || {},
      defaultMinistriesSeeded: true,
    };

    syncAllExcelAndFolders(snapshotStore);
  } catch (err) {
    console.error('[POMS-PG] Mirror sync error:', err);
  }
}

export async function queryPaginatedCitizensPg(params: {
  page: number;
  limit: number;
  search?: string;
  governorate?: string;
  reviewStatus?: string;
}) {
  try {
    const page = Math.max(1, params.page);
    const limit = Math.min(100, Math.max(1, params.limit));
    const offset = (page - 1) * limit;

    const filters = [];
    if (params.search?.trim()) {
      const q = `%${params.search.trim()}%`;
      filters.push(
        or(
          ilike(citizens.fullName, q),
          ilike(citizens.nationalId, q),
          ilike(citizens.phone, q),
          ilike(citizens.registrationNumber, q)
        )
      );
    }
    if (params.governorate?.trim() && params.governorate !== 'الكل') {
      filters.push(eq(citizens.governorate, params.governorate.trim()));
    }
    if (params.reviewStatus?.trim() && params.reviewStatus !== 'الكل') {
      filters.push(eq(citizens.reviewStatus, params.reviewStatus.trim()));
    }

    const whereClause = filters.length > 0 ? and(...filters) : undefined;
    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(citizens)
      .where(whereClause);

    const rows = await db
      .select()
      .from(citizens)
      .where(whereClause)
      .orderBy(desc(citizens.createdAt))
      .limit(limit)
      .offset(offset);

    return {
      items: rows.map(mapCitizenRow),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  } catch (err) {
    handleDbError('queryPaginatedCitizensPg', err);
  }
}

export async function queryPaginatedRequestsPg(params: {
  page: number;
  limit: number;
  search?: string;
  status?: string;
  direction?: string;
  ministryId?: string;
}) {
  try {
    const page = Math.max(1, params.page);
    const limit = Math.min(100, Math.max(1, params.limit));
    const offset = (page - 1) * limit;

    const filters = [];
    if (params.search?.trim()) {
      const q = `%${params.search.trim()}%`;
      filters.push(
        or(
          ilike(requests.requestNumber, q),
          ilike(requests.title, q),
          ilike(requests.citizenName, q),
          ilike(requests.citizenNationalId, q),
          ilike(requests.ministryName, q)
        )
      );
    }
    if (params.status?.trim() && params.status !== 'الكل') {
      filters.push(eq(requests.status, params.status.trim()));
    }
    if (params.direction?.trim() && params.direction !== 'الكل') {
      filters.push(eq(requests.direction, params.direction.trim()));
    }
    if (params.ministryId?.trim() && params.ministryId !== 'الكل') {
      filters.push(eq(requests.ministryId, params.ministryId.trim()));
    }

    const whereClause = filters.length > 0 ? and(...filters) : undefined;
    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(requests)
      .where(whereClause);

    const rows = await db
      .select()
      .from(requests)
      .where(whereClause)
      .orderBy(desc(requests.createdAt))
      .limit(limit)
      .offset(offset);

    return {
      items: rows.map(mapRequestRow),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    };
  } catch (err) {
    handleDbError('queryPaginatedRequestsPg', err);
  }
}

export function createBootstrapAdminValues(params: {
  username: string;
  password: string;
  fullName?: string;
  jobTitle?: string;
  phone?: string;
  firebaseUid?: string | null;
  email?: string | null;
}): typeof employees.$inferInsert {
  const uid = crypto.randomUUID();
  const now = new Date();
  return {
    id: uid,
    uid,
    firebaseUid: params.firebaseUid || null,
    username: params.username.trim().toLowerCase(),
    email: params.email || null,
    passwordHash: hashPassword(params.password),
    fullName: (params.fullName || 'مدير النظام').trim(),
    phone: (params.phone || '').trim(),
    nationalId: '',
    jobTitle: (params.jobTitle || 'مدير مكتب النائب محمد كليب').trim(),
    department: 'الإدارة العليا',
    secretariatId: 'sec_general',
    role: 'super_admin',
    permissions: [...ALL_PERMISSION_KEYS],
    status: 'active',
    notes: '',
    activeSeconds: 0,
    citizensRegisteredCount: 0,
    requestsCreatedCount: 0,
    lettersCreatedCount: 0,
    printsCount: 0,
    completedRequestsCount: 0,
    failedLoginAttempts: 0,
    lastActivityLabel: 'إعداد وتفعيل حساب مدير النظام',
    lastLoginAt: now,
    lastActivityAt: now,
    version: 1,
  };
}

export async function purgeTrashPhysicalFiles(item: typeof trashItems.$inferSelect) {
  if (item.entityType === 'citizen' && Array.isArray(item.relatedDocs)) {
    for (const d of item.relatedDocs as Array<{ relPath?: string }>) {
      removePhysicalFileIfExists(d.relPath);
    }
  } else if (item.entityType === 'request' && Array.isArray(item.relatedArchiveDocs)) {
    for (const a of item.relatedArchiveDocs as Array<{ relFilePath?: string }>) {
      removePhysicalFileIfExists(a.relFilePath);
    }
  } else if (item.entityType === 'archive') {
    const payload = item.payload as { relFilePath?: string };
    removePhysicalFileIfExists(payload?.relFilePath);
  }
}

export function safeResolveOfficeFile(relPath: string): string {
  return resolveInsideOffice(relPath);
}

export { backupRecords, secretariats };
