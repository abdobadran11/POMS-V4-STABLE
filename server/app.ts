import { registerMissionRoutes } from './missions.ts';
import { registerPresenceRoutes } from './presence.ts';
import { registerActivityReportRoutes } from './activityReport.ts';
import { registerMonitorRoutes } from './monitor/routes.ts';
import { activitySummary, recordActivity } from './activity.ts';
import { isIP } from 'node:net';
import express from 'express';
import type http from 'node:http';
import { attachChatRealtime, registerChatRoutes, type ChatContext } from './chat.ts';
import { registerDashboardRoutes } from './dashboard.ts';
import { registerHomeRoutes } from './home.ts';
import { registerDmsRoutes } from './dms/routes.ts';
import { registerSearchRoutes } from './search/routes.ts';
import { registerVoiceRoutes } from './voice/routes.ts';
import { registerNetworkRoutes } from './network/routes.ts';
import { registerSystemRoutes } from './system/routes.ts';
import { registerUiFlagRoutes } from './uiFlags.ts';
import { bindSession, enforceSession, idempotency, loginGate, logLogin, originOf, remoteGuard } from './system/security.ts';
import { versionInfo } from './system/version.ts';
import { compressJsonResponses } from './staticCompress.ts';
import { sanitizeAttachmentForClient, sanitizeRequestForClient } from './sanitize.ts';
import { registerListRoutes } from './lists.ts';
import { registerEformsRoutes } from './eforms.ts';
import { registerC360Routes } from './c360/routes.ts';
import { registerDirectoryRoutes } from './directory/routes.ts';
import { registerSpreadsheetRoutes } from './spreadsheets.ts';
import { registerHealthRoutes } from './directory/health.ts';
import { registerLetterIssues } from './directory/letter-issues.ts';
import { registerPrintRoutes } from './print/routes.ts';
import { registerCorrRoutes } from './directory/corr.ts';
import { kickArchiveStructure, requestStep, resumeCitizenFolder, resumeRequestFile, suspendCitizenFolder, suspendRequestFile, syncCitizen, syncMinistry, registerArchiveStructureRoutes } from './archive/index.ts';
import { archiveRequest, kickRequestArchive, reconcileRequestArchives, requestArchiveStatus, suspendRequestArchive } from './requestArchive.ts';
import { getLanController, tlsDirPath, httpsPortNum, networkInterfacesSafe } from './network/lan.ts';
import { q as dmsQuery, scopeFor as correspondenceScope, docScopeSql as correspondenceScopeSql } from './dms/store.ts';
import { archiveGenerated, letterToDocx } from './dms/auto.ts';
import type { Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { REQUEST_STATUSES, REQUEST_TYPES } from '../src/types/poms.ts';
import {
  accountRecoveryKeys,
  archiveDocs,
  auditLogs,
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
  whatsappGroups,
  whatsappTemplates,
} from '../src/db/schema.ts';
import {
  ALL_PERMISSION_KEYS,
  ROLE_DEFAULT_PERMS,
  assertCanManageTargetUser,
  hasPermission,
  normalizePermissionsList,
  type EmployeeRole,
} from './rbac.ts';
import {
  AppError,
  appendAuditPg,
  backupRecords,
  createBootstrapAdminValues,
  createSessionPg,
  ensurePgBootstrapDefaults,
  getOrCreateRuntimeSecret,
  isDbActive,
  listSessionsPg,
  mapCitizenRow,
  mapEmployeeRow,
  mapRequestRow,
  notifyAdminsPg,
  purgeTrashPhysicalFiles,
  pushNotificationPg,
  queryPaginatedCitizensPg,
  queryPaginatedRequestsPg,
  revokeAllUserSessionsPg,
  revokeSessionByIdPg,
  revokeSessionByTokenPg,
  seedOfficialMinistriesPg,
  syncLocalOfficeMirrorFromPg,
  verifySessionAndLoadEmployeePg,
  hashSessionToken,
} from './pgStore.ts';
import {
  createEncryptedBackup,
  describeKeyStatus,
  getBackupAbsolutePath,
  listBackupsPg,
  previewRestore,
  restoreFromEncryptedBackup,
  verifyBackupIntegrity,
} from './backupService.ts';
import { RestoreNeedsAcceptance } from './backupCore.ts';
import {
  OFFICE_BASE_DIR,
  buildFolderTree,
  buildOfficeZipBuffer,
  buildProjectSourceZipBuffer,
  computeStorageStats,
  hashPassword,
  removePhysicalFileIfExists,
  resolveInsideOffice,
  saveArchiveBinaryFile,
  saveCitizenIdCardFile,
  saveLegacyArchiveBinaryFile,
  verifyPassword,
  type StoredArchiveDoc,
  type StoredCitizen,
  type StoredCitizenDoc,
  type StoredEmployee,
  type StoredLetterTemplate,
  type StoredMinistry,
  type StoredPrintedDoc,
  type StoredRequest,
  type StoredRequestAttachment,
  type StoredRequestHistory,
  type TrashEntityType,
} from './storage.ts';

const PORT = Number(process.env.PORT) || 3000;
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const SESSION_COOKIE_NAME = 'poms_session';
const LOCKOUT_MAX_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

export type ActiveEmployee = ReturnType<typeof mapEmployeeRow>;

interface AuthedRequest extends Request {
  employee?: ActiveEmployee;
  sessionId?: string;
  rawToken?: string;
}

const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const recoveryAttempts = new Map<string, { count: number; resetAt: number }>();

// Recovery keys: 24 symbols from an alphabet without look-alike characters (~120 bits), shown as XXXX-XXXX-...
const RECOVERY_KEY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function generateRecoveryKey(): string {
  const bytes = crypto.randomBytes(24);
  const chars = Array.from(bytes, (b) => RECOVERY_KEY_ALPHABET[b % RECOVERY_KEY_ALPHABET.length]);
  return chars.join('').match(/.{4}/g)!.join('-');
}

function normalizeRecoveryKey(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}
const publicActionAttempts = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(
  bucketMap: Map<string, { count: number; resetAt: number }>,
  key: string,
  maxAttempts: number,
  windowMs = 15 * 60 * 1000
): boolean {
  const now = Date.now();
  const entry = bucketMap.get(key);
  if (!entry || now > entry.resetAt) {
    bucketMap.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxAttempts) {
    return false;
  }
  entry.count += 1;
  return true;
}

function getSessionSecret(): string {
  return getOrCreateRuntimeSecret('.session_secret', process.env.SESSION_SECRET);
}

function safeEqualSecret(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a, 'utf-8').digest();
  const hb = crypto.createHash('sha256').update(b, 'utf-8').digest();
  return crypto.timingSafeEqual(ha, hb);
}

function signAuthToken(uid: string, jti: string): string {
  const payload = Buffer.from(
    JSON.stringify({ uid, jti, exp: Date.now() + TOKEN_TTL_MS }),
    'utf-8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyAuthToken(token: string): { uid: string; jti: string } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      uid: string;
      jti?: string;
      exp: number;
    };
    if (!parsed.uid || Date.now() > parsed.exp) return null;
    return { uid: parsed.uid, jti: parsed.jti || '' };
  } catch {
    return null;
  }
}

function isHttpsRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return req.secure || (process.env.POMS_TRUST_TUNNEL === 'true' &&
    LOOPBACK_ADDRESSES.has(req.socket.remoteAddress || '') && proto === 'https');
}

function parseCookies(req: Request): Record<string, string> {
  const raw = req.headers.cookie;
  const result: Record<string, string> = Object.create(null);
  if (!raw) return result;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const maxAge = Math.floor(TOKEN_TTL_MS / 1000);
  const base = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAge}; HttpOnly`;
  if (isHttpsRequest(req)) {
    res.setHeader('Set-Cookie', `${base}; Secure; SameSite=None; Partitioned`);
  } else {
    res.setHeader('Set-Cookie', `${base}; SameSite=Lax`);
  }
}

function clearSessionCookie(req: Request, res: Response): void {
  const base = `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly`;
  if (isHttpsRequest(req)) {
    res.setHeader('Set-Cookie', `${base}; Secure; SameSite=None; Partitioned`);
  } else {
    res.setHeader('Set-Cookie', `${base}; SameSite=Lax`);
  }
}

function getAllowedCorsOrigins(req: Request): Set<string> {
  const allowed = new Set<string>([
    'capacitor://localhost',
    'http://localhost',
    'https://localhost',
    `http://localhost:${PORT}`,
    `http://127.0.0.1:${PORT}`,
  ]);
  const envOrigins = (process.env.CORS_ALLOWED_ORIGINS || '').split(',');
  for (const o of envOrigins) {
    const trimmed = o.trim();
    if (trimmed) allowed.add(trimmed);
  }
  if (process.env.APP_URL && process.env.APP_URL.startsWith('http')) {
    try {
      allowed.add(new URL(process.env.APP_URL).origin);
    } catch {
      // ignore invalid APP_URL
    }
  }
  // Same-origin requests carry an Origin header on POST/PUT/DELETE. Trust the request's own Host only when it
  // cannot be an attacker-controlled DNS name (DNS rebinding): an IP literal (LAN access), localhost, or a
  // Cloudflare quick-tunnel host. The permanent tunnel hostname is covered by APP_URL above.
  const host = String(req.headers.host || '').trim().toLowerCase();
  const hostname = host.replace(/:\d+$/, '');
  const isIpLiteral = /^\d{1,3}(\.\d{1,3}){3}$/.test(hostname) || /^\[[0-9a-f:.]+\]$/.test(hostname);
  // *.ts.net (Tailscale MagicDNS) is trusted only when the request really arrived through our own `tailscale serve` proxy (loopback socket + its identity header)
  const viaTailscale = hostname.endsWith('.ts.net') && originOf(req) === 'remote';
  if (host && (isIpLiteral || hostname === 'localhost' || hostname.endsWith('.trycloudflare.com') || viaTailscale)) {
    allowed.add(`http://${host}`);
    allowed.add(`https://${host}`);
  }
  return allowed;
}

function verifyCookieCsrf(req: Request): boolean {
  if (req.headers['x-requested-with'] !== 'XMLHttpRequest') {
    return false;
  }
  const origin = req.headers.origin;
  if (origin) {
    const allowed = getAllowedCorsOrigins(req);
    if (!allowed.has(origin)) {
      return false;
    }
  }
  return true;
}

function sanitizeImportRow(raw: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = Object.create(null);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    out[k] = v;
  }
  return out;
}

function sanitizeEmployee(emp: ActiveEmployee) {
  const { passwordHash: _ignored, failedLoginAttempts: _f, ...safe } = emp;
  return safe;
}

function sanitizeDirectoryEmployee(emp: ActiveEmployee) {
  return {
    id: emp.id,
    uid: emp.uid,
    username: emp.username,
    fullName: emp.fullName,
    phone: '',
    nationalId: '',
    email: '',
    jobTitle: emp.jobTitle,
    department: emp.department,
    secretariatId: emp.secretariatId || '',
    role: emp.role,
    permissions: [],
    status: emp.status,
    activeSeconds: 0,
    citizensRegisteredCount: 0,
    requestsCreatedCount: 0,
    lettersCreatedCount: 0,
    printsCount: 0,
    completedRequestsCount: 0,
    createdAt: emp.createdAt,
    updatedAt: emp.updatedAt,
  };
}

const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function getClientIp(req: Request): string {
  const socketIp = req.socket.remoteAddress || req.ip || 'unknown';
  // The internet tunnel (cloudflared) runs on this machine, so its requests arrive from loopback;
  // only then is its CF-Connecting-IP header trusted to identify the real visitor.
  const tunnelIp = String(req.headers['cf-connecting-ip'] || '').trim();
  if (process.env.POMS_TRUST_TUNNEL === 'true' && LOOPBACK_ADDRESSES.has(socketIp) && isIP(tunnelIp)) {
    return tunnelIp;
  }
  return socketIp;
}

function getUserAgent(req: Request): string {
  return String(req.headers['user-agent'] || '').slice(0, 240);
}

interface IncomingAttachmentPayload {
  fileName?: string;
  mimeType?: string;
  dataUrl?: string;
}

async function attachRequestDocumentsPg(params: {
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0];
  emp: ActiveEmployee;
  reqRecord: {
    id: string;
    requestNumber: string;
    requestType: string;
    citizenId: string;
    citizenName: string;
    ministryId: string;
    ministryName: string;
    submissionDate: string;
  };
  kind: 'handwritten_request' | 'ministry_reply';
  rawItems: unknown;
  historyId?: string;
}): Promise<StoredRequestAttachment[]> {
  if (!Array.isArray(params.rawItems) || params.rawItems.length === 0) return [];
  const items = (params.rawItems as IncomingAttachmentPayload[]).slice(0, 10);
  const nowIso = new Date().toISOString();
  const monthFolder =
    params.reqRecord.submissionDate && params.reqRecord.submissionDate.length >= 7
      ? params.reqRecord.submissionDate.slice(0, 7)
      : nowIso.slice(0, 7);
  const ministryName = params.reqRecord.ministryName?.trim() || 'عام';
  const requestType = params.reqRecord.requestType || 'طلب';

  const prepared: Array<{
    fileName: string;
    mimeType: string;
    fileFormat: 'image' | 'pdf';
    dataUrl: string;
  }> = [];

  for (const item of items) {
    if (!item || typeof item.dataUrl !== 'string' || !item.dataUrl.trim()) continue;
    const match = /^data:([a-zA-Z0-9.+/-]+);base64,/.exec(item.dataUrl.trim());
    if (!match) {
      throw new AppError('صيغة المرفق غير صالحة.', 400);
    }
    const detectedMime = match[1].toLowerCase();
    const isPdf = detectedMime === 'application/pdf';
    const isImage = /^image\/(jpeg|jpg|png|webp)$/.test(detectedMime);
    if (!isPdf && !isImage) {
      throw new AppError('يُسمح فقط بإرفاق صور (JPG/PNG/WEBP) أو ملفات PDF.', 400);
    }
    const rawName = String(item.fileName || (isPdf ? 'مرفق.pdf' : 'صورة.jpg')).trim();
    const prefix = params.kind === 'handwritten_request' ? 'طلب_يدوي_' : 'رد_الوزارة_';
    const prefixedName = rawName.startsWith(prefix) ? rawName : `${prefix}${rawName}`;
    prepared.push({
      fileName: prefixedName,
      mimeType: detectedMime,
      fileFormat: isPdf ? 'pdf' : 'image',
      dataUrl: item.dataUrl,
    });
  }

  const created: StoredRequestAttachment[] = [];
  for (const p of prepared) {
    const { archivePath, relFilePath, savedFileName, fileSizeBytes } = saveArchiveBinaryFile({
      ministryName,
      requestType,
      monthFolder,
      requestNumber: params.reqRecord.requestNumber,
      fileName: p.fileName,
      dataUrl: p.dataUrl,
    });

    const archiveDocId = crypto.randomUUID();
    await params.tx.insert(archiveDocs).values({
      id: archiveDocId,
      archivePath,
      relFilePath,
      monthFolder,
      requestType,
      ministryId: params.reqRecord.ministryId || '',
      ministryName,
      requestId: params.reqRecord.id,
      requestNumber: params.reqRecord.requestNumber,
      citizenId: params.reqRecord.citizenId,
      citizenName: params.reqRecord.citizenName,
      fileName: savedFileName,
      fileFormat: p.fileFormat,
      mimeType: p.mimeType,
      fileSize: fileSizeBytes,
      uploadedByUid: params.emp.uid,
      uploadedByName: params.emp.fullName,
      notes:
        params.kind === 'handwritten_request'
          ? `صورة الطلب المكتوب بخط اليد (${params.reqRecord.requestNumber})`
          : `نسخة خطاب / رد الوزارة الرسمي (${params.reqRecord.requestNumber})`,
      sourceType: params.kind,
    });

    created.push({
      id: crypto.randomUUID(),
      requestId: params.reqRecord.id,
      kind: params.kind,
      fileName: savedFileName,
      fileFormat: p.fileFormat,
      mimeType: p.mimeType,
      fileSize: fileSizeBytes,
      archiveDocId,
      archivePath,
      relFilePath,
      historyId: params.historyId,
      uploadedByUid: params.emp.uid,
      uploadedByName: params.emp.fullName,
      createdAt: nowIso,
    });
  }

  return created;
}

const LoginBodySchema = z.object({
  username: z.string().trim().min(1).max(80),
  password: z.string().min(1).max(200),
  totp: z.string().trim().max(30).optional(),
});

const SetupAdminSchema = z.object({
  username: z
    .string()
    .trim()
    .min(2)
    .max(60)
    .refine((v) => !/[\s\\/:*?"<>|]/.test(v), 'اسم المستخدم لا يجب أن يحتوي على مسافات أو رموز محظورة.'),
  password: z.string().min(6).max(200),
  fullName: z.string().trim().min(2).max(120).optional(),
  jobTitle: z.string().trim().max(120).optional(),
  phone: z.string().trim().max(30).optional(),
});

// Registration numbers must never repeat, even after deletions and restores, and two desks working at the same instant must not draw the same number.
// Both used to fail: citizens drew MAX(seq)+1 (a second desk drew the same number and failed on the unique key), requests drew count(*)+1 (after ANY deletion the next number clashed with a live one, every time).
// Now one transaction-scoped advisory lock serialises the draw (released by commit or rollback, blocks nothing else), and the draw looks above the live rows AND the rows waiting in the trash, so a restore can never clash with a number issued meanwhile.
type Tx = { execute: typeof db.execute };
const nextCitizenSeq = async (tx: Tx): Promise<number> => {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('poms.citizens.seq'))`);
  const r = await tx.execute(sql`SELECT GREATEST(
    COALESCE((SELECT MAX(seq_number) FROM citizens), 0),
    COALESCE((SELECT MAX(CASE WHEN payload->>'seqNumber' ~ '^[0-9]+$' THEN (payload->>'seqNumber')::int END) FROM trash_items WHERE entity_type = 'citizen'), 0))::int AS n`);
  return Number((r.rows[0] as { n: number }).n) + 1;
};
const nextRequestSeq = async (tx: Tx, year: number): Promise<number> => {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('poms.requests.seq'))`);
  const like = `REQ-${year}-%`;
  const r = await tx.execute(sql`SELECT GREATEST(
    COALESCE((SELECT MAX(CAST(substring(request_number from '[0-9]+$') AS int)) FROM requests WHERE request_number LIKE ${like}), 0),
    COALESCE((SELECT MAX(CAST(substring(payload->>'requestNumber' from '[0-9]+$') AS int)) FROM trash_items WHERE entity_type = 'request' AND payload->>'requestNumber' LIKE ${like}), 0))::int AS n`);
  return Number((r.rows[0] as { n: number }).n) + 1;
};

const CitizenCreateSchema = z.object({
  fullName: z.string().trim().min(3).max(120),
  age: z.coerce.number().int().min(15).max(115).default(30),
  nationalId: z.string().trim().regex(/^[0-9]{14}$/, 'الرقم القومي يجب أن يتكون من 14 رقماً.'),
  phone: z.string().trim().regex(/^[0-9]{11}$/, 'رقم الهاتف يجب أن يتكون من 11 رقماً.'),
  whatsapp: z.string().trim().max(20).optional(),
  governorate: z.string().trim().min(1).max(80).default('القاهرة'),
  center: z.string().trim().max(80).default('غير محدد'),
  village: z.string().trim().max(80).optional(),
  detailedAddress: z.string().trim().max(300).default('غير محدد'),
  reviewStatus: z.string().trim().max(60).optional(),
  registrationSource: z.enum(['بوابة المواطن', 'استقبال المكتب', 'استيراد']).optional(),
  reviewNotes: z.string().trim().max(1000).optional(),
  frontIdDataUrl: z.string().optional(),
  backIdDataUrl: z.string().optional(),
});

const WHATSAPP_GROUP_REQUEST_TYPES = new Set<string>(REQUEST_TYPES);
const WHATSAPP_GROUP_TYPES = [
  'ministry',
  'authority',
  'governorate',
  'directorate',
  'deputies',
  'internal',
  'followup',
  'custom',
  'request_type',
  'default',
] as const;
const WHATSAPP_TEMPLATE_TYPES = [
  'follow_up',
  'new_request',
  'urgent',
  'outgoing_letter',
  'status_inquiry',
  'citizen_reply',
  'missing_docs',
  'custom',
] as const;

/**
 * Only official WhatsApp links are accepted: group invites (https://chat.whatsapp.com/<code>) and,
 * for a ministry contact person, https://wa.me/<number>. No credentials, ports, or other hosts.
 */
function isOfficialWhatsAppLink(value: string): boolean {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return false;
  const host = u.hostname.toLowerCase();
  if (host === 'chat.whatsapp.com') return /^\/(invite\/)?[A-Za-z0-9]{10,40}\/?$/.test(u.pathname);
  if (host === 'wa.me') return /^\/\d{8,15}\/?$/.test(u.pathname);
  return false;
}

const WhatsAppGroupSchema = z.object({
  name: z.string().trim().min(2, 'اسم المجموعة مطلوب.').max(120),
  groupType: z.enum(WHATSAPP_GROUP_TYPES).default('ministry'),
  ministryId: z.string().trim().max(80).nullable().optional(),
  entityName: z.string().trim().max(160).optional().default(''),
  purpose: z.string().trim().max(120).optional().default(''),
  requestType: z.string().trim().max(60).optional().default(''),
  description: z.string().trim().max(1000).optional().default(''),
  inviteUrl: z
    .string()
    .trim()
    .max(300)
    .refine(isOfficialWhatsAppLink, 'رابط المجموعة غير صالح. استخدم رابط دعوة واتساب الرسمي مثل https://chat.whatsapp.com/XXXXXXXXXX'),
  isActive: z.boolean().optional().default(true),
  isDefault: z.boolean().optional().default(false),
  notes: z.string().trim().max(1000).optional().default(''),
});

const WhatsAppTemplateSchema = z.object({
  name: z.string().trim().min(2, 'اسم القالب مطلوب.').max(120),
  templateType: z.enum(WHATSAPP_TEMPLATE_TYPES).default('custom'),
  body: z.string().trim().min(5, 'نص القالب مطلوب.').max(4000),
  isActive: z.boolean().optional().default(true),
});

const WhatsAppEventSchema = z.object({
  action: z.enum(['open', 'copy']),
  groupId: z.string().trim().max(80).optional(),
  requestId: z.string().trim().max(80).optional(),
  ministryId: z.string().trim().max(80).optional(),
  templateId: z.string().trim().max(80).optional(),
  context: z.string().trim().max(60).optional(),
});

function mapWhatsAppGroupRow(row: typeof whatsappGroups.$inferSelect, canOpen = true) {
  return {
    ...row,
    // Invite links are only handed to staff allowed to open groups.
    inviteUrl: canOpen ? row.inviteUrl : '',
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapWhatsAppTemplateRow(row: typeof whatsappTemplates.$inferSelect) {
  return { ...row, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}

export function createPomsApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);

  // Security headers & HTTPS enforcement
  app.use((req, res, next) => {
    if (
      process.env.FORCE_HTTPS === 'true' &&
      !isHttpsRequest(req) &&
      req.hostname !== 'localhost' &&
      req.hostname !== '127.0.0.1'
    ) {
      res.redirect(301, `https://${req.headers.host}${req.originalUrl}`);
      return;
    }

    const origin = req.headers.origin;
    if (origin) {
      const allowed = getAllowedCorsOrigins(req);
      if (allowed.has(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, Idempotency-Key');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      } else if (req.originalUrl.startsWith('/api/')) {
        res.status(403).json({ error: 'مصدر الطلب (CORS Origin) غير مصرح به.' });
        return;
      }
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(self)');
    if (isHttpsRequest(req)) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });

  app.use('/api', compressJsonResponses()); // Brotli/gzip for big JSON answers (the data request is several MB with thousands of records)
  app.use(express.json({ limit: '30mb' }));
  // remote access: everything arriving through the remote proxy is refused while it is switched off; mutating retries carrying an Idempotency-Key run once
  app.use(remoteGuard());
  app.use(idempotency());

  const asyncHandler =
    (fn: (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void>) =>
    (req: AuthedRequest, res: Response, next: NextFunction) => {
      Promise.resolve(fn(req, res, next)).catch(next);
    };

  const requireAuth = asyncHandler(async (req, res, next) => {
    if (!isDbActive()) {
      res.status(503).json({ error: 'قاعدة البيانات غير مهيأة.' });
      return;
    }
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'يرجى تسجيل الدخول أولاً.' });
      return;
    }
    const token = header.slice('Bearer '.length).trim();
    const verified = verifyAuthToken(token);
    if (!verified) {
      res.status(401).json({ error: 'انتهت صلاحية الجلسة. يرجى تسجيل الدخول مجدداً.' });
      return;
    }
    const sessionData = await verifySessionAndLoadEmployeePg(token);
    if (!sessionData) {
      res.status(401).json({ error: 'تم إنهاء هذه الجلسة أو تعطيل الحساب. يرجى إعادة تسجيل الدخول.' });
      return;
    }
    const gate = await enforceSession(req, sessionData.session.id, sessionData.employee as any);
    if (!gate.ok) {
      res.status(gate.status).json({ error: gate.error });
      return;
    }
    req.employee = sessionData.employee;
    req.sessionId = sessionData.session.id;
    req.rawToken = token;
    next();
  });

  function requirePerm(perm: string) {
    return (req: AuthedRequest, res: Response, next: NextFunction) => {
      if (!req.employee || !hasPermission(req.employee, perm)) {
        res.status(403).json({ error: 'لا تملك صلاحية تنفيذ هذا الإجراء.' });
        return;
      }
      next();
    };
  }

  function requireAnyPerm(perms: string[]) {
    return (req: AuthedRequest, res: Response, next: NextFunction) => {
      if (!req.employee || !perms.some((p) => hasPermission(req.employee!, p))) {
        res.status(403).json({ error: 'لا تملك صلاحية تنفيذ هذا الإجراء.' });
        return;
      }
      next();
    };
  }

  function requireSuperAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
    if (!req.employee || req.employee.role !== 'super_admin') {
      res.status(403).json({ error: 'هذا الإجراء متاح لمدير النظام فقط.' });
      return;
    }
    next();
  }

  const issueEmployeeSession = async (req: Request, res: Response, emp: ActiveEmployee) => {
    const jti = crypto.randomUUID();
    const token = signAuthToken(emp.uid, jti);
    await createSessionPg({
      employeeId: emp.id,
      employeeUid: emp.uid,
      rawToken: token,
      ipAddress: getClientIp(req),
      userAgent: getUserAgent(req),
      ttlMs: TOKEN_TTL_MS,
    });
    setSessionCookie(req, res, token);
    return token;
  };

  // --- Health & Auth Routes ---
  app.get(
    '/api/health',
    asyncHandler(async (_req, res) => {
      if (!isDbActive()) {
        res.status(503).json({
          status: 'error',
          version: versionInfo().version,
          database: 'unconfigured',
        });
        return;
      }

      try {
        await db.execute(sql`SELECT 1`);
        res.status(200).json({
          status: 'ok',
          version: versionInfo().version,
          database: 'postgresql',
        });
        return;
      } catch {
        res.status(503).json({
          status: 'error',
          version: versionInfo().version,
          database: 'unavailable',
        });
        return;
      }
    })
  );

  app.get(
    '/api/auth/bootstrap-status',
    asyncHandler(async (_req, res) => {
      await ensurePgBootstrapDefaults();
      const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(employees);
      const envPasscodeSet = Boolean(process.env.ADMIN_PASSCODE?.trim());
      res.json({
        needsSetup: count === 0 && !envPasscodeSet,
        envPasscodeActive: count === 0 && envPasscodeSet,
      });
    })
  );

  app.post(
    '/api/auth/setup-admin',
    asyncHandler(async (req, res) => {
      // Installed servers create the first administrator only from the server machine itself, so nobody on the
      // network (or through the internet tunnel, which is refused until an admin exists) can claim the account first.
      if (
        process.env.POMS_SETUP_LOCAL_ONLY === 'true' &&
        (!LOOPBACK_ADDRESSES.has(req.socket.remoteAddress || '') || req.headers['cf-connecting-ip'])
      ) {
        res.status(403).json({
          error: 'لأمان النظام، يتم إنشاء حساب مدير النظام من جهاز الخادم نفسه عبر http://localhost:3000',
        });
        return;
      }
      await ensurePgBootstrapDefaults();
      const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(employees);
      if (count > 0 || process.env.ADMIN_PASSCODE?.trim()) {
        res.status(409).json({ error: 'تم إعداد حساب مدير النظام مسبقاً.' });
        return;
      }
      const parsed = SetupAdminSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات الإعداد غير صالحة.' });
        return;
      }
      const adminVals = createBootstrapAdminValues({
        username: parsed.data.username,
        password: parsed.data.password,
        fullName: parsed.data.fullName,
        jobTitle: parsed.data.jobTitle,
        phone: parsed.data.phone,
      });
      const [inserted] = await db.insert(employees).values(adminVals).returning();
      const emp = mapEmployeeRow(inserted);

      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'إعداد مدير النظام الأول',
        module: 'auth',
        targetType: 'employee',
        targetId: emp.uid,
        details: `إنشاء حساب ${emp.username}`,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });

      const token = await issueEmployeeSession(req, res, emp);
      void syncLocalOfficeMirrorFromPg();
      res.json({ token, employee: sanitizeEmployee(emp) });
    })
  );

  app.post(
    '/api/auth/login',
    asyncHandler(async (req, res) => {
      const ip = getClientIp(req);
      if (!checkRateLimit(loginAttempts, ip, Number(process.env.POMS_LOGIN_RATE_MAX) || 20)) {
        res.status(429).json({ error: 'تم تجاوز الحد المسموح من محاولات الدخول. يرجى الانتظار 15 دقيقة.' });
        return;
      }
      const parsed = LoginBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'يرجى إدخال اسم المستخدم وكلمة المرور.' });
        return;
      }
      await ensurePgBootstrapDefaults();

      const cleanUser = parsed.data.username.toLowerCase();
      const password = parsed.data.password;
      const envPasscode = process.env.ADMIN_PASSCODE?.trim();

      let [empRow] = await db.select().from(employees).where(eq(employees.username, cleanUser)).limit(1);

      if (envPasscode && cleanUser === 'admin' && safeEqualSecret(password, envPasscode)) {
        if (!empRow) {
          const [inserted] = await db
            .insert(employees)
            .values(
              createBootstrapAdminValues({
                username: 'admin',
                password: envPasscode,
                fullName: 'مدير النظام',
              })
            )
            .returning();
          empRow = inserted;
        }
      } else {
        if (!empRow) {
          await logLogin(req, { username: cleanUser, result: 'unknown_user' });
          res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة.' });
          return;
        }
        if (empRow.lockedUntil && empRow.lockedUntil.getTime() > Date.now()) {
          await logLogin(req, { username: cleanUser, employeeId: empRow.id, result: 'locked' });
          res.status(423).json({ error: 'تم قفل الحساب مؤقتاً بسبب محاولات دخول فاشلة متكررة. حاول بعد 15 دقيقة.' });
          return;
        }
        if (!verifyPassword(password, empRow.passwordHash)) {
          const nextAttempts = (empRow.failedLoginAttempts || 0) + 1;
          const lockedUntil = nextAttempts >= LOCKOUT_MAX_ATTEMPTS ? new Date(Date.now() + LOCKOUT_DURATION_MS) : null;
          await db
            .update(employees)
            .set({ failedLoginAttempts: nextAttempts, lockedUntil, updatedAt: new Date() })
            .where(eq(employees.id, empRow.id));
          await appendAuditPg({
            actorUid: empRow.uid,
            actorUsername: empRow.username,
            actorName: empRow.fullName,
            action: 'محاولة تسجيل دخول فاشلة',
            module: 'auth',
            targetType: 'session',
            targetId: empRow.uid,
            details: `محاولة فاشلة رقم ${nextAttempts}`,
            ipAddress: ip,
            userAgent: getUserAgent(req),
          });
          await logLogin(req, { username: cleanUser, employeeId: empRow.id, result: 'bad_password', detail: `محاولة ${nextAttempts}` });
          res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة.' });
          return;
        }
      }

      if (empRow.status !== 'active') {
        res.status(403).json({ error: 'تم تعطيل أو إيقاف هذا الحساب. يرجى التواصل مع مدير النظام.' });
        return;
      }

      // device identity, remote-access rules and the second factor (remote logins) are decided on the server before any session exists
      const gate = await loginGate(req, res, mapEmployeeRow(empRow) as any, parsed.data.totp);
      if (!gate.ok) {
        res.status(gate.status ?? 403).json({ error: gate.error, code: gate.code });
        return;
      }

      const now = new Date();
      // Transparently upgrade legacy V3 password hash to scrypt N=32768
      const upgradedHash = !empRow.passwordHash.startsWith('v2$scrypt$')
        ? hashPassword(password)
        : empRow.passwordHash;

      const [updatedRow] = await db
        .update(employees)
        .set({
          passwordHash: upgradedHash,
          failedLoginAttempts: 0,
          lockedUntil: null,
          lastLoginAt: now,
          lastActivityAt: now,
          lastActivityLabel: 'تسجيل دخول إلى النظام',
          updatedAt: now,
        })
        .where(eq(employees.id, empRow.id))
        .returning();

      const emp = mapEmployeeRow(updatedRow);
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'تسجيل دخول',
        module: 'auth',
        targetType: 'session',
        targetId: emp.uid,
        details: `دخول الموظف (${emp.username})`,
        ipAddress: ip,
        userAgent: getUserAgent(req),
      });

      const token = await issueEmployeeSession(req, res, emp);
      await bindSession(hashSessionToken(token), gate.ctx!);
      res.json({ token, employee: sanitizeEmployee(emp) });
    })
  );

  app.post(
    '/api/auth/session',
    asyncHandler(async (req, res) => {
      if (!verifyCookieCsrf(req)) {
        res.status(403).json({ error: 'طلب غير مصرح به.' });
        return;
      }
      const cookies = parseCookies(req);
      const cookieToken = cookies[SESSION_COOKIE_NAME];
      if (!cookieToken || !verifyAuthToken(cookieToken)) {
        if (cookieToken) clearSessionCookie(req, res);
        res.json({ authenticated: false, token: null, employee: null });
        return;
      }
      const sessionData = await verifySessionAndLoadEmployeePg(cookieToken);
      if (!sessionData) {
        clearSessionCookie(req, res);
        res.json({ authenticated: false, token: null, employee: null });
        return;
      }
      res.json({
        authenticated: true,
        token: cookieToken,
        employee: sanitizeEmployee(sessionData.employee),
      });
    })
  );

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    res.json({ employee: sanitizeEmployee(req.employee!) });
  });

  app.post(
    '/api/auth/heartbeat',
    requireAuth,
    asyncHandler(async (req, res) => {
      const body = req.body ?? {};
      // Old clients may still send an empty heartbeat; never credit it as active time.
      if (Object.keys(body).length === 0) {
        res.json({ activeSeconds: req.employee!.activeSeconds, activity: await activitySummary(req.employee!.uid) });
        return;
      }
      const pulse = z.object({ tab: z.string().regex(/^[A-Za-z0-9_-]{16,80}$/), seq: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
        visible: z.boolean(), interacted: z.boolean(), continuous: z.boolean() }).strict().safeParse(body);
      if (!pulse.success) { res.status(400).json({ error: 'بيانات نشاط غير صالحة.' }); return; }
      const { tab, ...sample } = pulse.data;
      const activity = await recordActivity(req.employee!.uid, req.sessionId!, tab, sample);
      res.json({ activeSeconds: req.employee!.activeSeconds, activity });
    })
  );

  app.get('/api/auth/activity', requireAuth, asyncHandler(async (req, res) => {
    res.json(await activitySummary(req.employee!.uid));
  }));

  app.post(
    '/api/auth/logout',
    asyncHandler(async (req, res) => {
      const header = req.headers.authorization;
      const cookies = parseCookies(req);
      const rawToken =
        header && header.startsWith('Bearer ')
          ? header.slice('Bearer '.length).trim()
          : verifyCookieCsrf(req)
            ? cookies[SESSION_COOKIE_NAME]
            : undefined;
      if (rawToken) {
        const verified = verifyAuthToken(rawToken);
        await revokeSessionByTokenPg(rawToken);
        if (verified) {
          const [emp] = await db.select().from(employees).where(eq(employees.uid, verified.uid)).limit(1);
          if (emp) {
            await appendAuditPg({
              actorUid: emp.uid,
              actorUsername: emp.username,
              actorName: emp.fullName,
              action: 'تسجيل خروج',
              module: 'auth',
              targetType: 'session',
              targetId: emp.uid,
              details: 'إنهاء الجلسة وتسجيل الخروج',
              ipAddress: getClientIp(req),
              userAgent: getUserAgent(req),
            });
          }
        }
      }
      clearSessionCookie(req, res);
      res.json({ ok: true });
    })
  );

  // --- Active Sessions Management & Revocation ---
  app.get(
    '/api/sessions',
    requireAuth,
    asyncHandler(async (req, res) => {
      const isSuperAdmin = req.employee!.role === 'super_admin';
      const targetUid = isSuperAdmin && typeof req.query.employeeUid === 'string'
        ? req.query.employeeUid
        : isSuperAdmin && req.query.all === '1'
          ? undefined
          : req.employee!.uid;
      const list = await listSessionsPg(targetUid);
      res.json({ sessions: list, currentSessionId: req.sessionId });
    })
  );

  // --- Forgot password ---
  // Employees ask the super admin to reset their password (no account details are revealed to the caller).
  app.post(
    '/api/auth/forgot-password',
    asyncHandler(async (req, res) => {
      const ip = getClientIp(req);
      const username = String(req.body?.username || '').trim().toLowerCase().slice(0, 60);
      const genericReply = {
        ok: true,
        message: 'إذا كان اسم المستخدم مسجلاً، فقد تم إبلاغ مدير النظام لإعادة تعيين كلمة المرور. تواصل معه لاستلام كلمة المرور الجديدة.',
      };
      if (!checkRateLimit(recoveryAttempts, `forgot_ip_${ip}`, 5)) {
        res.status(429).json({ error: 'تم تجاوز الحد المسموح من الطلبات. يرجى المحاولة بعد 15 دقيقة.' });
        return;
      }
      if (!username) {
        res.status(400).json({ error: 'يرجى إدخال اسم المستخدم.' });
        return;
      }
      if (!checkRateLimit(recoveryAttempts, `forgot_user_${username}`, 3, 60 * 60 * 1000)) {
        res.json(genericReply);
        return;
      }
      await ensurePgBootstrapDefaults();
      const [target] = await db.select().from(employees).where(eq(employees.username, username)).limit(1);
      if (target && target.status === 'active') {
        const admins = await db
          .select()
          .from(employees)
          .where(and(eq(employees.status, 'active'), eq(employees.role, 'super_admin')));
        for (const admin of admins) {
          if (admin.uid === target.uid) continue;
          await pushNotificationPg({
            recipientUid: admin.uid,
            recipientName: admin.fullName,
            senderUid: target.uid,
            senderName: target.fullName,
            senderJobTitle: target.jobTitle,
            category: 'admin_edit_alert',
            priority: 'عاجل',
            title: `طلب إعادة تعيين كلمة المرور: ${target.fullName}`,
            message: `طلب الموظف ${target.fullName} (@${target.username}) إعادة تعيين كلمة المرور من شاشة الدخول. أعد تعيينها من شاشة الموظفين ثم سلّمها له شخصياً.`,
            targetSection: 'employees',
            targetRef: target.uid,
          });
        }
        await appendAuditPg({
          actorUid: target.uid,
          actorUsername: target.username,
          actorName: target.fullName,
          action: 'طلب إعادة تعيين كلمة المرور',
          module: 'security',
          targetType: 'employee',
          targetId: target.uid,
          details: `@${target.username} من شاشة الدخول`,
          ipAddress: ip,
          userAgent: getUserAgent(req),
        });
      }
      res.json(genericReply);
    })
  );

  // The super admin resets their own password with the one-time recovery key.
  app.post(
    '/api/auth/recover-with-key',
    asyncHandler(async (req, res) => {
      const ip = getClientIp(req);
      const invalid = 'اسم المستخدم أو مفتاح الاسترداد غير صحيح.';
      if (!checkRateLimit(recoveryAttempts, `recover_ip_${ip}`, 5)) {
        res.status(429).json({ error: 'تم تجاوز الحد المسموح من المحاولات. يرجى المحاولة بعد 15 دقيقة.' });
        return;
      }
      const username = String(req.body?.username || '').trim().toLowerCase().slice(0, 60);
      const recoveryKey = normalizeRecoveryKey(String(req.body?.recoveryKey || '').slice(0, 80));
      const newPassword = String(req.body?.newPassword || '');
      if (!username || !recoveryKey) {
        res.status(400).json({ error: 'يرجى إدخال اسم المستخدم ومفتاح الاسترداد.' });
        return;
      }
      if (newPassword.length < 8 || newPassword.length > 200) {
        res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن لا تقل عن 8 أحرف.' });
        return;
      }
      if (!checkRateLimit(recoveryAttempts, `recover_user_${username}`, 5, 60 * 60 * 1000)) {
        res.status(429).json({ error: 'تم تجاوز الحد المسموح من المحاولات لهذا الحساب. يرجى المحاولة بعد ساعة.' });
        return;
      }
      await ensurePgBootstrapDefaults();
      const [target] = await db.select().from(employees).where(eq(employees.username, username)).limit(1);
      const [keyRow] = target
        ? await db.select().from(accountRecoveryKeys).where(eq(accountRecoveryKeys.employeeUid, target.uid)).limit(1)
        : [];
      if (
        !target ||
        target.role !== 'super_admin' ||
        target.status !== 'active' ||
        !keyRow ||
        !verifyPassword(recoveryKey, keyRow.keyHash)
      ) {
        if (target) {
          await appendAuditPg({
            actorUid: target.uid,
            actorUsername: target.username,
            actorName: target.fullName,
            action: 'محاولة استرداد فاشلة بمفتاح الاسترداد',
            module: 'security',
            targetType: 'employee',
            targetId: target.uid,
            details: `@${target.username}`,
            ipAddress: ip,
            userAgent: getUserAgent(req),
          });
        }
        res.status(400).json({ error: invalid });
        return;
      }
      await db.transaction(async (tx) => {
        await tx
          .update(employees)
          .set({
            passwordHash: hashPassword(newPassword),
            failedLoginAttempts: 0,
            lockedUntil: null,
            version: target.version + 1,
            updatedAt: new Date(),
          })
          .where(eq(employees.id, target.id));
        // One-time use: the admin must create a new key after recovering.
        await tx.delete(accountRecoveryKeys).where(eq(accountRecoveryKeys.employeeUid, target.uid));
      });
      await revokeAllUserSessionsPg(target.uid);
      await appendAuditPg({
        actorUid: target.uid,
        actorUsername: target.username,
        actorName: target.fullName,
        action: 'استرداد حساب المدير بمفتاح الاسترداد',
        module: 'security',
        targetType: 'employee',
        targetId: target.uid,
        details: `@${target.username} (تم إلغاء المفتاح وإنهاء كل الجلسات)`,
        ipAddress: ip,
        userAgent: getUserAgent(req),
      });
      await notifyAdminsPg(target, {
        kind: 'edit',
        urgent: true,
        title: `تم استرداد حساب المدير @${target.username}`,
        message: `أعاد ${target.fullName} تعيين كلمة مروره باستخدام مفتاح الاسترداد.`,
        targetSection: 'settings',
      });
      res.json({
        ok: true,
        message: 'تم تغيير كلمة المرور. سجّل الدخول الآن ثم أنشئ مفتاح استرداد جديد من الإعدادات.',
      });
    })
  );

  app.post(
    '/api/auth/change-password',
    requireAuth,
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const ip = getClientIp(req);
      if (!checkRateLimit(recoveryAttempts, `change_pw_${emp.uid}`, 10)) {
        res.status(429).json({ error: 'تم تجاوز الحد المسموح من المحاولات. يرجى المحاولة بعد 15 دقيقة.' });
        return;
      }
      const currentPassword = String(req.body?.currentPassword || '');
      const newPassword = String(req.body?.newPassword || '');
      if (newPassword.length < 8 || newPassword.length > 200) {
        res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن لا تقل عن 8 أحرف.' });
        return;
      }
      if (newPassword === currentPassword) {
        res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن تختلف عن الحالية.' });
        return;
      }
      const [row] = await db.select().from(employees).where(eq(employees.uid, emp.uid)).limit(1);
      if (!row || !verifyPassword(currentPassword, row.passwordHash)) {
        res.status(400).json({ error: 'كلمة المرور الحالية غير صحيحة.' });
        return;
      }
      await db
        .update(employees)
        .set({ passwordHash: hashPassword(newPassword), version: row.version + 1, updatedAt: new Date() })
        .where(eq(employees.id, row.id));
      // Sign out every other device; this session stays logged in.
      await revokeAllUserSessionsPg(emp.uid, req.sessionId);
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'تغيير كلمة المرور',
        module: 'security',
        targetType: 'employee',
        targetId: emp.uid,
        details: `@${emp.username} (مع إنهاء الجلسات على الأجهزة الأخرى)`,
        ipAddress: ip,
        userAgent: getUserAgent(req),
      });
      res.json({ ok: true });
    })
  );

  app.get(
    '/api/auth/recovery-key',
    requireAuth,
    requireSuperAdmin,
    asyncHandler(async (req, res) => {
      const [row] = await db
        .select({ createdAt: accountRecoveryKeys.createdAt })
        .from(accountRecoveryKeys)
        .where(eq(accountRecoveryKeys.employeeUid, req.employee!.uid))
        .limit(1);
      res.json({ hasKey: Boolean(row), createdAt: row ? row.createdAt.toISOString() : null });
    })
  );

  app.post(
    '/api/auth/recovery-key',
    requireAuth,
    requireSuperAdmin,
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const currentPassword = String(req.body?.currentPassword || '');
      const [row] = await db.select().from(employees).where(eq(employees.uid, emp.uid)).limit(1);
      if (!row || !verifyPassword(currentPassword, row.passwordHash)) {
        res.status(400).json({ error: 'كلمة المرور الحالية غير صحيحة.' });
        return;
      }
      const recoveryKey = generateRecoveryKey();
      const keyHash = hashPassword(normalizeRecoveryKey(recoveryKey));
      const createdAt = new Date();
      await db
        .insert(accountRecoveryKeys)
        .values({ employeeUid: emp.uid, keyHash, createdAt })
        .onConflictDoUpdate({ target: accountRecoveryKeys.employeeUid, set: { keyHash, createdAt } });
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'إنشاء مفتاح استرداد جديد',
        module: 'security',
        targetType: 'employee',
        targetId: emp.uid,
        details: `@${emp.username} (المفتاح السابق - إن وجد - أصبح غير صالح)`,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      res.json({ recoveryKey, createdAt: createdAt.toISOString() });
    })
  );

  app.post(
    '/api/sessions/:id/revoke',
    requireAuth,
    asyncHandler(async (req, res) => {
      const [sess] = await db.select().from(sessions).where(eq(sessions.id, String(req.params.id))).limit(1);
      if (!sess) {
        res.status(404).json({ error: 'الجلسة غير موجودة.' });
        return;
      }
      if (sess.employeeUid !== req.employee!.uid && req.employee!.role !== 'super_admin') {
        res.status(403).json({ error: 'لا تملك صلاحية إنهاء جلسة مستخدم آخر.' });
        return;
      }
      await revokeSessionByIdPg(sess.id);
      await appendAuditPg({
        actorUid: req.employee!.uid,
        actorUsername: req.employee!.username,
        actorName: req.employee!.fullName,
        action: 'إبطال جلسة دخول',
        module: 'security',
        targetType: 'session',
        targetId: sess.id,
        details: `إبطال جلسة (${sess.deviceName}) للمستخدم ${sess.employeeUid}`,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      res.json({ ok: true });
    })
  );

  // --- Public Citizen Registration Portal ---
  app.get(
    '/api/public/districts',
    asyncHandler(async (_req, res) => {
      await ensurePgBootstrapDefaults();
      const [settings] = await db.select().from(officeSettings).where(eq(officeSettings.id, 'main')).limit(1);
      res.json({ customDistricts: settings?.customDistricts || {} });
    })
  );

  app.post(
    '/api/public/districts',
    asyncHandler(async (req, res) => {
      const ip = getClientIp(req);
      if (!checkRateLimit(publicActionAttempts, `dist_${ip}`, 30)) {
        res.status(429).json({ error: 'تم تجاوز الحد المسموح. يرجى المحاولة لاحقاً.' });
        return;
      }
      const gov = String(req.body?.governorate || '').trim();
      const dist = String(req.body?.district || '').trim();
      if (!gov || !dist || dist.length > 80) {
        res.status(400).json({ error: 'اسم المحافظة أو القسم غير صالح.' });
        return;
      }
      await ensurePgBootstrapDefaults();
      const [settings] = await db.select().from(officeSettings).where(eq(officeSettings.id, 'main')).limit(1);
      const customDistricts = { ...(settings?.customDistricts || {}) };
      const existing = customDistricts[gov] || [];
      if (!existing.includes(dist)) {
        customDistricts[gov] = [...existing, dist];
        await db
          .update(officeSettings)
          .set({ customDistricts, updatedAt: new Date() })
          .where(eq(officeSettings.id, 'main'));
      }
      res.json({ customDistricts });
    })
  );

  // The old GET /api/public/check-nid/:nid answered "is this national id registered?" to any anonymous visitor: removed on purpose (phase 9).
  // A 14-digit id is highly guessable (century, birth date, governorate), so ANY visitor-visible difference between "registered" and "not registered" is an enumeration oracle:
  // the message, the status code, the response time, the registration/request numbers handed back, even what ends up in the logs. The public registration below therefore answers every well-formed
  // submission identically and immediately (a random reference only), and decides what to do with it AFTER answering:
  //   · new national id      → a citizen "بانتظار المراجعة" + the first request (as before);
  //   · registered id        → NO new citizen and NO change to the existing file (name, phone, address, documents stay as the office has them);
  //                            the submission becomes one NEW request on that file, marked "identity not verified", the typed data kept inside the request text for staff to review;
  //   · more than 3 such requests in 24 h for one id are dropped (still answered the same) so the file cannot be flooded.
  // Nothing about an existing citizen is ever returned. Any future "track my request" page must prove possession first (reference + a second factor), never the national id alone.
  const PORTAL_REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const portalReference = () => `PRT-${Array.from({ length: 8 }, () => PORTAL_REF_ALPHABET[crypto.randomInt(PORTAL_REF_ALPHABET.length)]).join('')}`;
  const clip = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n);

  async function processPortalSubmission(p: { reference: string; fullName: string; age: number; nid: string; phone: string; b: Record<string, unknown>; ip: string; ua: string }) {
    const { reference, fullName, age, nid, phone, b } = p;
    const requestType = clip(b.requestType || 'طلب', 60) || 'طلب';
    const description = clip(b.requestDescription, 4000);
    const out = await db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${'portal-nid:' + nid}))`); // two simultaneous submissions of one id are handled one after the other
      const [existing] = await tx.select({ id: citizens.id, fullName: citizens.fullName, phone: citizens.phone }).from(citizens).where(eq(citizens.nationalId, nid)).limit(1);
      if (existing) {
        const [{ recent }] = await tx.select({ recent: sql<number>`count(*)::int` }).from(requests).where(sql`${requests.citizenId} = ${existing.id} AND ${requests.createdByUid} = 'public' AND ${requests.createdAt} > now() - interval '24 hours'`);
        if (recent >= 3) return { kind: 'capped' as const, citizenId: existing.id };
      }
      const year = new Date().getFullYear();
      const n = (await nextRequestSeq(tx, year)) - 1;
      const requestNumber = `REQ-${year}-${String(n + 1).padStart(5, '0')}`;
      const reqId = crypto.randomUUID(); const nowIso = new Date().toISOString();
      if (existing) {
        await tx.insert(requests).values({
          id: reqId, requestNumber, direction: 'وارد', waredNumber: `WAR-${year}-${requestNumber.slice(-5)}`, requestType,
          title: `${requestType} - ${existing.fullName} — بوابة عامة، هوية غير موثّقة [${reference}]`,
          description: [`⚠ طلب وارد من البوابة العامة — الهوية غير موثَّقة (لم يُتحقق من أن مرسله صاحب الملف). المرجع: ${reference}`, `الاسم المُدخل: ${clip(fullName, 120)}`, `الهاتف المُدخل: ${phone}`, `واتساب المُدخل: ${clip(b.whatsapp || phone, 20)}`, `العنوان المُدخل: ${[b.governorate, b.center, b.village, b.detailedAddress].map((x) => clip(x, 120)).filter(Boolean).join('، ')}`, '— لا تُحدَّث بيانات المواطن من هذا الطلب قبل التحقق من هويته —', '', description].join('\n'),
          citizenId: existing.id, citizenName: existing.fullName, citizenNationalId: nid, citizenPhone: existing.phone || '',
          status: 'جديد', priority: 'عادي', createdByUid: 'public', createdByName: 'بوابة المواطن (هوية غير موثّقة)', submissionDate: nowIso.slice(0, 10), readyForPrint: false,
        });
        await tx.insert(requestHistory).values({ id: crypto.randomUUID(), requestId: reqId, requestNumber, fromStatus: 'مسودة', toStatus: 'جديد', actionNote: `طلب من البوابة العامة على ملف مسجل — الهوية غير موثقة (${reference})`, actorUid: 'public', actorName: 'بوابة المواطن' });
        return { kind: 'existing' as const, citizenId: existing.id, requestNumber };
      }
      const nextSeq = await nextCitizenSeq(tx); const registrationNumber = `REG-${year}-${String(nextSeq).padStart(5, '0')}`; const citizenId = crypto.randomUUID();
      const gov = clip(b.governorate || 'القاهرة', 60); const center = clip(b.center, 80); const village = clip(b.village, 80); const addr = clip(b.detailedAddress, 300); const wa = clip(b.whatsapp || phone, 20);
      const newCitizenData: StoredCitizen = {
        id: citizenId, seqNumber: nextSeq, registrationNumber, fullName: clip(fullName, 120), age, nationalId: nid, phone, whatsapp: wa, governorate: gov, center, village, detailedAddress: addr,
        reviewStatus: 'بانتظار المراجعة', registrationSource: 'بوابة المواطن', registeredByUid: 'public', registeredByName: 'التسجيل الذاتي للمواطن',
        initialRequestType: requestType, initialRequestDescription: description, hasFrontId: Boolean(b.frontIdDataUrl), hasBackId: Boolean(b.backIdDataUrl), createdAt: nowIso, updatedAt: nowIso,
      };
      await tx.insert(citizens).values({
        id: citizenId, seqNumber: nextSeq, registrationNumber, fullName: newCitizenData.fullName, age, nationalId: nid, phone, whatsapp: wa, governorate: gov, center, village, detailedAddress: addr,
        reviewStatus: 'بانتظار المراجعة', registrationSource: 'بوابة المواطن', registeredByUid: 'public', registeredByName: 'التسجيل الذاتي للمواطن',
        initialRequestType: requestType, initialRequestDescription: description, hasFrontId: newCitizenData.hasFrontId, hasBackId: newCitizenData.hasBackId,
      });
      for (const [side, key, label] of [['front', 'frontIdDataUrl', 'البطاقة_الأمامية.jpg'], ['back', 'backIdDataUrl', 'البطاقة_الخلفية.jpg']] as const) {
        const data = b[key];
        if (typeof data === 'string' && data) {
          const relPath = saveCitizenIdCardFile(newCitizenData, side, data);
          await tx.insert(citizenDocs).values({ id: `${citizenId}_${side}`, citizenId, docType: side === 'front' ? 'front_id' : 'back_id', mimeType: 'image/jpeg', fileName: label, fileSize: data.length, relPath, uploadedByUid: 'public' });
        }
      }
      await tx.insert(requests).values({
        id: reqId, requestNumber, direction: 'وارد', waredNumber: `WAR-${year}-${requestNumber.slice(-5)}`, requestType,
        title: `${requestType} - ${newCitizenData.fullName} [${reference}]`, description, citizenId, citizenName: newCitizenData.fullName, citizenNationalId: nid, citizenPhone: phone,
        status: 'جديد', priority: 'عادي', createdByUid: 'public', createdByName: 'بوابة التسجيل الذاتي', submissionDate: nowIso.slice(0, 10), readyForPrint: false,
      });
      await tx.insert(requestHistory).values({ id: crypto.randomUUID(), requestId: reqId, requestNumber, fromStatus: 'مسودة', toStatus: 'جديد', actionNote: `تسجيل الطلب الأولي عبر بوابة التسجيل الذاتي للمواطنين (${reference})`, actorUid: 'public', actorName: newCitizenData.fullName });
      return { kind: 'new' as const, citizenId, registrationNumber, requestNumber };
    });
    const audit = out.kind === 'new'
      ? { action: 'تسجيل مواطن ذاتياً', details: `رقم التسجيل ${out.registrationNumber} · المرجع ${reference}` }
      : out.kind === 'existing'
        ? { action: 'طلب من البوابة العامة على ملف مسجل (هوية غير موثقة)', details: `المرجع ${reference} · رقم الطلب ${out.requestNumber} — لم تُعدَّل بيانات المواطن` }
        : { action: 'تجاوز حد طلبات البوابة لملف مسجل', details: `المرجع ${reference} — أُهمل الطلب (أكثر من 3 في 24 ساعة)` };
    await appendAuditPg({ actorUid: 'public', actorName: 'بوابة المواطن', action: audit.action, module: 'citizens', targetType: 'citizen', targetId: out.citizenId, details: audit.details, ipAddress: p.ip, userAgent: p.ua });
    kickRequestArchive();
    kickArchiveStructure();
    void syncLocalOfficeMirrorFromPg();
  }

  app.post(
    '/api/public/register',
    asyncHandler(async (req, res) => {
      const ip = getClientIp(req);
      // one ceiling per visitor and one for the whole portal (a botnet spreads over many addresses); the answer does not depend on the national id
      if (!checkRateLimit(publicActionAttempts, `reg_${ip}`, 15) || !checkRateLimit(publicActionAttempts, 'reg_all', 300)) {
        res.status(429).json({ error: 'تم تسجيل عدد كبير من الطلبات. يرجى الانتظار قليلاً.' });
        return;
      }
      const b = (req.body ?? {}) as Record<string, unknown>;
      const fullName = String(b.fullName || '').trim();
      const nid = String(b.nationalId || '').trim();
      const phone = String(b.phone || '').trim();
      const ageNum = Number(b.age);
      if (fullName.length < 4 || fullName.length > 120) {
        res.status(400).json({ error: 'يرجى إدخال الاسم الرباعي بشكل صحيح.' });
        return;
      }
      if (!Number.isFinite(ageNum) || ageNum < 15 || ageNum > 110) {
        res.status(400).json({ error: 'يرجى إدخال سن صحيح بين 15 و 110 عاماً.' });
        return;
      }
      if (!/^[0-9]{14}$/.test(nid)) {
        res.status(400).json({ error: 'الرقم القومي يجب أن يتكون من 14 رقماً.' });
        return;
      }
      if (!/^[0-9]{11}$/.test(phone)) {
        res.status(400).json({ error: 'رقم الهاتف يجب أن يتكون من 11 رقماً.' });
        return;
      }
      // the same body, the same status and (because the work happens after this line) the same latency for a new id, a registered id, a capped id and a failure
      const reference = portalReference();
      res.json({ reference });
      void processPortalSubmission({ reference, fullName, age: ageNum, nid, phone, b, ip, ua: getUserAgent(req) }).catch((err) => {
        console.error('[POMS] public submission failed', reference, String(err instanceof Error ? err.message : err).replace(/\d{14}/g, '<id>').slice(0, 160));
        // the visitor already has a reference, so staff must be able to see that this one did not make it (no national id in the entry)
        void appendAuditPg({ actorUid: 'public', actorName: 'بوابة المواطن', action: 'فشل معالجة طلب من البوابة العامة', module: 'citizens', targetType: 'portal', targetId: reference, details: `المرجع ${reference} — لم يُحفظ الطلب، يُطلب من المواطن إعادة الإرسال`, ipAddress: ip, userAgent: getUserAgent(req) }).catch(() => undefined);
      });
    })
  );

  // --- Protected ERP Data Hydration & Paginated APIs ---
  app.get(
    '/api/data',
    requireAuth,
    asyncHandler(async (req, res) => {
      await ensurePgBootstrapDefaults();
      const emp = req.employee!;
      const canManageEmps = hasPermission(emp, 'employees.manage');
      const canViewAudit = emp.role === 'super_admin' || hasPermission(emp, 'settings.manage');
      const canViewWa = hasPermission(emp, 'whatsapp.view');
      const canOpenWa = canViewWa && hasPermission(emp, 'whatsapp.open');
      // ?scope=core → everything except the big lists (what the app loads at sign-in); ?scope=heavy&keys=a,b → only those big lists; no scope → all of it (old behaviour, kept for compatibility)
      const scope = req.query.scope === 'core' || req.query.scope === 'heavy' ? String(req.query.scope) : 'all';
      const keySet = new Set(String(req.query.keys ?? '').split(',').map((k) => k.trim()).filter(Boolean));
      const HEAVY_KEYS = ['citizens', 'requests', 'requestHistory', 'requestMinistries', 'archiveDocs', 'auditLogs', 'printedDocs', 'trashItems', 'storageStats'];
      const want = (k: string) => (scope === 'all' ? true : scope === 'core' ? !HEAVY_KEYS.includes(k) : keySet.has(k));
      const canManageWaGroups =
        canViewWa &&
        (hasPermission(emp, 'whatsapp.create') ||
          hasPermission(emp, 'whatsapp.edit') ||
          hasPermission(emp, 'whatsapp.delete'));

      const [
        citRows,
        reqRows,
        histRows,
        reqMinistryRows,
        minRows,
        empRows,
        secRows,
        archRows,
        tplRows,
        printRows,
        notifRows,
        trashRows,
        auditRows,
        settingsRows,
        backupsList,
        waGroupRows,
        waTemplateRows,
      ] = await Promise.all([
        want('citizens') && hasPermission(emp, 'citizens.view') ? db.select().from(citizens).orderBy(desc(citizens.createdAt)) : [],
        want('requests') && hasPermission(emp, 'requests.view') ? db.select().from(requests).orderBy(desc(requests.createdAt)) : [],
        want('requestHistory') && hasPermission(emp, 'requests.view')
          ? db.select().from(requestHistory).orderBy(desc(requestHistory.createdAt))
          : [],
        want('requestMinistries') && hasPermission(emp, 'requests.view')
          ? db.select().from(requestMinistries).orderBy(desc(requestMinistries.createdAt))
          : [],
        want('ministries') && hasPermission(emp, 'ministries.view') ? db.select().from(ministries) : [],
        want('employees') ? db.select().from(employees) : [],
        want('secretariats') ? db.select().from(secretariats) : [],
        want('archiveDocs') && hasPermission(emp, 'archive.view') ? db.select().from(archiveDocs).orderBy(desc(archiveDocs.createdAt)) : [],
        want('letterTemplates') ? db.select().from(letterTemplates).orderBy(desc(letterTemplates.createdAt)) : [],
        want('printedDocs') && (hasPermission(emp, 'letters.design') || hasPermission(emp, 'printing.execute'))
          ? db.select().from(printedDocs).orderBy(desc(printedDocs.createdAt)) : [],
        !want('notifications')
          ? []
          : db
          .select()
          .from(notifications)
          .where(eq(notifications.recipientUid, emp.uid))
          .orderBy(desc(notifications.createdAt))
          .limit(300),
        want('trashItems') && (emp.role === 'super_admin' || hasPermission(emp, 'trash.restore'))
          ? db.select().from(trashItems).orderBy(desc(trashItems.deletedAt))
          : [],
        want('auditLogs') && canViewAudit ? db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(500) : [],
        want('officeSettings') ? db.select().from(officeSettings).where(eq(officeSettings.id, 'main')).limit(1) : [],
        want('backups') && (emp.role === 'super_admin' || hasPermission(emp, 'backups.manage')) ? listBackupsPg() : [],
        !want('whatsappGroups')
          ? []
          : canManageWaGroups
          ? db.select().from(whatsappGroups).orderBy(whatsappGroups.name)
          : canViewWa
            ? db.select().from(whatsappGroups).where(eq(whatsappGroups.isActive, true)).orderBy(whatsappGroups.name)
            : [],
        !want('whatsappTemplates')
          ? []
          : hasPermission(emp, 'whatsapp.templates')
          ? db.select().from(whatsappTemplates).orderBy(whatsappTemplates.createdAt)
          : canViewWa
            ? db
                .select()
                .from(whatsappTemplates)
                .where(eq(whatsappTemplates.isActive, true))
                .orderBy(whatsappTemplates.createdAt)
            : [],
      ]);

      const issueIds = new Set<string>();
      const visibleIssues = new Set<string>();
      if (printRows.length) {
        const ids = printRows.map(({ id }) => id);
        for (const row of await dmsQuery<{ id: string }>('SELECT id FROM corr_issues WHERE id = ANY($1::text[])', [ids])) issueIds.add(row.id);
        if (issueIds.size && hasPermission(emp, 'archive.view')) {
          const params: unknown[] = [Array.from(issueIds)];
          const scope = correspondenceScopeSql(await correspondenceScope(emp), params);
          for (const row of await dmsQuery<{ id: string }>(`SELECT i.id FROM corr_issues i JOIN dms_documents d ON d.id::text=i.document_id
            WHERE i.id = ANY($1::text[]) AND ${scope}`, params)) visibleIssues.add(row.id);
        }
      }

      const settings = settingsRows[0];
      const payload = {
        citizens: citRows.map(mapCitizenRow),
        requests: reqRows.map((r) => sanitizeRequestForClient(mapRequestRow(r))),
        requestHistory: histRows.map((h) => ({ ...h, createdAt: h.createdAt.toISOString() })),
        requestMinistries: reqMinistryRows.map((r) => ({
          ...r,
          sentAt: r.sentAt ? r.sentAt.toISOString() : null,
          createdAt: r.createdAt.toISOString(),
          updatedAt: r.updatedAt.toISOString(),
        })),
        ministries: minRows.map((m) => ({
          ...m,
          createdAt: m.createdAt.toISOString(),
          updatedAt: m.updatedAt.toISOString(),
        })),
        secretariats: secRows.map((s) => ({
          ...s,
          createdAt: s.createdAt.toISOString(),
          updatedAt: s.updatedAt.toISOString(),
        })),
        employees: empRows.map((row) => {
          const mapped = mapEmployeeRow(row);
          return canManageEmps ? sanitizeEmployee(mapped) : sanitizeDirectoryEmployee(mapped);
        }),
        archiveDocs: archRows.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })),
        letterTemplates: tplRows.map((t) => ({
          ...t,
          createdAt: t.createdAt.toISOString(),
          updatedAt: t.updatedAt.toISOString(),
        })),
        printedDocs: printRows.filter((p) => !issueIds.has(p.id) || visibleIssues.has(p.id)).map((p) => ({
          ...p,
          officialIssue: issueIds.has(p.id),
          createdAt: p.createdAt.toISOString(),
          updatedAt: p.updatedAt.toISOString(),
        })),
        notifications: notifRows.map((n) => ({
          ...n,
          readAt: n.readAt ? n.readAt.toISOString() : null,
          createdAt: n.createdAt.toISOString(),
        })),
        trashItems: trashRows.map((t) => ({ ...t, deletedAt: t.deletedAt.toISOString() })),
        whatsappGroups: waGroupRows.map((g) => mapWhatsAppGroupRow(g, canOpenWa || canManageWaGroups)),
        whatsappTemplates: waTemplateRows.map(mapWhatsAppTemplateRow),
        auditLogs: auditRows.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })),
        backups: backupsList,
        officeSettings: settings
          ? {
              officeName: settings.officeName,
              deputyName: settings.deputyName,
              governorate: settings.governorate,
              address: settings.address,
              phone: settings.phone,
              email: settings.email,
              defaultFooter: settings.defaultFooter,
              backupSchedule: settings.backupSchedule,
              backupRetentionDays: settings.backupRetentionDays,
              updatedAt: settings.updatedAt.toISOString(),
            }
          : null,
        customDistricts: settings?.customDistricts || {},
        officeBaseDir: OFFICE_BASE_DIR,
        storageStats:
          want('storageStats') && (hasPermission(emp, 'archive.view') || hasPermission(emp, 'settings.manage'))
            ? computeStorageStats()
            : null,
      };
      if (scope === 'all') { res.json(payload); return; }
      // partial answers carry only the keys they were asked for, so the browser never overwrites a list it did not request
      const keep = Object.fromEntries(Object.entries(payload).filter(([k]) => (scope === 'core' ? !HEAVY_KEYS.includes(k) : keySet.has(k))));
      res.json({ ...keep, ...(scope === 'core' ? { officeSettings: payload.officeSettings, customDistricts: payload.customDistricts, officeBaseDir: payload.officeBaseDir } : {}) });
    })
  );

  // --- Notifications ---
  app.get(
    '/api/notifications',
    requireAuth,
    asyncHandler(async (req, res) => {
      const rows = await db
        .select()
        .from(notifications)
        .where(eq(notifications.recipientUid, req.employee!.uid))
        .orderBy(desc(notifications.createdAt))
        .limit(200);
      const list = rows.map((n) => ({
        ...n,
        readAt: n.readAt ? n.readAt.toISOString() : null,
        createdAt: n.createdAt.toISOString(),
      }));
      res.json({ notifications: list, unreadCount: list.filter((n) => !n.isRead).length });
    })
  );

  app.post(
    '/api/notifications/send',
    requireAuth,
    asyncHandler(async (req, res) => {
      const b = req.body as {
        recipientUid?: string;
        title?: string;
        message?: string;
        priority?: string;
        targetSection?: string;
        targetRef?: string;
        category?: string;
      };
      const [recipient] = await db
        .select()
        .from(employees)
        .where(eq(employees.uid, String(b.recipientUid || '')))
        .limit(1);
      if (!recipient || recipient.status !== 'active') {
        res.status(404).json({ error: 'الموظف المستلم غير موجود أو حسابه معطل.' });
        return;
      }
      if (!b.title?.trim() || !b.message?.trim()) {
        res.status(400).json({ error: 'يرجى كتابة عنوان التكليف وتفاصيل العمل المطلوب.' });
        return;
      }
      if (b.title.trim().length > 200 || b.message.trim().length > 4000) {
        res.status(400).json({ error: 'عنوان التكليف أو تفاصيله أطول من المسموح (200 و4000 حرف).' });
        return;
      }
      const notif = await pushNotificationPg({
        recipientUid: recipient.uid,
        recipientName: recipient.fullName,
        senderUid: req.employee!.uid,
        senderName: req.employee!.fullName,
        senderJobTitle: req.employee!.jobTitle,
        // a task from a colleague is always a direct task: staff cannot forge the system / administrator alert categories (admin_delete_alert, system…) that the application itself raises
        category: 'direct_task',
        priority: String(b.priority || 'عادي').slice(0, 20),
        title: b.title.trim(),
        message: b.message.trim(),
        targetSection: String(b.targetSection || 'requests').slice(0, 40),
        targetRef: (b.targetRef || '').trim().slice(0, 120),
      });
      await appendAuditPg({
        actorUid: req.employee!.uid,
        actorUsername: req.employee!.username,
        actorName: req.employee!.fullName,
        action: 'إرسال إشعار عمل لموظف',
        module: 'notifications',
        targetType: 'notification',
        targetId: recipient.uid,
        details: `${recipient.fullName}: ${b.title.trim()}`,
      });
      res.json({ ok: true, notification: notif });
    })
  );

  app.post(
    '/api/notifications/:id/read',
    requireAuth,
    asyncHandler(async (req, res) => {
      await db
        .update(notifications)
        .set({ isRead: true, readAt: new Date() })
        .where(and(eq(notifications.id, String(req.params.id)), eq(notifications.recipientUid, req.employee!.uid)));
      res.json({ ok: true });
    })
  );

  app.post(
    '/api/notifications/read-all',
    requireAuth,
    asyncHandler(async (req, res) => {
      await db
        .update(notifications)
        .set({ isRead: true, readAt: new Date() })
        .where(and(eq(notifications.recipientUid, req.employee!.uid), eq(notifications.isRead, false)));
      res.json({ ok: true });
    })
  );

  // --- Citizens CRUD & Pagination ---
  app.get(
    '/api/citizens',
    requireAuth,
    requirePerm('citizens.view'),
    asyncHandler(async (req, res) => {
      const result = await queryPaginatedCitizensPg({
        page: Number(req.query.page) || 1,
        limit: Number(req.query.limit) || 50,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        governorate: typeof req.query.governorate === 'string' ? req.query.governorate : undefined,
        reviewStatus: typeof req.query.reviewStatus === 'string' ? req.query.reviewStatus : undefined,
      });
      res.json(result);
    })
  );

  app.post(
    '/api/citizens',
    requireAuth,
    requirePerm('citizens.create'),
    asyncHandler(async (req, res) => {
      const parsed = CitizenCreateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات المواطن غير صالحة.' });
        return;
      }
      const data = parsed.data;
      const emp = req.employee!;
      const [dup] = await db
        .select({ id: citizens.id })
        .from(citizens)
        .where(eq(citizens.nationalId, data.nationalId))
        .limit(1);
      if (dup) {
        res.status(409).json({ error: 'هذا الرقم القومي مسجل بالفعل.' });
        return;
      }

      const created = await db.transaction(async (tx) => {
        const nextSeq = await nextCitizenSeq(tx);
        const regNo = `REG-${new Date().getFullYear()}-${String(nextSeq).padStart(5, '0')}`;
        const citizenId = crypto.randomUUID();
        const nowIso = new Date().toISOString();

        const [inserted] = await tx
          .insert(citizens)
          .values({
            id: citizenId,
            seqNumber: nextSeq,
            registrationNumber: regNo,
            fullName: data.fullName,
            age: data.age,
            nationalId: data.nationalId,
            phone: data.phone,
            whatsapp: data.whatsapp || data.phone,
            governorate: data.governorate,
            center: data.center,
            village: data.village || '',
            detailedAddress: data.detailedAddress,
            reviewStatus: data.reviewStatus || 'بيانات كاملة',
            registrationSource: data.registrationSource || 'استقبال المكتب',
            registeredByUid: emp.uid,
            registeredByName: emp.fullName,
            reviewNotes: data.reviewNotes || '',
            hasFrontId: Boolean(data.frontIdDataUrl),
            hasBackId: Boolean(data.backIdDataUrl),
            version: 1,
          })
          .returning();

        const mapped = mapCitizenRow(inserted);
        if (data.frontIdDataUrl) {
          const relPath = saveCitizenIdCardFile(mapped, 'front', data.frontIdDataUrl);
          await tx.insert(citizenDocs).values({
            id: `${citizenId}_front`,
            citizenId,
            docType: 'front_id',
            mimeType: 'image/jpeg',
            fileName: 'البطاقة_الأمامية.jpg',
            fileSize: data.frontIdDataUrl.length,
            relPath,
            uploadedByUid: emp.uid,
          });
        }
        if (data.backIdDataUrl) {
          const relPath = saveCitizenIdCardFile(mapped, 'back', data.backIdDataUrl);
          await tx.insert(citizenDocs).values({
            id: `${citizenId}_back`,
            citizenId,
            docType: 'back_id',
            mimeType: 'image/jpeg',
            fileName: 'البطاقة_الخلفية.jpg',
            fileSize: data.backIdDataUrl.length,
            relPath,
            uploadedByUid: emp.uid,
          });
        }

        await tx
          .update(employees)
          .set({
            citizensRegisteredCount: sql`${employees.citizensRegisteredCount} + 1`,
            lastActivityAt: new Date(nowIso),
            lastActivityLabel: `تسجيل مواطن: ${mapped.fullName}`,
            updatedAt: new Date(nowIso),
          })
          .where(eq(employees.uid, emp.uid));

        return mapped;
      });

      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'تسجيل مواطن جديد',
        module: 'citizens',
        targetType: 'citizen',
        targetId: created.id,
        details: created.registrationNumber,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        newValues: { registrationNumber: created.registrationNumber, nationalId: created.nationalId },
      });
      await syncCitizen(created.id); // one folder (+ card, requests, papers) per citizen, right away; a failure is recorded and retried by the archive worker
      void syncLocalOfficeMirrorFromPg();
      res.json({ citizen: created });
    })
  );

  app.post(
    '/api/citizens/import',
    requireAuth,
    requirePerm('citizens.create'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const rawRows = Array.isArray(req.body?.rows) ? (req.body.rows as unknown[]).slice(0, 3000) : [];
      const rows = rawRows.map(sanitizeImportRow);
      let importedCount = 0;
      let skippedCount = 0;

      await db.transaction(async (tx) => {
        let nextSeq = await nextCitizenSeq(tx);
        const existingNids = new Set(
          (await tx.select({ nationalId: citizens.nationalId }).from(citizens)).map((r) => r.nationalId)
        );

        for (const r of rows) {
          const nameVal = String(r['الاسم'] || r['الاسم الرباعي'] || r['fullName'] || '').trim();
          const nidVal = String(r['الرقم القومي'] || r['nationalId'] || '').replace(/\D/g, '');
          const phoneVal = String(r['الهاتف'] || r['رقم الهاتف'] || r['phone'] || '').replace(/\D/g, '');
          if (!nameVal || !/^[0-9]{14}$/.test(nidVal) || !/^[0-9]{11}$/.test(phoneVal) || existingNids.has(nidVal)) {
            skippedCount++;
            continue;
          }
          existingNids.add(nidVal);
          const citizenId = crypto.randomUUID();
          const regNo = `REG-${new Date().getFullYear()}-${String(nextSeq).padStart(5, '0')}`;
          await tx.insert(citizens).values({
            id: citizenId,
            seqNumber: nextSeq,
            registrationNumber: regNo,
            fullName: nameVal.slice(0, 120),
            age: Number(r['السن'] || r['age']) || 30,
            nationalId: nidVal,
            phone: phoneVal,
            whatsapp: phoneVal,
            governorate: String(r['المحافظة'] || r['governorate'] || 'القاهرة').trim(),
            center: String(r['القسم'] || r['المركز'] || r['center'] || 'غير محدد').trim(),
            village: '',
            detailedAddress: String(r['العنوان'] || r['العنوان التفصيلي'] || r['detailedAddress'] || 'غير محدد').trim(),
            reviewStatus: String(r['الحالة'] || r['حالة البيانات'] || 'بيانات كاملة').trim(),
            registrationSource: 'استيراد',
            registeredByUid: emp.uid,
            registeredByName: emp.fullName,
            hasFrontId: false,
            hasBackId: false,
          });
          nextSeq++;
          importedCount++;
        }

        if (importedCount > 0) {
          await tx
            .update(employees)
            .set({
              citizensRegisteredCount: sql`${employees.citizensRegisteredCount} + ${importedCount}`,
              lastActivityAt: new Date(),
              lastActivityLabel: `استيراد ${importedCount} مواطن`,
            })
            .where(eq(employees.uid, emp.uid));
        }
      });

      if (importedCount > 0) {
        await notifyAdminsPg(emp, {
          kind: 'edit',
          urgent: importedCount >= 10,
          title: `استيراد جماعي للمواطنين (${importedCount} سجل)`,
          message: `قام الموظف ${emp.fullName} باستيراد ${importedCount} سجل مواطن (وتخطي ${skippedCount}).`,
          targetSection: 'citizens',
        });
      }
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'استيراد مواطنين',
        module: 'citizens',
        targetType: 'citizens',
        targetId: 'import',
        details: `تم استيراد ${importedCount} وتخطي ${skippedCount}`,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      kickArchiveStructure(); // folders + cards of the imported citizens (small batches in the background)
      void syncLocalOfficeMirrorFromPg();
      res.json({ importedCount, skippedCount });
    })
  );

  app.put(
    '/api/citizens/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const [existingRow] = await db.select().from(citizens).where(eq(citizens.id, String(req.params.id))).limit(1);
      if (!existingRow) {
        res.status(404).json({ error: 'المواطن غير موجود.' });
        return;
      }
      const b = req.body as Record<string, unknown>;
      const dataKeys = Object.keys(b).filter((k) => k !== 'expectedVersion');
      const isReviewOnly = dataKeys.every((k) => k === 'reviewStatus' || k === 'reviewNotes');
      if (isReviewOnly && !hasPermission(emp, 'citizens.review')) {
        res.status(403).json({ error: 'لا تملك صلاحية مراجعة حالة المواطن.' });
        return;
      }
      if (!isReviewOnly && !hasPermission(emp, 'citizens.edit')) {
        res.status(403).json({ error: 'لا تملك صلاحية تعديل بيانات المواطن.' });
        return;
      }
      if (b.expectedVersion !== undefined && Number(b.expectedVersion) !== existingRow.version) {
        res.status(409).json({
          error: 'تم تعديل بيانات المواطن بواسطة مستخدم آخر. يرجى تحديث الصفحة والمحاولة مجدداً.',
          code: 'CONFLICT_VERSION_MISMATCH',
          currentVersion: existingRow.version,
        });
        return;
      }
      if (!isReviewOnly && b.phone !== undefined) {
        const cleanPhone = String(b.phone).trim();
        if (!/^[0-9]{11}$/.test(cleanPhone)) {
          res.status(400).json({ error: 'رقم الهاتف يجب أن يتكون من 11 رقماً.' });
          return;
        }
      }

      const existing = mapCitizenRow(existingRow);
      const updated = await db.transaction(async (tx) => {
        const [savedRow] = await tx
          .update(citizens)
          .set({
            fullName: b.fullName ? String(b.fullName).trim() : existing.fullName,
            age: b.age ? Number(b.age) : existing.age,
            phone: b.phone ? String(b.phone).trim() : existing.phone,
            whatsapp: b.whatsapp !== undefined ? String(b.whatsapp).trim() : existing.whatsapp,
            governorate: b.governorate ? String(b.governorate).trim() : existing.governorate,
            center: b.center ? String(b.center).trim() : existing.center,
            village: b.village !== undefined ? String(b.village).trim() : existing.village,
            detailedAddress: b.detailedAddress ? String(b.detailedAddress).trim() : existing.detailedAddress,
            reviewStatus: b.reviewStatus ? String(b.reviewStatus) : existing.reviewStatus,
            reviewNotes: b.reviewNotes !== undefined ? String(b.reviewNotes).trim() : existing.reviewNotes,
            hasFrontId: existing.hasFrontId || Boolean(b.frontIdDataUrl),
            hasBackId: existing.hasBackId || Boolean(b.backIdDataUrl),
            version: existingRow.version + 1,
            updatedAt: new Date(),
          })
          .where(and(eq(citizens.id, existing.id), eq(citizens.version, existingRow.version)))
          .returning();

        if (!savedRow) {
          throw new AppError('حدث تعارض أثناء التحديث المتزامن لبيانات المواطن.', 409);
        }
        const mapped = mapCitizenRow(savedRow);

        if (typeof b.frontIdDataUrl === 'string' && b.frontIdDataUrl) {
          const relPath = saveCitizenIdCardFile(mapped, 'front', b.frontIdDataUrl);
          await tx
            .insert(citizenDocs)
            .values({
              id: `${mapped.id}_front`,
              citizenId: mapped.id,
              docType: 'front_id',
              mimeType: 'image/jpeg',
              fileName: 'البطاقة_الأمامية.jpg',
              fileSize: b.frontIdDataUrl.length,
              relPath,
              uploadedByUid: emp.uid,
            })
            .onConflictDoUpdate({
              target: citizenDocs.id,
              set: { fileSize: b.frontIdDataUrl.length, relPath, uploadedByUid: emp.uid },
            });
        }
        if (typeof b.backIdDataUrl === 'string' && b.backIdDataUrl) {
          const relPath = saveCitizenIdCardFile(mapped, 'back', b.backIdDataUrl);
          await tx
            .insert(citizenDocs)
            .values({
              id: `${mapped.id}_back`,
              citizenId: mapped.id,
              docType: 'back_id',
              mimeType: 'image/jpeg',
              fileName: 'البطاقة_الخلفية.jpg',
              fileSize: b.backIdDataUrl.length,
              relPath,
              uploadedByUid: emp.uid,
            })
            .onConflictDoUpdate({
              target: citizenDocs.id,
              set: { fileSize: b.backIdDataUrl.length, relPath, uploadedByUid: emp.uid },
            });
        }

        await tx
          .update(employees)
          .set({ lastActivityAt: new Date(), lastActivityLabel: `تحديث بيانات المواطن ${mapped.fullName}` })
          .where(eq(employees.uid, emp.uid));
        return mapped;
      });

      await notifyAdminsPg(emp, {
        kind: 'edit',
        title: `تعديل بيانات مواطن: ${updated.fullName}`,
        message: `قام ${emp.fullName} بتعديل سجل المواطن (${updated.registrationNumber})`,
        targetSection: 'citizens',
        targetRef: updated.nationalId,
      });
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'تحديث بيانات مواطن',
        module: 'citizens',
        targetType: 'citizen',
        targetId: updated.id,
        details: `${updated.registrationNumber} -> ${updated.reviewStatus}`,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        prevValues: { fullName: existing.fullName, reviewStatus: existing.reviewStatus, phone: existing.phone },
        newValues: { fullName: updated.fullName, reviewStatus: updated.reviewStatus, phone: updated.phone },
      });
      await syncCitizen(existingRow.id); // a new version of the data card when anything changed (old versions stay)
      void syncLocalOfficeMirrorFromPg();
      res.json({ citizen: updated });
    })
  );

  app.get(
    '/api/citizens/:id/documents',
    requireAuth,
    requirePerm('citizens.view_id_cards'),
    asyncHandler(async (req, res) => {
      const docs = await db.select().from(citizenDocs).where(eq(citizenDocs.citizenId, String(req.params.id)));
      const result: { front?: string; back?: string } = {};
      for (const d of docs) {
        const absPath = resolveInsideOffice(d.relPath);
        if (fs.existsSync(absPath)) {
          const b64 = fs.readFileSync(absPath).toString('base64');
          const dataUrl = `data:${d.mimeType};base64,${b64}`;
          if (d.docType === 'front_id') result.front = dataUrl;
          else result.back = dataUrl;
        }
      }
      await appendAuditPg({
        actorUid: req.employee!.uid,
        actorUsername: req.employee!.username,
        actorName: req.employee!.fullName,
        action: 'استعراض صور البطاقة القومية',
        module: 'citizens',
        targetType: 'citizen',
        targetId: String(req.params.id),
        details: 'وصول مصرح به لصور البطاقة',
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      res.json(result);
    })
  );

  app.delete(
    '/api/citizens/:id',
    requireAuth,
    requirePerm('citizens.delete'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const [targetRow] = await db.select().from(citizens).where(eq(citizens.id, String(req.params.id))).limit(1);
      if (!targetRow) {
        res.status(404).json({ error: 'غير موجود' });
        return;
      }
      const linkedReqs = await db
        .select({ id: requests.id })
        .from(requests)
        .where(eq(requests.citizenId, targetRow.id))
        .limit(1);
      if (linkedReqs.length > 0) {
        res.status(409).json({ error: 'لا يمكن حذف مواطن مرتبط بطلبات قائمة قبل أرشفة أو حذف الطلبات المرتبطة.' });
        return;
      }

      const target = mapCitizenRow(targetRow);
      const relatedDocs = await db.select().from(citizenDocs).where(eq(citizenDocs.citizenId, target.id));
      const trashId = crypto.randomUUID();

      await db.transaction(async (tx) => {
        await tx.insert(trashItems).values({
          id: trashId,
          entityType: 'citizen',
          entityId: target.id,
          title: target.fullName,
          subtitle: `${target.registrationNumber} · قومي: ${target.nationalId} · ${target.governorate}`,
          payload: target as unknown as Record<string, unknown>,
          relatedDocs: relatedDocs.map((d) => ({ ...d, createdAt: d.createdAt.toISOString() })),
          deletedByUid: emp.uid,
          deletedByName: emp.fullName,
          deletedByJobTitle: emp.jobTitle,
          deletedByRole: emp.role,
        });
        await tx.delete(citizenDocs).where(eq(citizenDocs.citizenId, target.id));
        await tx.delete(citizens).where(eq(citizens.id, target.id));
      });

      await notifyAdminsPg(emp, {
        kind: 'delete',
        urgent: true,
        title: `نقل مواطن إلى سلة المهملات: ${target.fullName}`,
        message: `حذف ${emp.fullName} سجل المواطن (${target.registrationNumber}). محفوظ الآن في سلة المهملات.`,
        targetSection: 'trash',
        targetRef: trashId,
      });
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'نقل سجل مواطن إلى سلة المهملات',
        module: 'citizens',
        targetType: 'citizen',
        targetId: target.id,
        details: target.fullName,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      await suspendCitizenFolder(target.id).catch((err) => console.warn('[Archive structure] could not hide the citizen folder:', err?.message ?? err));
      void syncLocalOfficeMirrorFromPg();
      res.json({ ok: true, trashedId: trashId });
    })
  );

  // --- Requests CRUD & Pagination ---
  app.get(
    '/api/requests',
    requireAuth,
    requirePerm('requests.view'),
    asyncHandler(async (req, res) => {
      const result = await queryPaginatedRequestsPg({
        page: Number(req.query.page) || 1,
        limit: Number(req.query.limit) || 50,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        direction: typeof req.query.direction === 'string' ? req.query.direction : undefined,
        ministryId: typeof req.query.ministryId === 'string' ? req.query.ministryId : undefined,
      });
      res.json({
        ...result,
        items: result.items.map(sanitizeRequestForClient),
      });
    })
  );

  app.post(
    '/api/requests',
    requireAuth,
    requirePerm('requests.create'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const b = req.body as Record<string, unknown>;
      if (b.requestType !== undefined && b.requestType !== '' && !(REQUEST_TYPES as readonly string[]).includes(String(b.requestType))) {
        res.status(400).json({ error: `نوع الطلب غير معروف. الأنواع المسموحة: ${REQUEST_TYPES.join('، ')}.` });
        return;
      }
      const [citRow] = await db
        .select()
        .from(citizens)
        .where(eq(citizens.id, String(b.citizenId || '')))
        .limit(1);
      if (!citRow) {
        res.status(400).json({ error: 'المواطن المرتبط غير موجود.' });
        return;
      }
      const rawMinistryIds = Array.isArray(b.ministryIds)
        ? b.ministryIds
        : b.ministryId
          ? [b.ministryId]
          : [];

      if (rawMinistryIds.some((id) => typeof id !== 'string' || !id.trim())) {
        res.status(400).json({ error: 'قائمة الوزارات المحددة غير صحيحة.' });
        return;
      }

      const requestedMinistryIds = [...new Set(
        rawMinistryIds.map((id) => String(id).trim())
      )];

      const ministryLookups = await Promise.all(
        requestedMinistryIds.map(async (id) => {
          const [row] = await db
            .select()
            .from(ministries)
            .where(eq(ministries.id, id))
            .limit(1);
          return row;
        })
      );

      if (ministryLookups.some((row) => !row || !row.isActive)) {
        res.status(400).json({
          error: 'إحدى الوزارات المحددة غير موجودة أو غير نشطة.',
        });
        return;
      }

      const selectedMinistryRows = ministryLookups.filter(
        (row): row is NonNullable<typeof row> => Boolean(row)
      );
      const minRow = selectedMinistryRows[0];
      const [assignee] = b.assignedToUid
        ? await db.select().from(employees).where(eq(employees.uid, String(b.assignedToUid))).limit(1)
        : [undefined];

      const created = await db.transaction(async (tx) => {
        const year = new Date().getFullYear();
        const seq = String(await nextRequestSeq(tx, year)).padStart(5, '0');
        const direction = b.direction === 'صادر' ? 'صادر' : 'وارد';
        const requestNumber = `REQ-${year}-${seq}`;
        const reqId = crypto.randomUUID();
        const submissionDate = new Date().toISOString().slice(0, 10);

        const reqMeta = {
          id: reqId,
          requestNumber,
          requestType: String(b.requestType || 'طلب'),
          citizenId: citRow.id,
          citizenName: citRow.fullName,
          ministryId: minRow?.id || '',
          ministryName: minRow?.name || '',
          submissionDate,
        };

        const attachedHandwritten = await attachRequestDocumentsPg({
          tx,
          emp,
          reqRecord: reqMeta,
          kind: 'handwritten_request',
          rawItems: b.handwrittenAttachments,
        });

        const [inserted] = await tx
          .insert(requests)
          .values({
            id: reqId,
            requestNumber,
            direction,
            waredNumber: direction === 'وارد' ? `WAR-${year}-${seq}` : '',
            saderNumber: direction === 'صادر' ? `SAD-${year}-${seq}` : '',
            requestType: reqMeta.requestType,
            title: String(b.title || '').trim() || `${reqMeta.requestType} - ${citRow.fullName}`,
            description: String(b.description || '').trim(),
            citizenId: citRow.id,
            citizenName: citRow.fullName,
            citizenNationalId: citRow.nationalId,
            citizenPhone: citRow.whatsapp || citRow.phone,
            ministryId: minRow?.id || '',
            ministryName: minRow?.name || '',
            secretariatId: String(b.secretariatId || emp.secretariatId || ''),
            status: 'جديد',
            priority: String(b.priority || 'عادي'),
            assignedToUid: assignee?.uid || emp.uid,
            assignedToName: assignee?.fullName || emp.fullName,
            createdByUid: emp.uid,
            createdByName: emp.fullName,
            submissionDate,
            deadlineDate: String(b.deadlineDate || ''),
            completionDate: '',
            officialResponse: '',
            readyForPrint: false,
            handwrittenAttachments: attachedHandwritten,
            ministryReplyAttachments: [],
            version: 1,
          })
          .returning();

        if (selectedMinistryRows.length > 0) {
          await tx.insert(requestMinistries).values(
            selectedMinistryRows.map((ministry, index) => ({
              id: crypto.randomUUID(),
              requestId: reqId,
              ministryId: ministry.id,
              ministryName: ministry.name,
              ministryRequestNumber: `${requestNumber}-${String(index + 1).padStart(2, '0')}`,
              dispatchStatus: 'not_sent',
            }))
          );
        }

        await tx.insert(requestHistory).values({
          id: crypto.randomUUID(),
          requestId: reqId,
          requestNumber,
          fromStatus: 'جديد',
          toStatus: 'جديد',
          actionNote:
            attachedHandwritten.length > 0
              ? `إنشاء معاملة ${direction} برقم ${requestNumber} (مع إرفاق ${attachedHandwritten.length} صورة/ملف للطلب المكتوب بخط اليد)`
              : `إنشاء معاملة ${direction} برقم ${requestNumber}`,
          actorUid: emp.uid,
          actorName: emp.fullName,
        });

        await tx
          .update(employees)
          .set({
            requestsCreatedCount: sql`${employees.requestsCreatedCount} + 1`,
            lastActivityAt: new Date(),
            lastActivityLabel: `تسجيل ${reqMeta.requestType}: ${requestNumber}`,
          })
          .where(eq(employees.uid, emp.uid));

        return { mapped: mapRequestRow(inserted), attachedCount: attachedHandwritten.length };
      });

      if (assignee && assignee.uid !== emp.uid) {
        await pushNotificationPg({
          recipientUid: assignee.uid,
          recipientName: assignee.fullName,
          senderUid: emp.uid,
          senderName: emp.fullName,
          senderJobTitle: emp.jobTitle,
          category: 'request_assigned',
          priority: created.mapped.priority || 'عادي',
          title: `تم تكليفك بمتابعة ${created.mapped.requestType} (${created.mapped.requestNumber})`,
          message: `الموضوع: ${created.mapped.title} — المواطن: ${created.mapped.citizenName}`,
          targetSection: 'requests',
          targetRef: created.mapped.requestNumber,
        });
      }

      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'تسجيل طلب / شكوى',
        module: 'requests',
        targetType: 'request',
        targetId: created.mapped.id,
        details:
          created.attachedCount > 0
            ? `${created.mapped.requestNumber} (+${created.attachedCount} مرفق يدوي)`
            : created.mapped.requestNumber,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      // the request's own PDF goes to the Smart Archive right away (a failure is recorded and retried by the background worker; the registration itself is already saved)
      const archive = await archiveRequest(created.mapped.id, emp);
      await requestStep(created.mapped.id, null, { actor: emp }); // the request's own folder, step log (registration), links to the citizen / ministry folders
      void syncLocalOfficeMirrorFromPg();
      res.json({ request: sanitizeRequestForClient(created.mapped), archive: { status: archive.status, documentId: archive.documentId, archiveNo: archive.archiveNo } });
    })
  );

  // Archive copies of requests: state counts and an explicit run of the (idempotent) back-fill / retry; both need the archive administrator.
  app.get('/api/requests/archive/status', requireAuth, requirePerm('archive.admin'), asyncHandler(async (_req, res) => {
    res.json(await requestArchiveStatus());
  }));
  app.post('/api/requests/archive/reconcile', requireAuth, requirePerm('archive.admin'), asyncHandler(async (req, res) => {
    const emp = req.employee!;
    const report = await reconcileRequestArchives({ limit: 5000, ignoreBackoff: true });
    await appendAuditPg({ actorUid: emp.uid, actorUsername: emp.username, actorName: emp.fullName, action: 'معالجة أرشفة الطلبات', module: 'requests', targetType: 'request', targetId: 'archive', details: `فُحص ${report.scanned} · أُنشئ ${report.created} · تعذر ${report.failed} · المتبقي ${report.remaining}`, ipAddress: getClientIp(req), userAgent: getUserAgent(req) });
    res.json({ report, status: await requestArchiveStatus() });
  }));


  app.put(
    '/api/requests/:id/ministries/:linkId',
    requireAuth,
    requirePerm('requests.update'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const requestId = String(req.params.id);
      const linkId = String(req.params.linkId);
      const b = req.body as Record<string, unknown>;

      if (
        typeof b.expectedVersion !== 'number' ||
        !Number.isInteger(b.expectedVersion) ||
        b.expectedVersion < 1
      ) {
        res.status(400).json({
          error: 'رقم إصدار التعديل مطلوب ويجب أن يكون رقمًا صحيحًا.',
        });
        return;
      }

      const allowedStatuses = [
        'not_sent',
        'waiting_reply',
        'in_progress',
        'completed',
        'rejected',
        'needs_info',
        'deferred',
        'needs_review',
      ] as const;

      if (
        b.dispatchStatus !== undefined &&
        (typeof b.dispatchStatus !== 'string' ||
          !allowedStatuses.includes(
            b.dispatchStatus as (typeof allowedStatuses)[number]
          ))
      ) {
        res.status(400).json({ error: 'حالة الوزارة غير معتمدة.' });
        return;
      }

      if (
        b.officialResponse !== undefined &&
        typeof b.officialResponse !== 'string'
      ) {
        res.status(400).json({ error: 'صيغة الرد الرسمي غير صحيحة.' });
        return;
      }

      if (
        b.actionNote !== undefined &&
        typeof b.actionNote !== 'string'
      ) {
        res.status(400).json({ error: 'صيغة ملاحظة المتابعة غير صحيحة.' });
        return;
      }

      if (
        b.replyAttachments !== undefined &&
        !Array.isArray(b.replyAttachments)
      ) {
        res.status(400).json({ error: 'قائمة مرفقات الرد غير صحيحة.' });
        return;
      }

      if (
        Array.isArray(b.replyAttachments) &&
        b.replyAttachments.length > 10
      ) {
        res.status(400).json({
          error: 'الحد الأقصى لمرفقات الرد هو 10 ملفات.',
        });
        return;
      }

      if (Array.isArray(b.replyAttachments)) {
        for (const item of b.replyAttachments) {
          if (
            !item ||
            typeof item !== 'object' ||
            typeof (item as Record<string, unknown>).dataUrl !== 'string' ||
            !(item as Record<string, string>).dataUrl.trim()
          ) {
            res.status(400).json({
              error: 'يوجد مرفق غير مكتمل أو لا يحتوي على بيانات الملف.',
            });
            return;
          }

          const dataUrl = (item as Record<string, string>).dataUrl.trim();
          const match = /^data:([a-zA-Z0-9.+/-]+);base64,/.exec(dataUrl);

          if (
            !match ||
            ![
              'application/pdf',
              'image/jpeg',
              'image/jpg',
              'image/png',
              'image/webp',
            ].includes(match[1].toLowerCase())
          ) {
            res.status(400).json({
              error: 'أحد المرفقات ليس صورة أو ملف PDF صالحًا.',
            });
            return;
          }
        }
      }

      const statusLabels: Record<string, string> = {
        not_sent: 'لم يتم الإرسال',
        waiting_reply: 'في انتظار الرد',
        in_progress: 'جاري الفحص والمتابعة',
        completed: 'مكتمل',
        rejected: 'مرفوض',
        needs_info: 'يحتاج استكمال بيانات',
        deferred: 'مؤجل',
        needs_review: 'يحتاج مراجعة',
      };

      const historyId = crypto.randomUUID();
      const now = new Date();

      const updated = await db.transaction(async (tx) => {
        const [requestRow] = await tx
          .select()
          .from(requests)
          .where(eq(requests.id, requestId))
          .limit(1);

        if (!requestRow) {
          throw new AppError('الطلب غير موجود.', 404);
        }

        const [linkRow] = await tx
          .select()
          .from(requestMinistries)
          .where(
            and(
              eq(requestMinistries.id, linkId),
              eq(requestMinistries.requestId, requestId)
            )
          )
          .limit(1);

        if (!linkRow) {
          throw new AppError('ربط الوزارة بهذا الطلب غير موجود.', 404);
        }

        if (linkRow.version !== b.expectedVersion) {
          throw new AppError(
            'تم تحديث بيانات هذه الوزارة بواسطة موظف آخر. حدّث البيانات ثم حاول مجددًا.',
            409
          );
        }

        const nextStatus =
          b.dispatchStatus === undefined
            ? linkRow.dispatchStatus
            : String(b.dispatchStatus);

        const reqMeta = {
          id: requestRow.id,
          requestNumber: requestRow.requestNumber,
          requestType: requestRow.requestType,
          citizenId: requestRow.citizenId,
          citizenName: requestRow.citizenName,
          ministryId: linkRow.ministryId,
          ministryName: linkRow.ministryName,
          submissionDate: requestRow.submissionDate,
        };

        const attachedReplies = await attachRequestDocumentsPg({
          tx,
          emp,
          reqRecord: reqMeta,
          kind: 'ministry_reply',
          rawItems: b.replyAttachments,
          historyId,
        });

        const currentAttachments = Array.isArray(linkRow.replyAttachments)
          ? linkRow.replyAttachments
          : [];

        const nextAttachments = [
          ...currentAttachments,
          ...attachedReplies,
        ];

        const sentStatuses = [
          'waiting_reply',
          'in_progress',
          'completed',
          'rejected',
          'needs_info',
          'deferred',
        ];

        const shouldMarkSent =
          linkRow.dispatchStatus === 'not_sent' &&
          sentStatuses.includes(nextStatus) &&
          !linkRow.sentAt;

        const [savedRow] = await tx
          .update(requestMinistries)
          .set({
            dispatchStatus: nextStatus,
            sentAt: shouldMarkSent ? now : linkRow.sentAt,
            sentByUid: shouldMarkSent ? emp.uid : linkRow.sentByUid,
            sentByName: shouldMarkSent ? emp.fullName : linkRow.sentByName,
            officialResponse:
              b.officialResponse !== undefined
                ? String(b.officialResponse).trim()
                : linkRow.officialResponse,
            replyAttachments: nextAttachments,
            actionNote:
              b.actionNote !== undefined
                ? String(b.actionNote).trim()
                : linkRow.actionNote,
            version: linkRow.version + 1,
            updatedAt: now,
          })
          .where(
            and(
              eq(requestMinistries.id, linkRow.id),
              eq(requestMinistries.version, linkRow.version)
            )
          )
          .returning();

        if (!savedRow) {
          throw new AppError(
            'حدث تعارض أثناء تحديث الوزارة. حدّث البيانات وحاول مجددًا.',
            409
          );
        }

        const noteParts = [
          `تحديث متابعة وزارة ${linkRow.ministryName}`,
          `الحالة: ${statusLabels[linkRow.dispatchStatus]} ← ${statusLabels[nextStatus]}`,
        ];

        if (b.actionNote && String(b.actionNote).trim()) {
          noteParts.push(`ملاحظة: ${String(b.actionNote).trim()}`);
        }

        if (attachedReplies.length > 0) {
          noteParts.push(`إضافة ${attachedReplies.length} مرفق للرد`);
        }

        await tx.insert(requestHistory).values({
          id: historyId,
          requestId: requestRow.id,
          requestNumber: requestRow.requestNumber,
          fromStatus: statusLabels[linkRow.dispatchStatus],
          toStatus: statusLabels[nextStatus],
          actionNote: noteParts.join(' — '),
          actorUid: emp.uid,
          actorName: emp.fullName,
        });

        return {
          previous: linkRow,
          row: savedRow,
          requestNumber: requestRow.requestNumber,
          attachedCount: attachedReplies.length,
        };
      });

      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'تحديث متابعة وزارة لطلب',
        module: 'requests',
        targetType: 'request_ministry',
        targetId: updated.row.id,
        details:
          `${updated.requestNumber} — ${updated.row.ministryName} — ` +
          `${statusLabels[updated.previous.dispatchStatus]} -> ` +
          `${statusLabels[updated.row.dispatchStatus]}`,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        prevValues: {
          dispatchStatus: updated.previous.dispatchStatus,
          officialResponse: updated.previous.officialResponse,
          version: updated.previous.version,
        },
        newValues: {
          dispatchStatus: updated.row.dispatchStatus,
          officialResponse: updated.row.officialResponse,
          version: updated.row.version,
          attachedCount: updated.attachedCount,
        },
      });

      await requestStep(requestId, null, { actor: emp });
      void syncLocalOfficeMirrorFromPg();

      res.json({
        ministryRequest: {
          ...updated.row,
          sentAt: updated.row.sentAt
            ? updated.row.sentAt.toISOString()
            : null,
          createdAt: updated.row.createdAt.toISOString(),
          updatedAt: updated.row.updatedAt.toISOString(),
          replyAttachments: Array.isArray(updated.row.replyAttachments)
            ? updated.row.replyAttachments
            : [],
        },
      });
    })
  );

  app.put(
    '/api/requests/:id',
    requireAuth,
    requirePerm('requests.update'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const [existingRow] = await db.select().from(requests).where(eq(requests.id, String(req.params.id))).limit(1);
      if (!existingRow) {
        res.status(404).json({ error: 'الطلب غير موجود.' });
        return;
      }

      const b = req.body as {
        expectedVersion?: number;
        status?: string;
        officialResponse?: string;
        readyForPrint?: boolean;
        actionNote?: string;
        assignedToUid?: string;
        replyAttachments?: unknown;
        handwrittenAttachments?: unknown;
      };

      if (b.status !== undefined && !(REQUEST_STATUSES as readonly string[]).includes(String(b.status))) {
        res.status(400).json({ error: `حالة الطلب غير معروفة. الحالات المسموحة: ${REQUEST_STATUSES.join('، ')}.` });
        return;
      }

      if (b.expectedVersion !== undefined && Number(b.expectedVersion) !== existingRow.version) {
        res.status(409).json({
          error: 'تم تحديث هذا الطلب بواسطة موظف آخر. يرجى تحديث البيانات والمحاولة مجدداً.',
          code: 'CONFLICT_VERSION_MISMATCH',
          currentVersion: existingRow.version,
        });
        return;
      }

      const [nextAssignee] = b.assignedToUid
        ? await db.select().from(employees).where(eq(employees.uid, b.assignedToUid)).limit(1)
        : existingRow.assignedToUid
          ? await db.select().from(employees).where(eq(employees.uid, existingRow.assignedToUid)).limit(1)
          : [undefined];

      const nextStatus = b.status || existingRow.status;
      const historyId = crypto.randomUUID();
      const now = new Date();

      const updated = await db.transaction(async (tx) => {
        const reqMeta = {
          id: existingRow.id,
          requestNumber: existingRow.requestNumber,
          requestType: existingRow.requestType,
          citizenId: existingRow.citizenId,
          citizenName: existingRow.citizenName,
          ministryId: existingRow.ministryId,
          ministryName: existingRow.ministryName,
          submissionDate: existingRow.submissionDate,
        };

        const attachedReplies = await attachRequestDocumentsPg({
          tx,
          emp,
          reqRecord: reqMeta,
          kind: 'ministry_reply',
          rawItems: b.replyAttachments,
          historyId,
        });
        const attachedHandwritten = await attachRequestDocumentsPg({
          tx,
          emp,
          reqRecord: reqMeta,
          kind: 'handwritten_request',
          rawItems: b.handwrittenAttachments,
          historyId,
        });

        const nextHandwritten = [
          ...(Array.isArray(existingRow.handwrittenAttachments) ? existingRow.handwrittenAttachments : []),
          ...attachedHandwritten,
        ];
        const nextReplies = [
          ...(Array.isArray(existingRow.ministryReplyAttachments) ? existingRow.ministryReplyAttachments : []),
          ...attachedReplies,
        ];

        const [savedRow] = await tx
          .update(requests)
          .set({
            status: nextStatus,
            assignedToUid: nextAssignee?.uid || existingRow.assignedToUid,
            assignedToName: nextAssignee?.fullName || existingRow.assignedToName,
            officialResponse:
              b.officialResponse !== undefined ? b.officialResponse.trim() : existingRow.officialResponse,
            readyForPrint: b.readyForPrint !== undefined ? Boolean(b.readyForPrint) : existingRow.readyForPrint,
            completionDate: nextStatus === 'مكتمل' ? now.toISOString().slice(0, 10) : existingRow.completionDate,
            handwrittenAttachments: nextHandwritten,
            ministryReplyAttachments: nextReplies,
            version: existingRow.version + 1,
            updatedAt: now,
          })
          .where(and(eq(requests.id, existingRow.id), eq(requests.version, existingRow.version)))
          .returning();

        if (!savedRow) {
          throw new AppError('تم تعديل الطلب من جلسة أخرى أثناء الحفظ.', 409);
        }

        const extraNoteParts: string[] = [];
        if (attachedReplies.length > 0) extraNoteParts.push(`مرفق ${attachedReplies.length} صورة/ملف لرد الوزارة`);
        if (attachedHandwritten.length > 0) extraNoteParts.push(`مرفق ${attachedHandwritten.length} صورة/ملف للطلب اليدوي`);
        const baseActionNote = (b.actionNote || 'تحديث حالة الطلب').trim();
        const combinedNote =
          extraNoteParts.length > 0 ? `${baseActionNote} (${extraNoteParts.join(' · ')})` : baseActionNote;

        await tx.insert(requestHistory).values({
          id: historyId,
          requestId: savedRow.id,
          requestNumber: savedRow.requestNumber,
          fromStatus: existingRow.status,
          toStatus: nextStatus,
          actionNote: combinedNote,
          actorUid: emp.uid,
          actorName: emp.fullName,
        });

        await tx
          .update(employees)
          .set({
            completedRequestsCount:
              nextStatus === 'مكتمل' && existingRow.status !== 'مكتمل'
                ? sql`${employees.completedRequestsCount} + 1`
                : employees.completedRequestsCount,
            lastActivityAt: now,
            lastActivityLabel: `متابعة الطلب ${savedRow.requestNumber}`,
          })
          .where(eq(employees.uid, emp.uid));

        return { mapped: mapRequestRow(savedRow), combinedNote };
      });

      if (nextAssignee && nextAssignee.uid !== emp.uid) {
        const reassigned = b.assignedToUid && b.assignedToUid !== existingRow.assignedToUid;
        await pushNotificationPg({
          recipientUid: nextAssignee.uid,
          recipientName: nextAssignee.fullName,
          senderUid: emp.uid,
          senderName: emp.fullName,
          senderJobTitle: emp.jobTitle,
          category: 'request_assigned',
          priority: updated.mapped.priority || 'عادي',
          title: reassigned
            ? `تم تحويل الطلب (${updated.mapped.requestNumber}) للعمل عليه`
            : `تحديث جديد على الطلب (${updated.mapped.requestNumber})`,
          message: `${updated.mapped.title} — الحالة: ${nextStatus} — الملاحظة: ${updated.combinedNote}`,
          targetSection: 'requests',
          targetRef: updated.mapped.requestNumber,
        });
      }

      await notifyAdminsPg(emp, {
        kind: 'edit',
        title: `تعديل طلب (${updated.mapped.requestNumber})`,
        message: `قام ${emp.fullName} بتحديث الطلب "${updated.mapped.title}": الحالة (${existingRow.status} ← ${nextStatus})`,
        targetSection: 'requests',
        targetRef: updated.mapped.requestNumber,
      });

      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'تحديث حالة طلب',
        module: 'requests',
        targetType: 'request',
        targetId: updated.mapped.id,
        details: `${existingRow.status} -> ${nextStatus}`,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        prevValues: { status: existingRow.status },
        newValues: { status: nextStatus },
      });
      const reassigned = Boolean(nextAssignee) && nextAssignee!.uid !== existingRow.assignedToUid;
      await requestStep(existingRow.id, reassigned ? { key: `assign:${historyId}`, kind: 'assign', label: 'إسناد / تحويل الطلب', details: `من ${existingRow.assignedToName || '—'} إلى ${nextAssignee!.fullName}`, actor: emp } : null, { actor: emp });
      void syncLocalOfficeMirrorFromPg();
      res.json({ request: sanitizeRequestForClient(updated.mapped) });
    })
  );

  app.post(
    '/api/requests/:id/attachments',
    requireAuth,
    requireAnyPerm(['requests.update', 'requests.create']),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const [existingRow] = await db.select().from(requests).where(eq(requests.id, String(req.params.id))).limit(1);
      if (!existingRow) {
        res.status(404).json({ error: 'الطلب غير موجود.' });
        return;
      }
      const b = req.body as { kind?: string; attachments?: unknown };
      const kind = b.kind === 'ministry_reply' ? 'ministry_reply' : 'handwritten_request';
      const historyId = crypto.randomUUID();
      const kindLabel = kind === 'handwritten_request' ? 'الطلب المكتوب بخط اليد' : 'خطاب / رد الوزارة';

      const result = await db.transaction(async (tx) => {
        const added = await attachRequestDocumentsPg({
          tx,
          emp,
          reqRecord: {
            id: existingRow.id,
            requestNumber: existingRow.requestNumber,
            requestType: existingRow.requestType,
            citizenId: existingRow.citizenId,
            citizenName: existingRow.citizenName,
            ministryId: existingRow.ministryId,
            ministryName: existingRow.ministryName,
            submissionDate: existingRow.submissionDate,
          },
          kind,
          rawItems: b.attachments,
          historyId,
        });
        if (added.length === 0) {
          throw new AppError('يرجى تحديد صورة أو ملف PDF واحد على الأقل.', 400);
        }

        const nextHandwritten =
          kind === 'handwritten_request'
            ? [...(Array.isArray(existingRow.handwrittenAttachments) ? existingRow.handwrittenAttachments : []), ...added]
            : existingRow.handwrittenAttachments;
        const nextReplies =
          kind === 'ministry_reply'
            ? [...(Array.isArray(existingRow.ministryReplyAttachments) ? existingRow.ministryReplyAttachments : []), ...added]
            : existingRow.ministryReplyAttachments;

        const [saved] = await tx
          .update(requests)
          .set({
            handwrittenAttachments: nextHandwritten,
            ministryReplyAttachments: nextReplies,
            version: existingRow.version + 1,
            updatedAt: new Date(),
          })
          .where(eq(requests.id, existingRow.id))
          .returning();

        await tx.insert(requestHistory).values({
          id: historyId,
          requestId: existingRow.id,
          requestNumber: existingRow.requestNumber,
          fromStatus: existingRow.status,
          toStatus: existingRow.status,
          actionNote: `إرفاق ${added.length} نسخة ممسوحة (${kindLabel}) وأرشفتها تلقائياً`,
          actorUid: emp.uid,
          actorName: emp.fullName,
        });

        return { mapped: mapRequestRow(saved), addedCount: added.length };
      });

      await notifyAdminsPg(emp, {
        kind: 'edit',
        title: `إرفاق مستندات للطلب (${existingRow.requestNumber})`,
        message: `أرفق ${emp.fullName} عدد ${result.addedCount} ملف (${kindLabel}).`,
        targetSection: 'requests',
        targetRef: existingRow.requestNumber,
      });
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: `إرفاق ${kindLabel}`,
        module: 'requests',
        targetType: 'request',
        targetId: existingRow.id,
        details: `${existingRow.requestNumber} (+${result.addedCount})`,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      await requestStep(existingRow.id, null, { actor: emp });
      void syncLocalOfficeMirrorFromPg();
      res.json({ request: sanitizeRequestForClient(result.mapped), addedCount: result.addedCount });
    })
  );

  app.get(
    '/api/requests/:id/attachments/:attachmentId/file',
    requireAuth,
    requireAnyPerm(['requests.view', 'archive.view']),
    asyncHandler(async (req, res) => {
      const [targetReq] = await db.select().from(requests).where(eq(requests.id, String(req.params.id))).limit(1);
      if (!targetReq) {
        res.status(404).json({ error: 'الطلب غير موجود.' });
        return;
      }
      const allAtts = [
        ...((targetReq.handwrittenAttachments as StoredRequestAttachment[]) || []),
        ...((targetReq.ministryReplyAttachments as StoredRequestAttachment[]) || []),
      ];
      const att = allAtts.find((a) => a.id === req.params.attachmentId);
      if (!att) {
        res.status(404).json({ error: 'المرفق غير موجود.' });
        return;
      }
      let relPath = att.relFilePath;
      if (!relPath && att.archiveDocId) {
        const [arch] = await db.select().from(archiveDocs).where(eq(archiveDocs.id, att.archiveDocId)).limit(1);
        relPath = arch?.relFilePath || '';
      }
      if (!relPath) {
        res.status(404).json({ error: 'مسار الملف غير متوفر.' });
        return;
      }
      const absPath = resolveInsideOffice(relPath);
      if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
        res.status(404).json({ error: 'الملف غير موجود على القرص المحلي.' });
        return;
      }
      if (req.query.raw === '1') {
        res.download(absPath, att.fileName);
        return;
      }
      const b64 = fs.readFileSync(absPath).toString('base64');
      res.json({
        dataUrl: `data:${att.mimeType};base64,${b64}`,
        fileName: att.fileName,
        mimeType: att.mimeType,
        fileFormat: att.fileFormat,
      });
    })
  );

  app.delete(
    '/api/requests/:id',
    requireAuth,
    requirePerm('requests.delete'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const [targetRow] = await db.select().from(requests).where(eq(requests.id, String(req.params.id))).limit(1);
      if (!targetRow) {
        res.status(404).json({ error: 'الطلب غير موجود.' });
        return;
      }
      const target = mapRequestRow(targetRow);
      const relatedHist = await db.select().from(requestHistory).where(eq(requestHistory.requestId, target.id));
      const relatedArch = await db.select().from(archiveDocs).where(eq(archiveDocs.requestId, target.id));
      // the ministry links (dispatch status, per-ministry numbers, replies) are deleted with the request by the database: keep them in the snapshot so a restore brings them back
      const relatedLinks = await db.select().from(requestMinistries).where(eq(requestMinistries.requestId, target.id));
      const trashId = crypto.randomUUID();

      await db.transaction(async (tx) => {
        await tx.insert(trashItems).values({
          id: trashId,
          entityType: 'request',
          entityId: target.id,
          title: `${target.requestNumber} · ${target.title}`,
          subtitle: `${target.citizenName} · ${target.requestType} · ${target.status}`,
          payload: { ...target, ministryLinks: relatedLinks.map((l) => ({ ...l, sentAt: l.sentAt ? l.sentAt.toISOString() : null, createdAt: l.createdAt.toISOString(), updatedAt: l.updatedAt.toISOString() })) } as unknown as Record<string, unknown>,
          relatedHistory: relatedHist.map((h) => ({ ...h, createdAt: h.createdAt.toISOString() })),
          relatedArchiveDocs: relatedArch.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })),
          deletedByUid: emp.uid,
          deletedByName: emp.fullName,
          deletedByJobTitle: emp.jobTitle,
          deletedByRole: emp.role,
        });
        for (const a of relatedArch) {
          await tx.delete(archiveDocs).where(eq(archiveDocs.id, a.id));
        }
        await tx.delete(requestHistory).where(eq(requestHistory.requestId, target.id));
        await tx.delete(requests).where(eq(requests.id, target.id));
      });
      await suspendRequestArchive(target.id).catch((err) => console.warn('[Request archive] could not hide the archive copy:', err?.message ?? err));
      await suspendRequestFile({ id: target.id, request_number: target.requestNumber, direction: target.direction, sader_number: target.saderNumber, wared_number: target.waredNumber, request_type: target.requestType, title: target.title,
        description: target.description, citizen_id: target.citizenId, citizen_name: target.citizenName, ministry_id: target.ministryId, ministry_name: target.ministryName, status: target.status, priority: target.priority,
        assigned_to_name: target.assignedToName, created_by_name: target.createdByName, submission_date: target.submissionDate, deadline_date: target.deadlineDate, completion_date: target.completionDate,
        official_response: target.officialResponse, version: target.version }, emp).catch((err) => console.warn('[Archive structure] could not hide the request file:', err?.message ?? err));

      await notifyAdminsPg(emp, {
        kind: 'delete',
        urgent: true,
        title: `نقل طلب إلى سلة المهملات (${target.requestNumber})`,
        message: `حذف ${emp.fullName} الطلب "${target.title}" الخاص بالمواطن ${target.citizenName}.`,
        targetSection: 'trash',
        targetRef: trashId,
      });
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'نقل طلب إلى سلة المهملات',
        module: 'requests',
        targetType: 'request',
        targetId: target.id,
        details: target.requestNumber,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      void syncLocalOfficeMirrorFromPg();
      res.json({ ok: true, trashedId: trashId });
    })
  );

  // --- Ministries CRUD ---
  app.post(
    '/api/ministries',
    requireAuth,
    requirePerm('ministries.manage'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const b = req.body as Record<string, unknown>;
      const name = String(b.name || '').trim();
      if (!name) {
        res.status(400).json({ error: 'اسم الوزارة مطلوب.' });
        return;
      }
      const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(ministries);
      const [inserted] = await db
        .insert(ministries)
        .values({
          id: crypto.randomUUID(),
          name,
          code: String(b.code || `MIN-${count + 1}`).trim(),
          sector: String(b.sector || 'حكومي').trim(),
          contactPerson: String(b.contactPerson || '').trim(),
          phone: String(b.phone || '').trim(),
          email: String(b.email || '').trim(),
          address: String(b.address || '').trim(),
          departments: Array.isArray(b.departments) ? (b.departments as string[]) : [],
          isActive: true,
          notes: String(b.notes || '').trim(),
        })
        .returning();
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'إضافة وزارة',
        module: 'ministries',
        targetType: 'ministry',
        targetId: inserted.id,
        details: name,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      await syncMinistry(inserted.id);
      void syncLocalOfficeMirrorFromPg();
      res.json({
        ministry: { ...inserted, createdAt: inserted.createdAt.toISOString(), updatedAt: inserted.updatedAt.toISOString() },
      });
    })
  );

  app.post(
    '/api/ministries/import',
    requireAuth,
    requirePerm('ministries.manage'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const rawRows = Array.isArray(req.body?.rows) ? (req.body.rows as unknown[]).slice(0, 3000) : [];
      const rows = rawRows.map(sanitizeImportRow);
      let added = 0;
      const existing = await db.select({ name: ministries.name, code: ministries.code }).from(ministries);
      const nameSet = new Set(existing.map((m) => m.name));
      const codeSet = new Set(existing.map((m) => m.code));

      for (const r of rows) {
        const mName = String(r['اسم الوزارة'] || r['الاسم'] || r['name'] || '').trim();
        if (!mName || nameSet.has(mName)) continue;
        let code = String(r['الكود'] || r['code'] || `MIN-${existing.length + added + 1}`).trim();
        if (codeSet.has(code)) code = `${code}-${Date.now().toString().slice(-4)}`;
        nameSet.add(mName);
        codeSet.add(code);
        await db.insert(ministries).values({
          id: crypto.randomUUID(),
          name: mName,
          code,
          sector: String(r['القطاع'] || r['sector'] || 'حكومي').trim(),
          contactPerson: String(r['المسؤول'] || '').trim(),
          phone: String(r['الهاتف'] || '').trim(),
          email: String(r['البريد'] || '').trim(),
          address: String(r['العنوان'] || '').trim(),
          departments: [],
          isActive: true,
          notes: '',
        });
        added++;
      }
      if (added > 0) {
        await notifyAdminsPg(emp, {
          kind: 'edit',
          title: `استيراد وزارات (${added} جهة)`,
          message: `قام ${emp.fullName} باستيراد ${added} وزارة/جهة جديدة.`,
          targetSection: 'ministries',
        });
        await appendAuditPg({
          actorUid: emp.uid,
          actorUsername: emp.username,
          actorName: emp.fullName,
          action: 'استيراد وزارات',
          module: 'ministries',
          targetType: 'ministry',
          targetId: 'import',
          details: `تمت إضافة ${added} جهة`,
          ipAddress: getClientIp(req),
          userAgent: getUserAgent(req),
        });
      }
      kickArchiveStructure();
      void syncLocalOfficeMirrorFromPg();
      res.json({ added });
    })
  );

  app.post(
    '/api/ministries/seed-official',
    requireAuth,
    requirePerm('ministries.manage'),
    asyncHandler(async (req, res) => {
      const added = await seedOfficialMinistriesPg();
      const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(ministries);
      if (added > 0) {
        await appendAuditPg({
          actorUid: req.employee!.uid,
          actorUsername: req.employee!.username,
          actorName: req.employee!.fullName,
          action: 'استكمال القائمة الرسمية للوزارات والجهات',
          module: 'ministries',
          targetType: 'ministry',
          targetId: 'seed_official',
          details: `تمت إضافة ${added} وزارة وجهة حكومية`,
          ipAddress: getClientIp(req),
          userAgent: getUserAgent(req),
        });
        void syncLocalOfficeMirrorFromPg();
        kickArchiveStructure();
      }
      res.json({ added, total });
    })
  );

  app.put(
    '/api/ministries/:id',
    requireAuth,
    requirePerm('ministries.manage'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const [existing] = await db.select().from(ministries).where(eq(ministries.id, String(req.params.id))).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'الوزارة غير موجودة.' });
        return;
      }
      const b = req.body as Partial<StoredMinistry> & { expectedVersion?: number };
      if (b.expectedVersion !== undefined && Number(b.expectedVersion) !== existing.version) {
        res.status(409).json({ error: 'تم تعديل الوزارة من مستخدم آخر.', code: 'CONFLICT_VERSION_MISMATCH' });
        return;
      }
      const [updated] = await db
        .update(ministries)
        .set({
          name: b.name !== undefined ? String(b.name).trim() || existing.name : existing.name,
          code: b.code !== undefined ? String(b.code).trim() || existing.code : existing.code,
          sector: b.sector !== undefined ? String(b.sector).trim() : existing.sector,
          contactPerson: b.contactPerson !== undefined ? String(b.contactPerson).trim() : existing.contactPerson,
          phone: b.phone !== undefined ? String(b.phone).trim() : existing.phone,
          email: b.email !== undefined ? String(b.email).trim() : existing.email,
          address: b.address !== undefined ? String(b.address).trim() : existing.address,
          departments: Array.isArray(b.departments)
            ? b.departments.map((d) => String(d).trim()).filter(Boolean).slice(0, 30)
            : existing.departments,
          isActive: b.isActive !== undefined ? Boolean(b.isActive) : existing.isActive,
          notes: b.notes !== undefined ? String(b.notes).trim() : existing.notes,
          version: existing.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(ministries.id, existing.id))
        .returning();

      await notifyAdminsPg(emp, {
        kind: 'edit',
        title: `تعديل بيانات وزارة: ${updated.name}`,
        message: `قام ${emp.fullName} بتعديل بيانات (${updated.code} - ${updated.name}).`,
        targetSection: 'ministries',
        targetRef: updated.name,
      });
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'تعديل بيانات وزارة',
        module: 'ministries',
        targetType: 'ministry',
        targetId: updated.id,
        details: updated.name,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      await syncMinistry(updated.id);
      void syncLocalOfficeMirrorFromPg();
      res.json({
        ministry: { ...updated, createdAt: updated.createdAt.toISOString(), updatedAt: updated.updatedAt.toISOString() },
      });
    })
  );

  app.delete(
    '/api/ministries/:id',
    requireAuth,
    requireAnyPerm(['ministries.manage', 'employees.manage']),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const [target] = await db.select().from(ministries).where(eq(ministries.id, String(req.params.id))).limit(1);
      if (!target) {
        res.status(404).json({ error: 'الوزارة غير موجودة.' });
        return;
      }
      const linked = await db.select({ id: requests.id }).from(requests).where(eq(requests.ministryId, target.id)).limit(1);
      if (linked.length > 0) {
        res.status(400).json({ error: 'لا يمكن حذف وزارة مرتبطة بطلبات حالية.' });
        return;
      }
      const trashId = crypto.randomUUID();
      await db.transaction(async (tx) => {
        await tx.insert(trashItems).values({
          id: trashId,
          entityType: 'ministry',
          entityId: target.id,
          title: target.name,
          subtitle: `${target.code} · ${target.sector}`,
          payload: { ...target, createdAt: target.createdAt.toISOString(), updatedAt: target.updatedAt.toISOString() },
          deletedByUid: emp.uid,
          deletedByName: emp.fullName,
          deletedByJobTitle: emp.jobTitle,
          deletedByRole: emp.role,
        });
        await tx.delete(ministries).where(eq(ministries.id, target.id));
      });
      await notifyAdminsPg(emp, {
        kind: 'delete',
        urgent: true,
        title: `نقل وزارة إلى سلة المهملات: ${target.name}`,
        message: `حذف ${emp.fullName} الوزارة "${target.name}".`,
        targetSection: 'trash',
        targetRef: trashId,
      });
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'نقل وزارة إلى سلة المهملات',
        module: 'ministries',
        targetType: 'ministry',
        targetId: target.id,
        details: target.name,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      void syncLocalOfficeMirrorFromPg();
      res.json({ ok: true, trashedId: trashId });
    })
  );

  // --- WhatsApp groups, message templates and usage log ---
  // Groups only open official invite links; nothing is ever sent automatically (staff paste and send by hand).
  const resolveWhatsAppGroupInput = async (
    data: z.infer<typeof WhatsAppGroupSchema>,
    res: Response
  ): Promise<{ ministryId: string | null; entityName: string; requestType: string } | null> => {
    const requestType = data.requestType && data.requestType !== 'general' ? data.requestType : '';
    if (requestType && !WHATSAPP_GROUP_REQUEST_TYPES.has(requestType)) {
      res.status(400).json({ error: 'نوع الطلب المختار غير صالح.' });
      return null;
    }
    if (data.groupType === 'default') {
      return { ministryId: null, entityName: '', requestType: '' };
    }
    if (data.groupType === 'request_type') {
      if (!requestType) {
        res.status(400).json({ error: 'اختر نوع الطلب المرتبط بالمجموعة.' });
        return null;
      }
      return { ministryId: null, entityName: '', requestType };
    }
    if (data.ministryId) {
      const [min] = await db.select().from(ministries).where(eq(ministries.id, data.ministryId)).limit(1);
      if (!min) {
        res.status(400).json({ error: 'الوزارة أو الجهة المختارة غير موجودة.' });
        return null;
      }
      return { ministryId: min.id, entityName: min.name, requestType };
    }
    if (data.groupType === 'ministry') {
      res.status(400).json({ error: 'اختر الوزارة المرتبطة بالمجموعة.' });
      return null;
    }
    if (!data.entityName) {
      res.status(400).json({ error: 'اختر جهة من القائمة أو اكتب اسم الجهة المرتبطة بالمجموعة.' });
      return null;
    }
    return { ministryId: null, entityName: data.entityName, requestType };
  };

  // Only one default group per ministry / entity: clear the flag on the others in the same transaction.
  const clearOtherWhatsAppDefaults = async (
    tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
    keepId: string,
    link: { ministryId: string | null; entityName: string }
  ) => {
    const sameTarget = link.ministryId
      ? eq(whatsappGroups.ministryId, link.ministryId)
      : and(sql`${whatsappGroups.ministryId} is null`, eq(whatsappGroups.entityName, link.entityName));
    await tx
      .update(whatsappGroups)
      .set({ isDefault: false })
      .where(and(sameTarget, sql`${whatsappGroups.id} <> ${keepId}`, eq(whatsappGroups.isDefault, true)));
  };

  const groupAuditDetails = (g: { name: string; entityName: string; groupType: string }) =>
    `${g.name} · ${g.entityName || g.groupType}`;

  app.post(
    '/api/whatsapp-groups',
    requireAuth,
    requirePerm('whatsapp.create'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const parsed = WhatsAppGroupSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات المجموعة غير صالحة.' });
        return;
      }
      const link = await resolveWhatsAppGroupInput(parsed.data, res);
      if (!link) return;
      const id = crypto.randomUUID();
      const inserted = await db.transaction(async (tx) => {
        const [row] = await tx
          .insert(whatsappGroups)
          .values({
            id,
            name: parsed.data.name,
            groupType: parsed.data.groupType,
            ministryId: link.ministryId,
            entityName: link.entityName,
            purpose: parsed.data.purpose,
            requestType: link.requestType,
            description: parsed.data.description,
            inviteUrl: parsed.data.inviteUrl,
            isActive: parsed.data.isActive,
            isDefault: parsed.data.isDefault,
            notes: parsed.data.notes,
            createdByUid: emp.uid,
            createdByName: emp.fullName,
            updatedByUid: emp.uid,
            updatedByName: emp.fullName,
          })
          .returning();
        if (row.isDefault) await clearOtherWhatsAppDefaults(tx, row.id, link);
        return row;
      });
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'إضافة مجموعة واتساب',
        module: 'whatsapp',
        targetType: 'whatsapp_group',
        targetId: inserted.id,
        details: groupAuditDetails(inserted),
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      res.json({ group: mapWhatsAppGroupRow(inserted) });
    })
  );

  app.put(
    '/api/whatsapp-groups/:id',
    requireAuth,
    requirePerm('whatsapp.edit'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const parsed = WhatsAppGroupSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات المجموعة غير صالحة.' });
        return;
      }
      const [existing] = await db
        .select()
        .from(whatsappGroups)
        .where(eq(whatsappGroups.id, String(req.params.id)))
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'المجموعة غير موجودة.' });
        return;
      }
      const link = await resolveWhatsAppGroupInput(parsed.data, res);
      if (!link) return;
      const updated = await db.transaction(async (tx) => {
        const [row] = await tx
          .update(whatsappGroups)
          .set({
            name: parsed.data.name,
            groupType: parsed.data.groupType,
            ministryId: link.ministryId,
            entityName: link.entityName,
            purpose: parsed.data.purpose,
            requestType: link.requestType,
            description: parsed.data.description,
            inviteUrl: parsed.data.inviteUrl,
            isActive: parsed.data.isActive,
            isDefault: parsed.data.isDefault,
            notes: parsed.data.notes,
            updatedByUid: emp.uid,
            updatedByName: emp.fullName,
            updatedAt: new Date(),
          })
          .where(eq(whatsappGroups.id, existing.id))
          .returning();
        if (row.isDefault) await clearOtherWhatsAppDefaults(tx, row.id, link);
        return row;
      });
      const toggled = existing.isActive !== updated.isActive;
      const madeDefault = !existing.isDefault && updated.isDefault;
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: toggled
          ? updated.isActive
            ? 'تفعيل مجموعة واتساب'
            : 'تعطيل مجموعة واتساب'
          : madeDefault
            ? 'تعيين مجموعة واتساب افتراضية'
            : 'تعديل مجموعة واتساب',
        module: 'whatsapp',
        targetType: 'whatsapp_group',
        targetId: updated.id,
        details: groupAuditDetails(updated),
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      res.json({ group: mapWhatsAppGroupRow(updated) });
    })
  );

  app.delete(
    '/api/whatsapp-groups/:id',
    requireAuth,
    requirePerm('whatsapp.delete'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const [deleted] = await db
        .delete(whatsappGroups)
        .where(eq(whatsappGroups.id, String(req.params.id)))
        .returning();
      if (!deleted) {
        res.status(404).json({ error: 'المجموعة غير موجودة.' });
        return;
      }
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'حذف مجموعة واتساب',
        module: 'whatsapp',
        targetType: 'whatsapp_group',
        targetId: deleted.id,
        details: groupAuditDetails(deleted),
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      res.json({ ok: true });
    })
  );

  app.post(
    '/api/whatsapp-templates',
    requireAuth,
    requirePerm('whatsapp.templates'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const parsed = WhatsAppTemplateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات القالب غير صالحة.' });
        return;
      }
      const [inserted] = await db
        .insert(whatsappTemplates)
        .values({
          id: crypto.randomUUID(),
          ...parsed.data,
          isSystem: false,
          createdByUid: emp.uid,
          createdByName: emp.fullName,
          updatedByUid: emp.uid,
          updatedByName: emp.fullName,
        })
        .returning();
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'إضافة قالب رسالة واتساب',
        module: 'whatsapp',
        targetType: 'whatsapp_template',
        targetId: inserted.id,
        details: inserted.name,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      res.json({ template: mapWhatsAppTemplateRow(inserted) });
    })
  );

  app.put(
    '/api/whatsapp-templates/:id',
    requireAuth,
    requirePerm('whatsapp.templates'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const parsed = WhatsAppTemplateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات القالب غير صالحة.' });
        return;
      }
      const [updated] = await db
        .update(whatsappTemplates)
        .set({ ...parsed.data, updatedByUid: emp.uid, updatedByName: emp.fullName, updatedAt: new Date() })
        .where(eq(whatsappTemplates.id, String(req.params.id)))
        .returning();
      if (!updated) {
        res.status(404).json({ error: 'القالب غير موجود.' });
        return;
      }
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'تعديل قالب رسالة واتساب',
        module: 'whatsapp',
        targetType: 'whatsapp_template',
        targetId: updated.id,
        details: updated.name,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      res.json({ template: mapWhatsAppTemplateRow(updated) });
    })
  );

  app.delete(
    '/api/whatsapp-templates/:id',
    requireAuth,
    requirePerm('whatsapp.templates'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const [target] = await db
        .select()
        .from(whatsappTemplates)
        .where(eq(whatsappTemplates.id, String(req.params.id)))
        .limit(1);
      if (!target) {
        res.status(404).json({ error: 'القالب غير موجود.' });
        return;
      }
      if (target.isSystem) {
        res.status(400).json({ error: 'لا يمكن حذف القوالب الأساسية، يمكنك تعديلها أو تعطيلها.' });
        return;
      }
      await db.delete(whatsappTemplates).where(eq(whatsappTemplates.id, target.id));
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'حذف قالب رسالة واتساب',
        module: 'whatsapp',
        targetType: 'whatsapp_template',
        targetId: target.id,
        details: target.name,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      res.json({ ok: true });
    })
  );

  // Records that an employee opened a group or copied a message. This is NOT proof that anything was sent.
  app.post(
    '/api/whatsapp/events',
    requireAuth,
    requirePerm('whatsapp.open'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const parsed = WhatsAppEventSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'بيانات العملية غير صالحة.' });
        return;
      }
      const { action, groupId, requestId, ministryId, context } = parsed.data;
      const [group] = groupId
        ? await db.select().from(whatsappGroups).where(eq(whatsappGroups.id, groupId)).limit(1)
        : [];
      if (action === 'open' && (!group || !group.isActive)) {
        res.status(400).json({ error: 'المجموعة غير موجودة أو غير نشطة.' });
        return;
      }
      const [reqRow] = requestId
        ? await db
            .select({ requestNumber: requests.requestNumber })
            .from(requests)
            .where(eq(requests.id, requestId))
            .limit(1)
        : [];
      const [minRow] = ministryId
        ? await db.select({ name: ministries.name }).from(ministries).where(eq(ministries.id, ministryId)).limit(1)
        : [];
      const parts = [
        group ? `المجموعة: ${group.name}` : '',
        minRow ? `الجهة: ${minRow.name}` : group?.entityName ? `الجهة: ${group.entityName}` : '',
        reqRow ? `الطلب: ${reqRow.requestNumber}` : '',
        context ? `من: ${context}` : '',
        '(لا يعني ذلك أن الرسالة أُرسلت فعلياً)',
      ].filter(Boolean);
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: action === 'open' ? 'فتح مجموعة واتساب' : 'نسخ نص مراسلة واتساب',
        module: 'whatsapp',
        targetType: requestId ? 'request' : 'whatsapp_group',
        targetId: requestId || groupId || '',
        details: parts.join(' · '),
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      res.json({ ok: true });
    })
  );

  // --- Secretariats & Departments Management ---
  app.get(
    '/api/secretariats',
    requireAuth,
    asyncHandler(async (_req, res) => {
      await ensurePgBootstrapDefaults();
      const rows = await db.select().from(secretariats);
      res.json({
        secretariats: rows.map((s) => ({
          ...s,
          createdAt: s.createdAt.toISOString(),
          updatedAt: s.updatedAt.toISOString(),
        })),
      });
    })
  );

  app.post(
    '/api/secretariats',
    requireAuth,
    requireAnyPerm(['secretariats.manage', 'settings.manage']),
    asyncHandler(async (req, res) => {
      const b = req.body as { code?: string; name?: string; description?: string; leaderUid?: string };
      const name = String(b.name || '').trim();
      const code = String(b.code || `SEC-${Date.now().toString().slice(-4)}`).trim();
      if (!name) {
        res.status(400).json({ error: 'اسم الأمانة مطلوب.' });
        return;
      }
      const [created] = await db
        .insert(secretariats)
        .values({
          id: crypto.randomUUID(),
          code,
          name,
          description: String(b.description || '').trim(),
          leaderUid: String(b.leaderUid || '').trim(),
          isActive: true,
        })
        .returning();
      await appendAuditPg({
        actorUid: req.employee!.uid,
        actorUsername: req.employee!.username,
        actorName: req.employee!.fullName,
        action: 'إنشاء أمانة / قسم جديد',
        module: 'secretariats',
        targetType: 'secretariat',
        targetId: created.id,
        details: `${created.code} - ${created.name}`,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      res.json({
        secretariat: { ...created, createdAt: created.createdAt.toISOString(), updatedAt: created.updatedAt.toISOString() },
      });
    })
  );

  app.put(
    '/api/secretariats/:id',
    requireAuth,
    requireAnyPerm(['secretariats.manage', 'settings.manage']),
    asyncHandler(async (req, res) => {
      const [existing] = await db.select().from(secretariats).where(eq(secretariats.id, String(req.params.id))).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'الأمانة غير موجودة.' });
        return;
      }
      const b = req.body as { name?: string; code?: string; description?: string; leaderUid?: string; isActive?: boolean };
      const [updated] = await db
        .update(secretariats)
        .set({
          name: b.name !== undefined ? String(b.name).trim() || existing.name : existing.name,
          code: b.code !== undefined ? String(b.code).trim() || existing.code : existing.code,
          description: b.description !== undefined ? String(b.description).trim() : existing.description,
          leaderUid: b.leaderUid !== undefined ? String(b.leaderUid).trim() : existing.leaderUid,
          isActive: b.isActive !== undefined ? Boolean(b.isActive) : existing.isActive,
          version: existing.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(secretariats.id, existing.id))
        .returning();
      await appendAuditPg({
        actorUid: req.employee!.uid,
        actorUsername: req.employee!.username,
        actorName: req.employee!.fullName,
        action: existing.isActive && !updated.isActive ? 'تعطيل أمانة / قسم' : 'تعديل أمانة / قسم',
        module: 'secretariats',
        targetType: 'secretariat',
        targetId: updated.id,
        details: `${updated.code} - ${updated.name}`,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        prevValues: { name: existing.name, code: existing.code, isActive: existing.isActive, leaderUid: existing.leaderUid },
        newValues: { name: updated.name, code: updated.code, isActive: updated.isActive, leaderUid: updated.leaderUid },
      });
      res.json({
        secretariat: { ...updated, createdAt: updated.createdAt.toISOString(), updatedAt: updated.updatedAt.toISOString() },
      });
    })
  );

  // --- Electronic Archive (PDF / DOCX / Image / Video + Legacy Folder Batch) ---
  app.post(
    '/api/archive',
    requireAuth,
    requirePerm('archive.upload'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const b = req.body as {
        requestType?: string;
        ministryName?: string;
        requestNumber?: string;
        citizenName?: string;
        monthFolder?: string;
        fileName?: string;
        fileSize?: number;
        dataUrl?: string;
        notes?: string;
      };
      if (!b.fileName || !b.dataUrl) {
        res.status(400).json({ error: 'يرجى تحديد الملف المراد أرشفته.' });
        return;
      }
      const nowIso = new Date().toISOString();
      const monthFolder = (b.monthFolder || nowIso.slice(0, 7)).trim();
      const ministryName = (b.ministryName || 'عام').trim();
      const requestType = (b.requestType || 'طلب').trim();
      const requestNumber = (b.requestNumber || 'بدون-رقم').trim();

      const { archivePath, relFilePath, savedFileName, fileSizeBytes } = saveArchiveBinaryFile({
        ministryName,
        requestType,
        monthFolder,
        requestNumber,
        fileName: b.fileName,
        dataUrl: b.dataUrl,
      });

      const dataMimeMatch = /^data:([a-zA-Z0-9.+/-]+);base64,/.exec(b.dataUrl.trim());
      const verifiedMime = (dataMimeMatch?.[1] || 'application/octet-stream').toLowerCase();
      const derivedFormat: 'pdf' | 'docx' | 'image' | 'video' = verifiedMime.startsWith('image/')
        ? 'image'
        : verifiedMime.startsWith('video/')
          ? 'video'
          : verifiedMime === 'application/pdf'
            ? 'pdf'
            : 'docx';

      const [docItem] = await db
        .insert(archiveDocs)
        .values({
          id: crypto.randomUUID(),
          archivePath,
          relFilePath,
          monthFolder,
          requestType,
          ministryName,
          requestNumber,
          citizenName: (b.citizenName || '').trim(),
          fileName: savedFileName,
          fileFormat: derivedFormat,
          mimeType: verifiedMime,
          fileSize: fileSizeBytes || Number(b.fileSize) || b.dataUrl.length,
          uploadedByUid: emp.uid,
          uploadedByName: emp.fullName,
          notes: (b.notes || '').trim(),
          sourceType: 'manual',
        })
        .returning();

      const [linkedReq] = await db
        .select()
        .from(requests)
        .where(eq(requests.requestNumber, requestNumber))
        .limit(1);
      if (linkedReq?.assignedToUid && linkedReq.assignedToUid !== emp.uid) {
        const [targetEmp] = await db
          .select()
          .from(employees)
          .where(eq(employees.uid, linkedReq.assignedToUid))
          .limit(1);
        if (targetEmp) {
          await pushNotificationPg({
            recipientUid: targetEmp.uid,
            recipientName: targetEmp.fullName,
            senderUid: emp.uid,
            senderName: emp.fullName,
            senderJobTitle: emp.jobTitle,
            category: 'archive_shared',
            priority: 'عادي',
            title: `مرفق أرشيفي جديد للطلب (${requestNumber})`,
            message: `تم حفظ الملف "${savedFileName}" في أرشيف ${ministryName} / ${requestType}`,
            targetSection: 'archive',
            targetRef: requestNumber,
          });
        }
      }

      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'أرشفة مستند محلياً',
        module: 'archive',
        targetType: 'archive',
        targetId: docItem.id,
        details: archivePath,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      void syncLocalOfficeMirrorFromPg();
      res.json({ archiveDoc: { ...docItem, createdAt: docItem.createdAt.toISOString() } });
    })
  );

  app.post(
    '/api/archive/legacy',
    requireAuth,
    requirePerm('archive.upload'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const b = req.body as {
        batchName?: string;
        relativeFolderParts?: string[];
        monthFolder?: string;
        ministryName?: string;
        requestType?: string;
        fileName?: string;
        fileSize?: number;
        dataUrl?: string;
        notes?: string;
        skipSync?: boolean;
      };
      if (!b.fileName || !b.dataUrl) {
        res.status(400).json({ error: 'بيانات الملف مطلوبة.' });
        return;
      }
      const nowIso = new Date().toISOString();
      const batchName = (b.batchName || `أرشيف_سابق_${nowIso.slice(0, 4)}`).trim();
      const monthFolder = /^\d{4}-\d{2}$/.test(String(b.monthFolder || '').trim())
        ? String(b.monthFolder).trim()
        : nowIso.slice(0, 7);
      const relativeParts = Array.isArray(b.relativeFolderParts) ? b.relativeFolderParts.map((p) => String(p || '')) : [];

      const { archivePath, relFilePath, savedFileName, fileSizeBytes, cleanSubPath } = saveLegacyArchiveBinaryFile({
        batchFolder: batchName,
        relativeFolderParts: relativeParts,
        fileName: b.fileName,
        dataUrl: b.dataUrl,
      });

      const dataMimeMatch = /^data:([a-zA-Z0-9.+/-]+);base64,/.exec(b.dataUrl.trim());
      const verifiedMime = (dataMimeMatch?.[1] || 'application/octet-stream').toLowerCase();
      const derivedFormat: 'pdf' | 'docx' | 'image' | 'video' = verifiedMime.startsWith('image/')
        ? 'image'
        : verifiedMime.startsWith('video/')
          ? 'video'
          : verifiedMime === 'application/pdf'
            ? 'pdf'
            : 'docx';

      const ministryLabel = (b.ministryName || '').trim() || relativeParts[0]?.trim() || 'الأرشيف القديم';
      const requestTypeLabel = (b.requestType || 'أرشيف قديم').trim();

      const [docItem] = await db
        .insert(archiveDocs)
        .values({
          id: crypto.randomUUID(),
          archivePath,
          relFilePath,
          monthFolder,
          requestType: requestTypeLabel,
          ministryName: ministryLabel,
          requestNumber: cleanSubPath || batchName,
          citizenName: '',
          fileName: savedFileName,
          fileFormat: derivedFormat,
          mimeType: verifiedMime,
          fileSize: fileSizeBytes || Number(b.fileSize) || b.dataUrl.length,
          uploadedByUid: emp.uid,
          uploadedByName: emp.fullName,
          notes: (b.notes || `استيراد أرشيف قديم (${batchName})`).trim(),
          sourceType: 'legacy_import',
          legacyBatchName: batchName,
          relativeSubPath: cleanSubPath,
        })
        .returning();

      if (!b.skipSync) void syncLocalOfficeMirrorFromPg();
      res.json({ archiveDoc: { ...docItem, createdAt: docItem.createdAt.toISOString() } });
    })
  );

  app.post(
    '/api/archive/legacy-finalize',
    requireAuth,
    requirePerm('archive.upload'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const batchName = String(req.body?.batchName || 'أرشيف قديم').trim();
      const uploadedCount = Number(req.body?.uploadedCount) || 0;
      const skippedCount = Number(req.body?.skippedCount) || 0;
      if (uploadedCount > 0) {
        await notifyAdminsPg(emp, {
          kind: 'edit',
          title: `رفع أرشيف قديم (${uploadedCount} ملف)`,
          message: `رفع ${emp.fullName} دفعة أرشيف قديم بعنوان "${batchName}" (${uploadedCount} ملف).`,
          targetSection: 'archive',
          targetRef: batchName,
        });
        await appendAuditPg({
          actorUid: emp.uid,
          actorUsername: emp.username,
          actorName: emp.fullName,
          action: 'رفع ملفات ومجلدات أرشيف قديم',
          module: 'archive',
          targetType: 'archive',
          targetId: 'legacy_batch',
          details: `${batchName}: ${uploadedCount} ملف (تخطي ${skippedCount})`,
          ipAddress: getClientIp(req),
          userAgent: getUserAgent(req),
        });
      }
      void syncLocalOfficeMirrorFromPg();
      res.json({ ok: true });
    })
  );

  app.get(
    '/api/archive/:id/file',
    requireAuth,
    requirePerm('archive.view'),
    asyncHandler(async (req, res) => {
      const [item] = await db.select().from(archiveDocs).where(eq(archiveDocs.id, String(req.params.id))).limit(1);
      if (!item) {
        res.status(404).json({ error: 'الملف غير موجود.' });
        return;
      }
      const absPath = resolveInsideOffice(item.relFilePath);
      if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
        res.status(404).json({ error: 'الملف غير موجود على القرص المحلي.' });
        return;
      }
      if (req.query.raw === '1') {
        res.download(absPath, item.fileName);
        return;
      }
      const b64 = fs.readFileSync(absPath).toString('base64');
      res.json({ dataUrl: `data:${item.mimeType};base64,${b64}`, fileName: item.fileName, mimeType: item.mimeType });
    })
  );

  app.delete(
    '/api/archive/:id',
    requireAuth,
    requirePerm('archive.delete'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const [item] = await db.select().from(archiveDocs).where(eq(archiveDocs.id, String(req.params.id))).limit(1);
      if (!item) {
        res.status(404).json({ error: 'المستند الأرشيفي غير موجود.' });
        return;
      }
      const trashId = crypto.randomUUID();
      await db.transaction(async (tx) => {
        await tx.insert(trashItems).values({
          id: trashId,
          entityType: 'archive',
          entityId: item.id,
          title: item.fileName,
          subtitle: `${item.ministryName} · ${item.requestType} · ${item.requestNumber}`,
          payload: { ...item, createdAt: item.createdAt.toISOString() },
          deletedByUid: emp.uid,
          deletedByName: emp.fullName,
          deletedByJobTitle: emp.jobTitle,
          deletedByRole: emp.role,
        });
        await tx.delete(archiveDocs).where(eq(archiveDocs.id, item.id));
      });
      await notifyAdminsPg(emp, {
        kind: 'delete',
        urgent: true,
        title: `نقل مستند أرشيفي إلى سلة المهملات: ${item.fileName}`,
        message: `حذف ${emp.fullName} الملف "${item.fileName}".`,
        targetSection: 'trash',
        targetRef: trashId,
      });
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'نقل مستند أرشيفي إلى سلة المهملات',
        module: 'archive',
        targetType: 'archive',
        targetId: item.id,
        details: item.archivePath,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      void syncLocalOfficeMirrorFromPg();
      res.json({ ok: true, trashedId: trashId });
    })
  );

  // --- Letters & Templates & Printing ---
  app.post(
    '/api/letter-templates',
    requireAuth,
    requirePerm('letters.templates'),
    asyncHandler(async (req, res) => {
      const b = req.body as Record<string, unknown>;
      const [{ count }] = await db.select({ count: sql<number>`count(*)::int` }).from(letterTemplates);
      const [tpl] = await db
        .insert(letterTemplates)
        .values({
          id: crypto.randomUUID(),
          name: String(b.name || '').trim() || 'قالب خطاب رسمي',
          category: String(b.category || 'عام').trim(),
          officeTitle: String(b.officeTitle || '').trim(),
          deputyName: String(b.deputyName || '').trim(),
          headerSubtitle: String(b.headerSubtitle || '').trim(),
          bodyTemplate: String(b.bodyTemplate || ''),
          signatureTitle: String(b.signatureTitle || '').trim(),
          footerText: String(b.footerText || '').trim(),
          isDefault: count === 0,
          updatedByUid: req.employee!.uid,
        })
        .returning();
      await appendAuditPg({
        actorUid: req.employee!.uid,
        actorUsername: req.employee!.username,
        actorName: req.employee!.fullName,
        action: 'إنشاء قالب خطاب',
        module: 'letters',
        targetType: 'letter_template',
        targetId: tpl.id,
        details: tpl.name,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      void syncLocalOfficeMirrorFromPg();
      res.json({ template: { ...tpl, createdAt: tpl.createdAt.toISOString(), updatedAt: tpl.updatedAt.toISOString() } });
    })
  );

  app.delete(
    '/api/letter-templates/:id',
    requireAuth,
    requirePerm('letters.templates'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const [tpl] = await db
        .select()
        .from(letterTemplates)
        .where(eq(letterTemplates.id, String(req.params.id)))
        .limit(1);
      if (!tpl) {
        res.status(404).json({ error: 'القالب غير موجود.' });
        return;
      }
      const trashId = crypto.randomUUID();
      await db.transaction(async (tx) => {
        await tx.insert(trashItems).values({
          id: trashId,
          entityType: 'letter_template',
          entityId: tpl.id,
          title: tpl.name,
          subtitle: `${tpl.category} · ${tpl.officeTitle}`,
          payload: { ...tpl, createdAt: tpl.createdAt.toISOString(), updatedAt: tpl.updatedAt.toISOString() },
          deletedByUid: emp.uid,
          deletedByName: emp.fullName,
          deletedByJobTitle: emp.jobTitle,
          deletedByRole: emp.role,
        });
        await tx.delete(letterTemplates).where(eq(letterTemplates.id, tpl.id));
      });
      await notifyAdminsPg(emp, {
        kind: 'delete',
        urgent: true,
        title: `نقل قالب خطاب إلى سلة المهملات: ${tpl.name}`,
        message: `حذف ${emp.fullName} قالب الخطاب "${tpl.name}".`,
        targetSection: 'trash',
        targetRef: trashId,
      });
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'نقل قالب خطاب إلى سلة المهملات',
        module: 'letters',
        targetType: 'letter_template',
        targetId: tpl.id,
        details: tpl.name,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      void syncLocalOfficeMirrorFromPg();
      res.json({ ok: true, trashedId: trashId });
    })
  );

  app.post(
    '/api/printed-documents',
    requireAuth,
    requirePerm('letters.design'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const b = req.body as Record<string, unknown>;
      const [docItem] = await db
        .insert(printedDocs)
        .values({
          id: crypto.randomUUID(),
          referenceNumber: String(b.referenceNumber || `REF-${Date.now()}`).trim(),
          title: String(b.title || 'خطاب رسمي').trim(),
          requestId: String(b.requestId || ''),
          requestNumber: String(b.requestNumber || ''),
          citizenName: String(b.citizenName || ''),
          ministryName: String(b.ministryName || ''),
          renderedContent: String(b.renderedContent || ''),
          officeTitle: String(b.officeTitle || ''),
          deputyName: String(b.deputyName || ''),
          signatureTitle: String(b.signatureTitle || ''),
          footerText: String(b.footerText || ''),
          status: 'pending_print',
          createdByUid: emp.uid,
          createdByName: emp.fullName,
          printedByUid: '',
          printedByName: '',
          printCount: 0,
        })
        .returning();

      await db
        .update(employees)
        .set({
          lettersCreatedCount: sql`${employees.lettersCreatedCount} + 1`,
          lastActivityAt: new Date(),
          lastActivityLabel: `تحرير خطاب: ${docItem.referenceNumber}`,
        })
        .where(eq(employees.uid, emp.uid));

      const allEmps = await db.select().from(employees).where(eq(employees.status, 'active'));
      for (const officer of allEmps) {
        if (officer.uid !== emp.uid && (officer.role === 'printing' || officer.permissions.includes('printing.execute'))) {
          await pushNotificationPg({
            recipientUid: officer.uid,
            recipientName: officer.fullName,
            senderUid: emp.uid,
            senderName: emp.fullName,
            senderJobTitle: emp.jobTitle,
            category: 'letter_print',
            priority: 'عادي',
            title: `خطاب جاهز للطباعة (${docItem.referenceNumber})`,
            message: `الموضوع: ${docItem.title}`,
            targetSection: 'letters',
            targetRef: docItem.referenceNumber,
          });
        }
      }

      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'تحرير واعتماد خطاب',
        module: 'letters',
        targetType: 'printed_document',
        targetId: docItem.id,
        details: docItem.referenceNumber,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      // Smart Archive: the approved letter is archived automatically (final, locked, linked to its request and ministry).
      void (async () => {
        const ministry = docItem.ministryName ? (await db.select().from(ministries).where(eq(ministries.name, docItem.ministryName)).limit(1))[0] : undefined;
        await archiveGenerated({
          fileName: `خطاب ${docItem.referenceNumber.replace(/[\\/]/g, '-')}.docx`, buffer: await letterToDocx({ title: docItem.title, ref: docItem.referenceNumber, body: docItem.renderedContent, officeTitle: docItem.officeTitle, deputyName: docItem.deputyName, signatureTitle: docItem.signatureTitle, footer: docItem.footerText }),
          emp: { uid: emp.uid, fullName: emp.fullName }, section: 'letters', title: docItem.title, docType: 'خطاب رسمي', category: 'خطاب صادر', ministryId: ministry?.id ?? null, dedupe: { type: 'letter', id: docItem.id },
          links: [{ type: 'letter', id: docItem.id, label: docItem.referenceNumber }, ...(docItem.requestId ? [{ type: 'request', id: docItem.requestId, label: docItem.requestNumber }] : []), ...(ministry ? [{ type: 'ministry', id: ministry.id, label: ministry.name }] : []), { type: 'outgoing', id: docItem.referenceNumber, label: docItem.referenceNumber }],
        });
      })();
      void syncLocalOfficeMirrorFromPg();
      res.json({
        printedDoc: { ...docItem, createdAt: docItem.createdAt.toISOString(), updatedAt: docItem.updatedAt.toISOString() },
      });
    })
  );

  app.post(
    '/api/printed-documents/:id/print',
    requireAuth,
    requirePerm('printing.execute'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      if ((await dmsQuery('SELECT 1 FROM corr_issues WHERE id=$1', [req.params.id])).length) {
        res.status(409).json({ error: 'اطبع نسخة التسليم التي لها كود من شاشة الصادر.' });
        return;
      }
      const [existing] = await db.select().from(printedDocs).where(eq(printedDocs.id, String(req.params.id))).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'المستند غير موجود.' });
        return;
      }
      const [updated] = await db
        .update(printedDocs)
        .set({
          status: 'printed',
          printedByUid: emp.uid,
          printedByName: emp.fullName,
          printCount: existing.printCount + 1,
          updatedAt: new Date(),
        })
        .where(eq(printedDocs.id, existing.id))
        .returning();

      await db
        .update(employees)
        .set({
          printsCount: sql`${employees.printsCount} + 1`,
          lastActivityAt: new Date(),
          lastActivityLabel: `طباعة خطاب: ${updated.referenceNumber}`,
        })
        .where(eq(employees.uid, emp.uid));

      await notifyAdminsPg(emp, {
        kind: 'edit',
        title: `تحديث وطباعة خطاب (${updated.referenceNumber})`,
        message: `قام ${emp.fullName} بطباعة الخطاب "${updated.title}" (المرة رقم ${updated.printCount}).`,
        targetSection: 'letters',
        targetRef: updated.referenceNumber,
      });
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'طباعة مستند رسمي',
        module: 'letters',
        targetType: 'printed_document',
        targetId: updated.id,
        details: updated.referenceNumber,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      void syncLocalOfficeMirrorFromPg();
      res.json({
        printedDoc: { ...updated, createdAt: updated.createdAt.toISOString(), updatedAt: updated.updatedAt.toISOString() },
      });
    })
  );

  app.delete(
    '/api/printed-documents/:id',
    requireAuth,
    requireAnyPerm(['letters.design', 'printing.execute', 'employees.manage']),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      if ((await dmsQuery('SELECT 1 FROM corr_issues WHERE id=$1', [req.params.id])).length) {
        res.status(409).json({ error: 'استخدم إجراء إلغاء الخطاب من سجل الصادر.' });
        return;
      }
      const [target] = await db.select().from(printedDocs).where(eq(printedDocs.id, String(req.params.id))).limit(1);
      if (!target) {
        res.status(404).json({ error: 'الخطاب غير موجود.' });
        return;
      }
      const trashId = crypto.randomUUID();
      await db.transaction(async (tx) => {
        await tx.insert(trashItems).values({
          id: trashId,
          entityType: 'printed_document',
          entityId: target.id,
          title: `${target.referenceNumber} · ${target.title}`,
          subtitle: `${target.citizenName || '—'} · ${target.ministryName || '—'}`,
          payload: { ...target, createdAt: target.createdAt.toISOString(), updatedAt: target.updatedAt.toISOString() },
          deletedByUid: emp.uid,
          deletedByName: emp.fullName,
          deletedByJobTitle: emp.jobTitle,
          deletedByRole: emp.role,
        });
        await tx.delete(printedDocs).where(eq(printedDocs.id, target.id));
      });
      await notifyAdminsPg(emp, {
        kind: 'delete',
        urgent: true,
        title: `نقل خطاب إلى سلة المهملات (${target.referenceNumber})`,
        message: `حذف ${emp.fullName} الخطاب "${target.title}".`,
        targetSection: 'trash',
        targetRef: trashId,
      });
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'نقل خطاب إلى سلة المهملات',
        module: 'letters',
        targetType: 'printed_document',
        targetId: target.id,
        details: target.referenceNumber,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      void syncLocalOfficeMirrorFromPg();
      res.json({ ok: true, trashedId: trashId });
    })
  );

  // --- Employees CRUD (5-Tier RBAC + Strict Privilege Escalation Guard) ---
  app.post(
    '/api/employees',
    requireAuth,
    requirePerm('employees.manage'),
    asyncHandler(async (req, res) => {
      const b = req.body as {
        username?: string;
        password?: string;
        fullName?: string;
        phone?: string;
        nationalId?: string;
        email?: string;
        jobTitle?: string;
        department?: string;
        secretariatId?: string;
        role?: EmployeeRole;
        permissions?: string[];
        notes?: string;
      };

      const cleanUser = (b.username || '').trim().toLowerCase();
      if (cleanUser.length < 2 || /[\s\\/:*?"<>|]/.test(cleanUser)) {
        res.status(400).json({ error: 'اسم المستخدم يجب أن يكون حرفين على الأقل بدون مسافات.' });
        return;
      }
      if (!b.password || b.password.length < 6) {
        res.status(400).json({ error: 'كلمة المرور يجب أن لا تقل عن 6 أحرف.' });
        return;
      }

      const requestedRole = (b.role || 'employee') as EmployeeRole;
      const requestedPerms =
        Array.isArray(b.permissions) && b.permissions.length > 0
          ? normalizePermissionsList(b.permissions)
          : [...(ROLE_DEFAULT_PERMS[requestedRole] || ROLE_DEFAULT_PERMS.employee)];

      const guard = assertCanManageTargetUser({
        actor: req.employee!,
        requestedRole,
        requestedPermissions: requestedPerms,
        requestedSecretariatId: b.secretariatId,
      });
      if (!guard.ok) {
        await appendAuditPg({
          actorUid: req.employee!.uid,
          actorUsername: req.employee!.username,
          actorName: req.employee!.fullName,
          action: 'محاولة تصعيد صلاحيات مرفوضة',
          module: 'security',
          targetType: 'employee',
          targetId: cleanUser,
          details: guard.error,
          ipAddress: getClientIp(req),
          userAgent: getUserAgent(req),
        });
        res.status(guard.status).json({ error: guard.error });
        return;
      }

      const [existingUser] = await db
        .select({ id: employees.id })
        .from(employees)
        .where(eq(employees.username, cleanUser))
        .limit(1);
      if (existingUser) {
        res.status(409).json({ error: 'اسم المستخدم مستخدم بالفعل لموظف آخر.' });
        return;
      }

      const uid = crypto.randomUUID();
      const [inserted] = await db
        .insert(employees)
        .values({
          id: uid,
          uid,
          username: cleanUser,
          email: b.email?.trim() ? b.email.trim().toLowerCase() : null,
          passwordHash: hashPassword(b.password),
          fullName: (b.fullName || '').trim() || cleanUser,
          phone: (b.phone || '').trim(),
          nationalId: (b.nationalId || '').trim(),
          jobTitle: (b.jobTitle || '').trim() || 'موظف',
          department: (b.department || 'مكتب النائب محمد كليب').trim(),
          secretariatId: (b.secretariatId || req.employee!.secretariatId || '').trim() || null,
          role: requestedRole,
          permissions: requestedRole === 'super_admin' ? [...ALL_PERMISSION_KEYS] : requestedPerms,
          status: 'active',
          notes: (b.notes || '').trim(),
          lastActivityLabel: 'إنشاء حساب الموظف',
        })
        .returning();

      const mapped = mapEmployeeRow(inserted);
      await appendAuditPg({
        actorUid: req.employee!.uid,
        actorUsername: req.employee!.username,
        actorName: req.employee!.fullName,
        action: 'إضافة موظف جديد',
        module: 'employees',
        targetType: 'employee',
        targetId: mapped.uid,
        details: `${mapped.fullName} (@${cleanUser}) - ${mapped.role}`,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        newValues: { role: mapped.role, permissions: mapped.permissions },
      });
      void syncLocalOfficeMirrorFromPg();
      res.json({ employee: sanitizeEmployee(mapped) });
    })
  );

  app.put(
    '/api/employees/:id',
    requireAuth,
    asyncHandler(async (req, res) => {
      // Explicitly verify employees.manage (or allow self ONLY for non-privilege fields? No: employee edit requires employees.manage!)
      if (!hasPermission(req.employee!, 'employees.manage')) {
        await appendAuditPg({
          actorUid: req.employee!.uid,
          actorUsername: req.employee!.username,
          actorName: req.employee!.fullName,
          action: 'محاولة تعديل صلاحيات بدون تصريح',
          module: 'security',
          targetType: 'employee',
          targetId: String(req.params.id),
          details: 'تم صد محاولة تعديل حساب أو صلاحيات من مستخدم لا يملك صلاحية الإدارة',
          ipAddress: getClientIp(req),
          userAgent: getUserAgent(req),
        });
        res.status(403).json({ error: 'لا تملك صلاحية تعديل حسابات الموظفين أو صلاحياتهم.' });
        return;
      }

      const [existingRow] = await db
        .select()
        .from(employees)
        .where(eq(employees.id, String(req.params.id)))
        .limit(1);
      if (!existingRow) {
        res.status(404).json({ error: 'الموظف غير موجود.' });
        return;
      }

      const b = req.body as {
        expectedVersion?: number;
        fullName?: string;
        phone?: string;
        nationalId?: string;
        email?: string;
        jobTitle?: string;
        department?: string;
        secretariatId?: string;
        role?: EmployeeRole;
        permissions?: string[];
        status?: 'active' | 'inactive' | 'suspended';
        notes?: string;
      };

      if (Object.prototype.hasOwnProperty.call(b, 'password')) {
        res.status(400).json({
          error: 'تغيير كلمة المرور غير مسموح من شاشة تعديل الموظف. استخدم إعادة تعيين كلمة المرور.',
        });
        return;
      }

      if (b.expectedVersion !== undefined && Number(b.expectedVersion) !== existingRow.version) {
        res.status(409).json({ error: 'تم تعديل بيانات الموظف بواسطة مسؤول آخر.', code: 'CONFLICT_VERSION_MISMATCH' });
        return;
      }

      const nextRole = (b.role || existingRow.role) as EmployeeRole;
      const nextPerms =
        Array.isArray(b.permissions) ? normalizePermissionsList(b.permissions) : existingRow.permissions;

      const guard = assertCanManageTargetUser({
        actor: req.employee!,
        existingTarget: {
          uid: existingRow.uid,
          role: existingRow.role,
          secretariatId: existingRow.secretariatId,
        },
        requestedRole: nextRole,
        requestedPermissions: Array.isArray(b.permissions) ? nextPerms : undefined,
        requestedStatus: b.status || existingRow.status,
        requestedSecretariatId: b.secretariatId,
      });

      if (!guard.ok) {
        await appendAuditPg({
          actorUid: req.employee!.uid,
          actorUsername: req.employee!.username,
          actorName: req.employee!.fullName,
          action: 'محاولة تصعيد صلاحيات مرفوضة',
          module: 'security',
          targetType: 'employee',
          targetId: existingRow.uid,
          details: guard.error,
          ipAddress: getClientIp(req),
          userAgent: getUserAgent(req),
        });
        res.status(guard.status).json({ error: guard.error });
        return;
      }

      const nextStatus = b.status || (existingRow.status as 'active' | 'inactive' | 'suspended');
      const [saved] = await db
        .update(employees)
        .set({
          fullName: b.fullName !== undefined ? b.fullName.trim() : existingRow.fullName,
          phone: b.phone !== undefined ? b.phone.trim() : existingRow.phone,
          nationalId: b.nationalId !== undefined ? b.nationalId.trim() : existingRow.nationalId,
          email: b.email !== undefined ? (b.email.trim() ? b.email.trim().toLowerCase() : null) : existingRow.email,
          jobTitle: b.jobTitle !== undefined ? b.jobTitle.trim() : existingRow.jobTitle,
          department: b.department !== undefined ? b.department.trim() : existingRow.department,
          secretariatId:
            b.secretariatId !== undefined ? b.secretariatId.trim() || null : existingRow.secretariatId,
          role: nextRole,
          permissions: nextRole === 'super_admin' ? [...ALL_PERMISSION_KEYS] : nextPerms,
          status: nextStatus,
          notes: b.notes !== undefined ? b.notes.trim() : existingRow.notes,
          version: existingRow.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(employees.id, existingRow.id))
        .returning();

      if (nextStatus !== 'active') {
        await revokeAllUserSessionsPg(existingRow.uid);
      }

      const mapped = mapEmployeeRow(saved);
      await notifyAdminsPg(req.employee!, {
        kind: 'edit',
        urgent: true,
        title: `تعديل حساب وصلاحيات موظف: ${mapped.fullName}`,
        message: `قام ${req.employee!.fullName} بتعديل حساب @${mapped.username} (الدور: ${mapped.role}، الحالة: ${mapped.status}).`,
        targetSection: 'employees',
        targetRef: mapped.username,
      });
      await appendAuditPg({
        actorUid: req.employee!.uid,
        actorUsername: req.employee!.username,
        actorName: req.employee!.fullName,
        action: 'تحديث بيانات وصلاحيات موظف',
        module: 'employees',
        targetType: 'employee',
        targetId: existingRow.uid,
        details: mapped.fullName,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
        prevValues: { role: existingRow.role, status: existingRow.status },
        newValues: { role: mapped.role, status: mapped.status },
      });
      void syncLocalOfficeMirrorFromPg();
      res.json({ employee: sanitizeEmployee(mapped) });
    })
  );

  app.post(
    '/api/employees/:id/suspend',
    requireAuth,
    requirePerm('employees.manage'),
    asyncHandler(async (req, res) => {
      const [target] = await db.select().from(employees).where(eq(employees.id, String(req.params.id))).limit(1);
      if (!target) {
        res.status(404).json({ error: 'الموظف غير موجود.' });
        return;
      }
      const nextStatus = req.body?.suspend === false ? 'active' : 'suspended';
      const guard = assertCanManageTargetUser({
        actor: req.employee!,
        existingTarget: { uid: target.uid, role: target.role, secretariatId: target.secretariatId },
        requestedRole: target.role,
        requestedStatus: nextStatus,
      });
      if (!guard.ok) {
        res.status(guard.status).json({ error: guard.error });
        return;
      }
      const [updated] = await db
        .update(employees)
        .set({ status: nextStatus, version: target.version + 1, updatedAt: new Date() })
        .where(eq(employees.id, target.id))
        .returning();
      if (nextStatus !== 'active') {
        await revokeAllUserSessionsPg(target.uid);
      }
      await appendAuditPg({
        actorUid: req.employee!.uid,
        actorUsername: req.employee!.username,
        actorName: req.employee!.fullName,
        action: nextStatus === 'active' ? 'إعادة تفعيل حساب موظف' : 'إيقاف حساب موظف وإبطال جلساته',
        module: 'employees',
        targetType: 'employee',
        targetId: target.uid,
        details: `@${target.username}`,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      res.json({ employee: sanitizeEmployee(mapEmployeeRow(updated)) });
    })
  );

  app.post(
    '/api/employees/:id/reset-password',
    requireAuth,
    requirePerm('employees.manage'),
    asyncHandler(async (req, res) => {
      const newPassword = String(req.body?.newPassword || '');
      if (newPassword.length < 6) {
        res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن لا تقل عن 6 أحرف.' });
        return;
      }
      const [target] = await db.select().from(employees).where(eq(employees.id, String(req.params.id))).limit(1);
      if (!target) {
        res.status(404).json({ error: 'الموظف غير موجود.' });
        return;
      }
      const guard = assertCanManageTargetUser({
        actor: req.employee!,
        existingTarget: { uid: target.uid, role: target.role, secretariatId: target.secretariatId },
        requestedRole: target.role,
      });
      if (!guard.ok) {
        res.status(guard.status).json({ error: guard.error });
        return;
      }
      await db
        .update(employees)
        .set({
          passwordHash: hashPassword(newPassword),
          failedLoginAttempts: 0,
          lockedUntil: null,
          version: target.version + 1,
          updatedAt: new Date(),
        })
        .where(eq(employees.id, target.id));
      await revokeAllUserSessionsPg(target.uid);
      await appendAuditPg({
        actorUid: req.employee!.uid,
        actorUsername: req.employee!.username,
        actorName: req.employee!.fullName,
        action: 'إعادة تعيين كلمة مرور موظف',
        module: 'security',
        targetType: 'employee',
        targetId: target.uid,
        details: `@${target.username} (مع إنهاء كافة الجلسات النشطة)`,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      res.json({ ok: true });
    })
  );

  app.delete(
    '/api/employees/:id',
    requireAuth,
    requireSuperAdmin,
    asyncHandler(async (req, res) => {
      const [target] = await db.select().from(employees).where(eq(employees.id, String(req.params.id))).limit(1);
      if (!target) {
        res.status(404).json({ error: 'الموظف غير موجود.' });
        return;
      }
      if (target.uid === req.employee!.uid) {
        res.status(400).json({ error: 'لا يمكنك حذف حسابك النشط.' });
        return;
      }
      await db.delete(employees).where(eq(employees.id, target.id));
      await appendAuditPg({
        actorUid: req.employee!.uid,
        actorUsername: req.employee!.username,
        actorName: req.employee!.fullName,
        action: 'حذف حساب موظف',
        module: 'employees',
        targetType: 'employee',
        targetId: target.uid,
        details: `@${target.username} (${target.fullName})`,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      res.json({ ok: true });
    })
  );

  // --- Immutable Audit Logs (Strictly Read-Only for Authorized Admins) ---
  app.get(
    '/api/audit-logs',
    requireAuth,
    requireAnyPerm(['settings.manage']),
    asyncHandler(async (_req, res) => {
      const rows = await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(500);
      res.json({ auditLogs: rows.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })) });
    })
  );

  app.all('/api/audit-logs*', requireAuth, (_req, res) => {
    res.status(403).json({ error: 'سجل التدقيق غير قابل للتعديل أو الحذف لضمان النزاهة الأمنية.' });
  });

  // --- Admin Recycle Bin (Trash) ---
  app.get(
    '/api/trash',
    requireAuth,
    requireAnyPerm(['trash.restore', 'settings.manage']),
    asyncHandler(async (_req, res) => {
      const rows = await db.select().from(trashItems).orderBy(desc(trashItems.deletedAt));
      res.json({ trashItems: rows.map((t) => ({ ...t, deletedAt: t.deletedAt.toISOString() })) });
    })
  );

  app.post(
    '/api/trash/:id/restore',
    requireAuth,
    requireAnyPerm(['trash.restore']),
    asyncHandler(async (req, res) => {
      const admin = req.employee!;
      const [item] = await db.select().from(trashItems).where(eq(trashItems.id, String(req.params.id))).limit(1);
      if (!item) {
        res.status(404).json({ error: 'العنصر غير موجود في سلة المهملات.' });
        return;
      }

      await db.transaction(async (tx) => {
        if (item.entityType === 'citizen') {
          const cit = item.payload as unknown as StoredCitizen;
          const restoredCitizen = await tx
            .insert(citizens)
            .values({
              id: cit.id,
              seqNumber: cit.seqNumber,
              registrationNumber: cit.registrationNumber,
              fullName: cit.fullName,
              age: cit.age,
              nationalId: cit.nationalId,
              phone: cit.phone,
              whatsapp: cit.whatsapp || '',
              governorate: cit.governorate,
              center: cit.center,
              village: cit.village || '',
              detailedAddress: cit.detailedAddress,
              reviewStatus: cit.reviewStatus,
              registrationSource: cit.registrationSource,
              registeredByUid: cit.registeredByUid,
              registeredByName: cit.registeredByName,
              initialRequestType: cit.initialRequestType || '',
              initialRequestDescription: cit.initialRequestDescription || '',
              reviewNotes: cit.reviewNotes || '',
              hasFrontId: cit.hasFrontId,
              hasBackId: cit.hasBackId,
            })
            .onConflictDoNothing()
            .returning({ id: citizens.id });
          if (restoredCitizen.length === 0) {
            throw new AppError('تعذّر استعادة المواطن لأن رقمه القومي أو رقم تسجيله موجود بالفعل في السجلات الحالية. لم يُحذف شيء من سلة المهملات.', 409);
          }

          for (const d of (item.relatedDocs as StoredCitizenDoc[]) || []) {
            await tx
              .insert(citizenDocs)
              .values({
                id: d.id,
                citizenId: d.citizenId,
                docType: d.docType,
                mimeType: d.mimeType,
                fileName: d.fileName,
                fileSize: d.fileSize,
                relPath: d.relPath,
                uploadedByUid: d.uploadedByUid,
              })
              .onConflictDoNothing();
          }
        } else if (item.entityType === 'request') {
          const r = item.payload as unknown as StoredRequest;
          const restoredRequest = await tx
            .insert(requests)
            .values({
              id: r.id,
              requestNumber: r.requestNumber,
              direction: r.direction,
              saderNumber: r.saderNumber || '',
              waredNumber: r.waredNumber || '',
              requestType: r.requestType,
              title: r.title,
              description: r.description,
              citizenId: r.citizenId,
              citizenName: r.citizenName,
              citizenNationalId: r.citizenNationalId || '',
              citizenPhone: r.citizenPhone || '',
              ministryId: r.ministryId || '',
              ministryName: r.ministryName || '',
              status: r.status,
              priority: r.priority,
              assignedToUid: r.assignedToUid || '',
              assignedToName: r.assignedToName || '',
              createdByUid: r.createdByUid,
              createdByName: r.createdByName,
              submissionDate: r.submissionDate,
              deadlineDate: r.deadlineDate || '',
              completionDate: r.completionDate || '',
              officialResponse: r.officialResponse || '',
              readyForPrint: r.readyForPrint,
              handwrittenAttachments: r.handwrittenAttachments || [],
              ministryReplyAttachments: r.ministryReplyAttachments || [],
            })
            .onConflictDoNothing()
            .returning({ id: requests.id });
          if (restoredRequest.length === 0) {
            // nothing was inserted (the id or the number is already taken): do NOT report success and drop the trash item
            throw new AppError('تعذّر استعادة الطلب لأن رقمه أو معرّفه موجود بالفعل في السجلات الحالية. لم يُحذف شيء من سلة المهملات.', 409);
          }
          const savedLinks = (r as unknown as { ministryLinks?: Array<Record<string, unknown>> }).ministryLinks ?? [];
          if (savedLinks.length > 0) {
            const liveMinistries = new Set((await tx.select({ id: ministries.id }).from(ministries)).map((m) => m.id));
            for (const l of savedLinks) {
              if (!liveMinistries.has(String(l.ministryId))) continue;
              await tx.insert(requestMinistries).values({
                id: String(l.id), requestId: r.id, ministryId: String(l.ministryId), ministryName: String(l.ministryName ?? ''), ministryRequestNumber: String(l.ministryRequestNumber),
                dispatchStatus: String(l.dispatchStatus ?? 'not_sent'), sentAt: l.sentAt ? new Date(String(l.sentAt)) : null, sentByUid: (l.sentByUid as string | null) ?? null, sentByName: (l.sentByName as string | null) ?? null,
                officialResponse: (l.officialResponse as string | null) ?? null, replyAttachments: (Array.isArray(l.replyAttachments) ? l.replyAttachments : []) as unknown[], actionNote: (l.actionNote as string | null) ?? null, version: Number(l.version ?? 1),
              }).onConflictDoNothing();
            }
          }

          for (const h of (item.relatedHistory as StoredRequestHistory[]) || []) {
            await tx
              .insert(requestHistory)
              .values({
                id: h.id,
                requestId: h.requestId,
                requestNumber: h.requestNumber,
                fromStatus: h.fromStatus,
                toStatus: h.toStatus,
                actionNote: h.actionNote,
                actorUid: h.actorUid,
                actorName: h.actorName,
              })
              .onConflictDoNothing();
          }
          for (const a of (item.relatedArchiveDocs as StoredArchiveDoc[]) || []) {
            await tx
              .insert(archiveDocs)
              .values({
                id: a.id,
                archivePath: a.archivePath,
                relFilePath: a.relFilePath,
                monthFolder: a.monthFolder,
                requestType: a.requestType,
                ministryId: a.ministryId || '',
                ministryName: a.ministryName,
                requestId: a.requestId || '',
                requestNumber: a.requestNumber,
                citizenId: a.citizenId || '',
                citizenName: a.citizenName || '',
                fileName: a.fileName,
                fileFormat: a.fileFormat,
                mimeType: a.mimeType,
                fileSize: a.fileSize,
                uploadedByUid: a.uploadedByUid,
                uploadedByName: a.uploadedByName,
                notes: a.notes || '',
                sourceType: a.sourceType || 'manual',
                legacyBatchName: a.legacyBatchName || '',
                relativeSubPath: a.relativeSubPath || '',
              })
              .onConflictDoNothing();
          }
        } else if (item.entityType === 'ministry') {
          const m = item.payload as unknown as StoredMinistry;
          await tx
            .insert(ministries)
            .values({
              id: m.id,
              name: m.name,
              code: m.code,
              sector: m.sector,
              contactPerson: m.contactPerson || '',
              phone: m.phone || '',
              email: m.email || '',
              address: m.address || '',
              departments: m.departments || [],
              isActive: m.isActive,
              notes: m.notes || '',
            })
            .onConflictDoNothing();
        } else if (item.entityType === 'archive') {
          const a = item.payload as unknown as StoredArchiveDoc;
          await tx
            .insert(archiveDocs)
            .values({
              id: a.id,
              archivePath: a.archivePath,
              relFilePath: a.relFilePath,
              monthFolder: a.monthFolder,
              requestType: a.requestType,
              ministryId: a.ministryId || '',
              ministryName: a.ministryName,
              requestId: a.requestId || '',
              requestNumber: a.requestNumber,
              citizenId: a.citizenId || '',
              citizenName: a.citizenName || '',
              fileName: a.fileName,
              fileFormat: a.fileFormat,
              mimeType: a.mimeType,
              fileSize: a.fileSize,
              uploadedByUid: a.uploadedByUid,
              uploadedByName: a.uploadedByName,
              notes: a.notes || '',
              sourceType: a.sourceType || 'manual',
              legacyBatchName: a.legacyBatchName || '',
              relativeSubPath: a.relativeSubPath || '',
            })
            .onConflictDoNothing();
        } else if (item.entityType === 'letter_template') {
          const t = item.payload as unknown as StoredLetterTemplate;
          await tx
            .insert(letterTemplates)
            .values({
              id: t.id,
              name: t.name,
              category: t.category,
              officeTitle: t.officeTitle,
              deputyName: t.deputyName,
              headerSubtitle: t.headerSubtitle || '',
              bodyTemplate: t.bodyTemplate,
              signatureTitle: t.signatureTitle,
              footerText: t.footerText,
              isDefault: t.isDefault,
              updatedByUid: t.updatedByUid,
            })
            .onConflictDoNothing();
        } else if (item.entityType === 'printed_document') {
          const p = item.payload as unknown as StoredPrintedDoc;
          await tx
            .insert(printedDocs)
            .values({
              id: p.id,
              referenceNumber: p.referenceNumber,
              title: p.title,
              requestId: p.requestId || '',
              requestNumber: p.requestNumber || '',
              citizenName: p.citizenName || '',
              ministryName: p.ministryName || '',
              renderedContent: p.renderedContent,
              officeTitle: p.officeTitle || '',
              deputyName: p.deputyName || '',
              signatureTitle: p.signatureTitle || '',
              footerText: p.footerText || '',
              status: p.status,
              createdByUid: p.createdByUid,
              createdByName: p.createdByName,
              printedByUid: p.printedByUid || '',
              printedByName: p.printedByName || '',
              printCount: p.printCount,
            })
            .onConflictDoNothing();
        }

        await tx.delete(trashItems).where(eq(trashItems.id, item.id));
      });

      await appendAuditPg({
        actorUid: admin.uid,
        actorUsername: admin.username,
        actorName: admin.fullName,
        action: 'استعادة سجل من سلة المهملات',
        module: 'trash',
        targetType: item.entityType as TrashEntityType,
        targetId: item.entityId,
        details: item.title,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      if (item.entityType === 'request') { kickRequestArchive(); await resumeRequestFile(item.entityId, admin).catch((err) => console.warn('[Archive structure] could not bring the request file back:', err?.message ?? err)); }
      if (item.entityType === 'citizen') await resumeCitizenFolder(item.entityId).catch((err) => console.warn('[Archive structure] could not bring the citizen folder back:', err?.message ?? err));
      void syncLocalOfficeMirrorFromPg();
      res.json({ ok: true, restoredType: item.entityType, title: item.title });
    })
  );

  app.delete(
    '/api/trash/:id',
    requireAuth,
    requireSuperAdmin,
    asyncHandler(async (req, res) => {
      const admin = req.employee!;
      const [item] = await db.select().from(trashItems).where(eq(trashItems.id, String(req.params.id))).limit(1);
      if (!item) {
        res.status(404).json({ error: 'العنصر غير موجود في سلة المهملات.' });
        return;
      }
      await purgeTrashPhysicalFiles(item);
      await db.delete(trashItems).where(eq(trashItems.id, item.id));
      await appendAuditPg({
        actorUid: admin.uid,
        actorUsername: admin.username,
        actorName: admin.fullName,
        action: 'حذف نهائي من سلة المهملات',
        module: 'trash',
        targetType: item.entityType,
        targetId: item.entityId,
        details: item.title,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      res.json({ ok: true });
    })
  );

  app.delete(
    '/api/trash',
    requireAuth,
    requireSuperAdmin,
    asyncHandler(async (req, res) => {
      const admin = req.employee!;
      const all = await db.select().from(trashItems);
      for (const item of all) {
        await purgeTrashPhysicalFiles(item);
      }
      await db.delete(trashItems);
      await appendAuditPg({
        actorUid: admin.uid,
        actorUsername: admin.username,
        actorName: admin.fullName,
        action: 'إفراغ سلة المهملات بالكامل',
        module: 'trash',
        targetType: 'trash',
        targetId: 'all',
        details: `تم حذف ${all.length} عنصر نهائياً`,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      res.json({ ok: true, purgedCount: all.length });
    })
  );

  // --- Encrypted Backups & Disaster Recovery ---
  app.get(
    '/api/backups',
    requireAuth,
    requireAnyPerm(['backups.manage', 'settings.manage']),
    asyncHandler(async (_req, res) => {
      const backups = await listBackupsPg();
      res.json({ backups });
    })
  );

  app.post(
    '/api/backups',
    requireAuth,
    requireAnyPerm(['backups.manage', 'settings.manage']),
    asyncHandler(async (req, res) => {
      const backupType = req.body?.backupType === 'weekly' ? 'weekly' : req.body?.backupType === 'daily' ? 'daily' : 'manual';
      const record = await createEncryptedBackup({
        backupType,
        actorUid: req.employee!.uid,
        actorName: req.employee!.fullName,
        notes: typeof req.body?.notes === 'string' ? req.body.notes.trim() : undefined,
      });
      res.json({ backup: record });
    })
  );

  // where the key of NEW backups lives (never the key itself): the screen warns when it sits next to the backups
  app.get(
    '/api/backups/key-status',
    requireAuth,
    requireAnyPerm(['backups.manage', 'settings.manage']),
    asyncHandler(async (_req, res) => {
      res.json(describeKeyStatus());
    })
  );

  app.post(
    '/api/backups/:id/verify',
    requireAuth,
    requireAnyPerm(['backups.manage', 'settings.manage']),
    asyncHandler(async (req, res) => {
      const verification = await verifyBackupIntegrity(String(req.params.id));
      res.json(verification);
    })
  );

  app.post(
    '/api/backups/:id/restore',
    requireAuth,
    requireSuperAdmin,
    asyncHandler(async (req, res) => {
      // dryRun: returns what the restore WOULD do (tables replaced / merged, and the collateral that needs explicit acceptance) without changing anything
      if (req.body?.dryRun === true) {
        res.json(await previewRestore(String(req.params.id)));
        return;
      }
      try {
        const result = await restoreFromEncryptedBackup({
          backupId: String(req.params.id),
          actorUid: req.employee!.uid,
          actorName: req.employee!.fullName,
          acceptPlan: typeof req.body?.acceptPlan === 'string' ? req.body.acceptPlan : undefined,
        });
        // ok:true only means the request was processed; `complete` / `outcome` say whether everything came back clean (missing / damaged files and failed verifications are NEVER reported as plain success)
        res.json({ ok: true, complete: result.restoreComplete, outcome: result.outcome, problems: result.problems, verification: result });
      } catch (err) {
        if (err instanceof RestoreNeedsAcceptance) { res.status(409).json({ error: err.message, code: err.reason === 'plan_changed' ? 'restore_plan_changed' : err.reason === 'missing_files' ? 'restore_missing_files' : 'restore_collateral', collateral: err.plan.collateral, files: err.plan.files, planToken: err.plan.planToken }); return; }
        throw err;
      }
    })
  );

  app.get(
    '/api/backups/:id/download',
    requireAuth,
    requireSuperAdmin,
    asyncHandler(async (req, res) => {
      const [record] = await db
        .select()
        .from(backupRecords)
        .where(eq(backupRecords.id, String(req.params.id)))
        .limit(1);
      if (!record) {
        res.status(404).json({ error: 'النسخة الاحتياطية غير موجودة.' });
        return;
      }
      const absPath = getBackupAbsolutePath(record.relFilePath);
      if (!fs.existsSync(absPath)) {
        res.status(404).json({ error: 'ملف النسخة غير موجود.' });
        return;
      }
      res.download(absPath, record.fileName);
    })
  );

  // --- Office Settings & Local Storage Mirror ---
  app.put(
    '/api/settings',
    requireAuth,
    requirePerm('settings.manage'),
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      await ensurePgBootstrapDefaults();
      const [existing] = await db.select().from(officeSettings).where(eq(officeSettings.id, 'main')).limit(1);
      const b = req.body as Record<string, unknown>;
      if (b.backupRetentionDays !== undefined && !(Number.isInteger(Number(b.backupRetentionDays)) && Number(b.backupRetentionDays) >= 1 && Number(b.backupRetentionDays) <= 3650)) {
        res.status(400).json({ error: 'مدة الاحتفاظ بالنسخ الاحتياطية يجب أن تكون عددًا صحيحًا من 1 إلى 3650 يومًا.' });
        return;
      }
      const [updated] = await db
        .update(officeSettings)
        .set({
          officeName: String(b.officeName || existing?.officeName || 'مكتب النائب محمد كليب').trim(),
          deputyName: String(b.deputyName || existing?.deputyName || 'السيد النائب محمد كليب').trim(),
          governorate: String(b.governorate || existing?.governorate || 'القاهرة').trim(),
          address: String(b.address ?? existing?.address ?? '').trim(),
          phone: String(b.phone ?? existing?.phone ?? '').trim(),
          email: String(b.email ?? existing?.email ?? '').trim(),
          defaultFooter: String(b.defaultFooter ?? existing?.defaultFooter ?? '').trim(),
          backupSchedule:
            b.backupSchedule === 'weekly' || b.backupSchedule === 'manual' ? String(b.backupSchedule) : 'daily',
          backupRetentionDays: Number(b.backupRetentionDays) || existing?.backupRetentionDays || 30,
          updatedAt: new Date(),
        })
        .where(eq(officeSettings.id, 'main'))
        .returning();

      await notifyAdminsPg(emp, {
        kind: 'edit',
        urgent: true,
        title: 'تعديل إعدادات المكتب الرسمية',
        message: `قام ${emp.fullName} بتعديل إعدادات المكتب (${updated.officeName}).`,
        targetSection: 'settings',
      });
      await appendAuditPg({
        actorUid: emp.uid,
        actorUsername: emp.username,
        actorName: emp.fullName,
        action: 'تحديث إعدادات المكتب',
        module: 'settings',
        targetType: 'settings',
        targetId: 'main',
        details: updated.officeName,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      void syncLocalOfficeMirrorFromPg();
      res.json({ officeSettings: { ...updated, updatedAt: updated.updatedAt.toISOString() } });
    })
  );

  app.get('/api/local-storage/tree', requireAuth, requireAnyPerm(['archive.view', 'settings.manage']), (_req, res) => {
    res.json({ baseDir: OFFICE_BASE_DIR, tree: buildFolderTree(), stats: computeStorageStats() });
  });

  app.post(
    '/api/local-storage/sync',
    requireAuth,
    requireAnyPerm(['archive.view', 'settings.manage']),
    asyncHandler(async (req, res) => {
      await syncLocalOfficeMirrorFromPg();
      await appendAuditPg({
        actorUid: req.employee!.uid,
        actorUsername: req.employee!.username,
        actorName: req.employee!.fullName,
        action: 'تحديث ومزامنة التخزين المحلي',
        module: 'storage',
        targetType: 'storage',
        targetId: 'local',
        details: OFFICE_BASE_DIR,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      res.json({ baseDir: OFFICE_BASE_DIR, tree: buildFolderTree(), stats: computeStorageStats() });
    })
  );

  app.get(
    '/api/local-storage/export-zip',
    requireAuth,
    requirePerm('settings.manage'),
    asyncHandler(async (req, res) => {
      await syncLocalOfficeMirrorFromPg();
      const zipBuffer = buildOfficeZipBuffer();
      const fileName = `مجلد_المكتب_${new Date().toISOString().slice(0, 10)}.zip`;
      await appendAuditPg({
        actorUid: req.employee!.uid,
        actorUsername: req.employee!.username,
        actorName: req.employee!.fullName,
        action: 'تنزيل نسخة مضغوطة من مجلد المكتب',
        module: 'storage',
        targetType: 'storage',
        targetId: 'zip',
        details: fileName,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`);
      res.send(zipBuffer);
    })
  );

  app.get('/api/local-storage/download', requireAuth, (req: AuthedRequest, res) => {
    const relPath = String(req.query.relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    if (!relPath) {
      res.status(400).json({ error: 'مسار الملف مطلوب.' });
      return;
    }
    const emp = req.employee!;
    const allowedByFolder = (() => {
      if (emp.role === 'super_admin') return true;
      if (relPath.startsWith('الأرشيف/')) return hasPermission(emp, 'archive.view');
      if (relPath.startsWith('الموظفين/')) return hasPermission(emp, 'employees.manage');
      if (relPath.startsWith('المواطنين/')) {
        if (relPath.endsWith('.jpg') || relPath.endsWith('.jpeg') || relPath.endsWith('.png')) {
          return hasPermission(emp, 'citizens.view_id_cards');
        }
        return hasPermission(emp, 'citizens.view') && hasPermission(emp, 'citizens.export');
      }
      if (relPath.startsWith('الطلبات/')) return hasPermission(emp, 'requests.view');
      if (relPath.startsWith('الوزارات/')) return hasPermission(emp, 'ministries.view');
      if (relPath.startsWith('الخطابات_المطبوعة/')) {
        return hasPermission(emp, 'letters.design') || hasPermission(emp, 'printing.execute');
      }
      return hasPermission(emp, 'settings.manage');
    })();

    if (!allowedByFolder) {
      res.status(403).json({ error: 'لا تملك صلاحية تنزيل هذا الملف.' });
      return;
    }

    try {
      const absPath = resolveInsideOffice(relPath);
      if (!fs.existsSync(absPath) || fs.statSync(absPath).isDirectory()) {
        res.status(404).json({ error: 'الملف غير موجود.' });
        return;
      }
      res.download(absPath, path.basename(absPath));
    } catch {
      res.status(403).json({ error: 'مسار غير مصرح به.' });
    }
  });

  app.get(
    '/api/local-storage/excel/:kind',
    requireAuth,
    asyncHandler(async (req, res) => {
      const kind = String(req.params.kind);
      const map: Record<string, { rel: string; perms: string[] }> = {
        citizens: { rel: 'المواطنين/سجل_المواطنين.xlsx', perms: ['citizens.view', 'citizens.export'] },
        employees: { rel: 'الموظفين/سجل_الموظفين.xlsx', perms: ['employees.manage'] },
        notifications: { rel: 'الموظفين/سجل_التكليفات_والاشعارات.xlsx', perms: ['employees.manage'] },
        requests: { rel: 'الطلبات/سجل_الطلبات.xlsx', perms: ['requests.view'] },
        ministries: { rel: 'الوزارات/سجل_الوزارات.xlsx', perms: ['ministries.view'] },
        archive: { rel: 'الأرشيف/فهرس_الأرشيف.xlsx', perms: ['archive.view'] },
        letters: { rel: 'الخطابات_المطبوعة/سجل_الخطابات_المطبوعة.xlsx', perms: ['letters.design', 'printing.execute'] },
      };
      const entry = map[kind];
      if (!entry) {
        res.status(400).json({ error: 'نوع السجل غير معروف.' });
        return;
      }
      const emp = req.employee!;
      const hasAccess =
        emp.role === 'super_admin' ||
        (kind === 'letters'
          ? entry.perms.some((p) => hasPermission(emp, p))
          : entry.perms.every((p) => hasPermission(emp, p)));
      if (!hasAccess) {
        res.status(403).json({ error: 'لا تملك صلاحية تنزيل هذا السجل.' });
        return;
      }
      await syncLocalOfficeMirrorFromPg();
      const absPath = resolveInsideOffice(entry.rel);
      res.download(absPath, path.basename(absPath));
    })
  );

  // --- Multi-Device LAN Info & Project Source Download ---
  const getLanAddresses = () => {
    const interfaces = networkInterfacesSafe();
    const list: Array<{ interfaceName: string; address: string; appUrl: string; portalUrl: string }> = [];
    for (const [ifaceName, addrs] of Object.entries(interfaces)) {
      if (!addrs) continue;
      for (const addr of addrs) {
        if (addr.family === 'IPv4' && !addr.internal) {
          list.push({
            interfaceName: ifaceName,
            address: addr.address,
            appUrl: `http://${addr.address}:${PORT}`,
            portalUrl: `http://${addr.address}:${PORT}/register`,
          });
        }
      }
    }
    return list;
  };

  app.get('/api/system/network-info', requireAuth, (_req, res) => {
    res.json({
      hostname: os.hostname(),
      port: PORT,
      localUrl: `http://localhost:${PORT}`,
      lanUrls: getLanController() ? getLanController()!.activeUrls() : getLanAddresses(),
    });
  });

  app.get(
    '/api/system/download-project-zip',
    requireAuth,
    requirePerm('settings.manage'),
    asyncHandler(async (req, res) => {
      const zipBuffer = buildProjectSourceZipBuffer();
      const fileName = `POMS_V4_Enterprise_Package_${new Date().toISOString().slice(0, 10)}.zip`;
      await appendAuditPg({
        actorUid: req.employee!.uid,
        actorUsername: req.employee!.username,
        actorName: req.employee!.fullName,
        action: 'تنزيل حزمة المشروع للتشغيل المحلي',
        module: 'system',
        targetType: 'system',
        targetId: 'package',
        details: fileName,
        ipAddress: getClientIp(req),
        userAgent: getUserAgent(req),
      });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`);
      res.send(zipBuffer);
    })
  );

  // Centralized error handler (sanitizes unexpected errors; never exposes raw SQL)
  // --- POMS Messenger + executive dashboard ---
  // The chat module only reads a subset of the employee record, so the handlers are shared as-is.
  const chatCtx: ChatContext = {
    requireAuth: requireAuth as unknown as ChatContext['requireAuth'],
    requirePerm: requirePerm as unknown as ChatContext['requirePerm'],
    asyncHandler: asyncHandler as unknown as ChatContext['asyncHandler'],
    getClientIp,
    getUserAgent,
    verifyToken: async (token: string, incoming?: http.IncomingMessage) => {
      if (!verifyAuthToken(token)) return null;
      const session = await verifySessionAndLoadEmployeePg(token);
      if (!session) return null;
      // a WebSocket obeys the same session/origin rules as the REST API (remote sessions only through the remote proxy, and only while remote access is on)
      if (incoming && !(await enforceSession(incoming as unknown as Request, session.session.id, session.employee as any)).ok) return null;
      return session.employee;
    },
    isAllowedOrigin: (incoming) => {
      const origin = incoming.headers.origin;
      // Browsers always send Origin on a WebSocket handshake; the token is still required either way.
      return !origin || getAllowedCorsOrigins(incoming as unknown as Request).has(origin);
    },
  };
  registerChatRoutes(app, chatCtx);
  registerDashboardRoutes(app, chatCtx);
  registerHomeRoutes(app, chatCtx);
  registerMissionRoutes(app, chatCtx);
  registerPresenceRoutes(app, chatCtx);
  registerActivityReportRoutes(app, chatCtx);
  registerMonitorRoutes(app, chatCtx);
  registerListRoutes(app, chatCtx);
  registerEformsRoutes(app, chatCtx);
  registerDmsRoutes(app, chatCtx);
  registerArchiveStructureRoutes(app, chatCtx);
  registerSearchRoutes(app, chatCtx);
  registerVoiceRoutes(app, chatCtx);
  registerC360Routes(app, chatCtx);
  registerDirectoryRoutes(app, chatCtx);
  registerSpreadsheetRoutes(app, chatCtx);
  registerHealthRoutes(app, chatCtx);
  registerCorrRoutes(app, chatCtx);
  registerLetterIssues(app, chatCtx);
  registerPrintRoutes(app, chatCtx);
  registerNetworkRoutes(app, chatCtx, { tlsDir: tlsDirPath(), port: PORT, httpsPort: httpsPortNum() });
  registerSystemRoutes(app, chatCtx, { port: PORT });
  registerUiFlagRoutes(app, chatCtx);
  const attachRealtime = (server: http.Server) => attachChatRealtime(server, chatCtx);

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    if (err instanceof AppError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    const status = (err as { statusCode?: number })?.statusCode || 400;
    const msg = err instanceof Error ? err.message : 'حدث خطأ غير متوقع في الخادم.';
    // Never forward PostgreSQL / stack trace internals
    const safeMsg = /select |insert |update |delete |postgres|relation |column |syntax error|duplicate key|violates|constraint|deadlock/i.test(msg)
      ? 'حدث خطأ أثناء معالجة البيانات.'
      : msg;
    res.status(status >= 400 && status < 600 ? status : 400).json({ error: safeMsg });
  });

  return { app, getLanAddresses, attachRealtime };
}
