// POMS Messenger: internal work chat over PostgreSQL + WebSocket (works on the LAN without internet).
// REST handles everything that changes data; the socket only pushes events and carries typing/delivery signals.
import crypto from 'node:crypto';
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import type { Express, NextFunction, Request, Response } from 'express';
import { and, asc, desc, eq, gt, ilike, inArray, lt, sql } from 'drizzle-orm';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import { db } from '../src/db/index.ts';
import {
  chatAnnouncementAcks,
  chatConversations,
  chatMembers,
  chatMessageEdits,
  chatMessages,
  chatSettings,
  employees,
  ministries,
  requests,
} from '../src/db/schema.ts';
import { appendAuditPg, auditEvents, pushNotificationPg } from './pgStore.ts';
import { hasPermission } from './rbac.ts';
import { OFFICE_BASE_DIR, resolveInsideOffice } from './storage.ts';

type Emp = {
  uid: string;
  username: string;
  fullName: string;
  jobTitle: string;
  role: string;
  permissions: string[];
  status: string;
  secretariatId?: string;
};
type AuthedReq = Request & { employee?: Emp };
type Handler = (req: AuthedReq, res: Response, next: NextFunction) => unknown;

export interface ChatContext {
  requireAuth: Handler;
  requirePerm: (perm: string) => Handler;
  asyncHandler: (fn: (req: AuthedReq, res: Response, next: NextFunction) => Promise<void>) => Handler;
  getClientIp: (req: Request) => string;
  getUserAgent: (req: Request) => string;
  /** Verifies a bearer token exactly like the REST API does; returns the active employee or null. */
  verifyToken: (token: string, incoming?: http.IncomingMessage) => Promise<Emp | null>;
  /** Same-origin / allowed-origin check used for CORS, reused for the WebSocket handshake. */
  isAllowedOrigin: (req: http.IncomingMessage) => boolean;
}

// ----------------------------------------------------------------------------------------------- settings
export interface ChatSettingsValue {
  enabled: boolean;
  maxAttachmentMb: number;
  allowedExtensions: string[];
  allowVoice: boolean;
  /** 0 = keep forever. */
  retentionDays: number;
  editWindowMinutes: number;
  /** own_within_window: authors may edit/delete their own recent messages; admins_only; disabled. */
  editDeletePolicy: 'own_within_window' | 'admins_only' | 'disabled';
  notifyAnnouncements: boolean;
  reviewNotice: string;
}

const DEFAULT_SETTINGS: ChatSettingsValue = {
  enabled: true,
  maxAttachmentMb: 15,
  allowedExtensions: ['jpg', 'jpeg', 'png', 'gif', 'webp', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'txt', 'webm', 'ogg', 'mp3', 'm4a', 'wav'],
  allowVoice: true,
  retentionDays: 0,
  editWindowMinutes: 15,
  editDeletePolicy: 'own_within_window',
  notifyAnnouncements: true,
  reviewNotice: 'الدردشة الداخلية مخصصة للعمل فقط، وتخضع جميع المراسلات والمرفقات للمراجعة الإدارية وفق سياسة المكتب.',
};

const SettingsSchema = z.object({
  enabled: z.boolean(),
  maxAttachmentMb: z.number().int().min(1).max(25),
  allowedExtensions: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9]{1,8}$/)).min(1).max(40),
  allowVoice: z.boolean(),
  retentionDays: z.number().int().min(0).max(3650),
  editWindowMinutes: z.number().int().min(0).max(1440),
  editDeletePolicy: z.enum(['own_within_window', 'admins_only', 'disabled']),
  notifyAnnouncements: z.boolean(),
  reviewNotice: z.string().trim().min(10).max(500),
});

let settingsCache: { value: ChatSettingsValue; at: number } | null = null;

async function getSettings(): Promise<ChatSettingsValue> {
  if (settingsCache && Date.now() - settingsCache.at < 30_000) return settingsCache.value;
  const [row] = await db.select().from(chatSettings).where(eq(chatSettings.id, 'main')).limit(1);
  const value = { ...DEFAULT_SETTINGS, ...((row?.settings as Partial<ChatSettingsValue>) || {}) };
  settingsCache = { value, at: Date.now() };
  return value;
}

// ---------------------------------------------------------------------------------------------- helpers
const BLOCKED_MIME = /svg|html|javascript|xml/i;
const INLINE_MIME = /^(image\/(png|jpeg|gif|webp)|application\/pdf|audio\/(webm|ogg|mpeg|mp4|wav|x-wav))$/i;
const ATTACH_DIR_REL = 'مرفقات_المراسلات';

export interface ChatAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  size: number;
  relPath: string;
  kind: 'image' | 'audio' | 'file';
}

function publicAttachment(a: ChatAttachment) {
  const { relPath: _hidden, ...rest } = a;
  return rest;
}

type MessageRow = typeof chatMessages.$inferSelect;

function mapMessage(m: MessageRow, includeDeletedBody = false) {
  const deleted = Boolean(m.deletedAt);
  return {
    id: m.id,
    seq: m.seq,
    conversationId: m.conversationId,
    senderUid: m.senderUid,
    senderName: m.senderName,
    kind: m.kind,
    body: deleted && !includeDeletedBody ? '' : m.body,
    attachments: deleted && !includeDeletedBody ? [] : ((m.attachments as ChatAttachment[]) || []).map(publicAttachment),
    replyToId: m.replyToId,
    forwardedFromId: m.forwardedFromId,
    requestId: m.requestId,
    ministryId: m.ministryId,
    archiveDocId: m.archiveDocId,
    clientId: m.clientId,
    isPinned: m.isPinned,
    editedAt: m.editedAt ? m.editedAt.toISOString() : null,
    deletedAt: m.deletedAt ? m.deletedAt.toISOString() : null,
    createdAt: m.createdAt.toISOString(),
  };
}

function directKey(a: string, b: string) {
  return [a, b].sort().join('|');
}

function safeFileName(name: string) {
  const base = path.basename(name || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120);
  return base || 'file';
}

async function membership(conversationId: string, uid: string) {
  const [m] = await db
    .select()
    .from(chatMembers)
    .where(and(eq(chatMembers.conversationId, conversationId), eq(chatMembers.employeeUid, uid)))
    .limit(1);
  return m || null;
}

async function memberUids(conversationId: string): Promise<string[]> {
  const rows = await db
    .select({ uid: chatMembers.employeeUid })
    .from(chatMembers)
    .where(eq(chatMembers.conversationId, conversationId));
  return rows.map((r) => r.uid);
}

// ----------------------------------------------------------------------------------------------- realtime
interface Client {
  ws: WebSocket;
  emp: Emp;
  alive: boolean;
}
const clients = new Map<string, Set<Client>>();

function send(ws: WebSocket, payload: unknown) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload));
}

export function sendToUids(uids: Iterable<string>, payload: unknown) {
  for (const uid of new Set(uids)) {
    for (const c of clients.get(uid) || []) send(c.ws, payload);
  }
}

function broadcastAll(payload: unknown, filter?: (emp: Emp) => boolean) {
  for (const set of clients.values()) {
    for (const c of set) if (!filter || filter(c.emp)) send(c.ws, payload);
  }
}

export function onlineUids(): string[] {
  return Array.from(clients.entries())
    .filter(([, set]) => set.size > 0)
    .map(([uid]) => uid);
}

// -------------------------------------------------------------------------------------------- validation
const AttachmentInput = z.object({
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().max(120),
  dataUrl: z.string().min(10),
});

const SendSchema = z.object({
  clientId: z.string().trim().min(6).max(64),
  body: z.string().max(8000).default(''),
  kind: z.enum(['text', 'announcement']).optional(),
  replyToId: z.string().max(80).optional(),
  forwardedFromId: z.string().max(80).optional(),
  requestId: z.string().max(80).optional(),
  ministryId: z.string().max(80).optional(),
  archiveDocId: z.string().max(80).optional(),
  attachments: z.array(AttachmentInput).max(5).optional(),
});

const CreateConversationSchema = z.object({
  type: z.enum(['group', 'department', 'announcement']),
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional().default(''),
  isPrivate: z.boolean().optional().default(true),
  memberUids: z.array(z.string().max(80)).max(500).optional().default([]),
  secretariatId: z.string().max(80).optional(),
  requestId: z.string().max(80).optional(),
  ministryId: z.string().max(80).optional(),
});

// ------------------------------------------------------------------------------------------------ routes
export function registerChatRoutes(app: Express, ctx: ChatContext) {
  const { requireAuth, requirePerm, asyncHandler } = ctx;
  const audit = (req: AuthedReq, action: string, targetType: string, targetId: string, details: string) =>
    appendAuditPg({
      actorUid: req.employee!.uid,
      actorUsername: req.employee!.username,
      actorName: req.employee!.fullName,
      action,
      module: 'chat',
      targetType,
      targetId,
      details,
      ipAddress: ctx.getClientIp(req),
      userAgent: ctx.getUserAgent(req),
    });

  // Chat must be enabled (except for settings, so an admin can turn it back on) and the user must have chat.use.
  const requireChat = asyncHandler(async (req, res, next) => {
    const settings = await getSettings();
    if (!hasPermission(req.employee!, 'chat.use')) {
      res.status(403).json({ error: 'لا تملك صلاحية استخدام الدردشة الداخلية.' });
      return;
    }
    if (!settings.enabled) {
      res.status(403).json({ error: 'الدردشة الداخلية معطلة حالياً من الإدارة.' });
      return;
    }
    next();
  });

  const loadConversationsFor = async (uid: string) => {
    const rows = await db
      .select({ c: chatConversations, m: chatMembers })
      .from(chatMembers)
      .innerJoin(chatConversations, eq(chatMembers.conversationId, chatConversations.id))
      .where(and(eq(chatMembers.employeeUid, uid), eq(chatConversations.isArchived, false)))
      .orderBy(desc(sql`coalesce(${chatConversations.lastMessageAt}, ${chatConversations.createdAt})`));
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.c.id);
    const [members, lastMsgs, unread] = await Promise.all([
      db
        .select({ conversationId: chatMembers.conversationId, uid: chatMembers.employeeUid, role: chatMembers.role, lastReadSeq: chatMembers.lastReadSeq, lastDeliveredSeq: chatMembers.lastDeliveredSeq })
        .from(chatMembers)
        .where(inArray(chatMembers.conversationId, ids)),
      db.execute(sql`
        select distinct on (conversation_id) conversation_id, id, seq, sender_name, kind, body, deleted_at, created_at
        from chat_messages where conversation_id in ${sql`(${sql.join(ids.map((i) => sql`${i}`), sql`, `)})`}
        order by conversation_id, seq desc`),
      db.execute(sql`
        select m.conversation_id, count(*)::int as unread
        from chat_messages m join chat_members cm on cm.conversation_id = m.conversation_id and cm.employee_uid = ${uid}
        where m.seq > cm.last_read_seq and m.sender_uid <> ${uid} and m.deleted_at is null
        group by m.conversation_id`),
    ]);
    const lastBy = new Map<string, Record<string, unknown>>();
    for (const r of lastMsgs.rows as Array<Record<string, unknown>>) lastBy.set(String(r.conversation_id), r);
    const unreadBy = new Map<string, number>();
    for (const r of unread.rows as Array<Record<string, unknown>>) unreadBy.set(String(r.conversation_id), Number(r.unread));
    return rows.map(({ c, m }) => {
      const last = lastBy.get(c.id);
      return {
        id: c.id,
        type: c.type,
        title: c.title,
        description: c.description,
        isPrivate: c.isPrivate,
        requestId: c.requestId,
        ministryId: c.ministryId,
        secretariatId: c.secretariatId,
        createdByUid: c.createdByUid,
        myRole: m.role,
        myLastReadSeq: m.lastReadSeq,
        isMuted: m.isMuted,
        unread: unreadBy.get(c.id) || 0,
        lastMessageAt: c.lastMessageAt ? c.lastMessageAt.toISOString() : c.createdAt.toISOString(),
        lastMessage: last
          ? {
              seq: Number(last.seq),
              senderName: String(last.sender_name),
              kind: String(last.kind),
              preview: last.deleted_at ? 'رسالة محذوفة' : String(last.body || '').slice(0, 120) || '📎 مرفق',
            }
          : null,
        members: members
          .filter((x) => x.conversationId === c.id)
          .map((x) => ({ uid: x.uid, role: x.role, lastReadSeq: x.lastReadSeq, lastDeliveredSeq: x.lastDeliveredSeq })),
      };
    });
  };

  app.get(
    '/api/chat/bootstrap',
    requireAuth,
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const settings = await getSettings();
      const canUse = hasPermission(emp, 'chat.use') && settings.enabled;
      const directory = await db
        .select({
          uid: employees.uid,
          fullName: employees.fullName,
          jobTitle: employees.jobTitle,
          role: employees.role,
          secretariatId: employees.secretariatId,
          status: employees.status,
          lastActivityAt: employees.lastActivityAt,
        })
        .from(employees)
        .where(eq(employees.status, 'active'));
      res.json({
        myUid: emp.uid,
        enabled: settings.enabled,
        canUse,
        canCreateGroups: hasPermission(emp, 'chat.groups'),
        canAnnounce: hasPermission(emp, 'chat.announce'),
        settings: {
          maxAttachmentMb: settings.maxAttachmentMb,
          allowedExtensions: settings.allowedExtensions,
          allowVoice: settings.allowVoice,
          editWindowMinutes: settings.editWindowMinutes,
          editDeletePolicy: settings.editDeletePolicy,
          reviewNotice: settings.reviewNotice,
        },
        online: onlineUids(),
        directory: directory.map((d) => ({ ...d, lastActivityAt: d.lastActivityAt ? d.lastActivityAt.toISOString() : null })),
        conversations: canUse ? await loadConversationsFor(emp.uid) : [],
      });
    })
  );

  app.post(
    '/api/chat/conversations/direct',
    requireAuth,
    requireChat,
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const otherUid = String(req.body?.employeeUid || '');
      if (!otherUid || otherUid === emp.uid) {
        res.status(400).json({ error: 'اختر موظفاً آخر لبدء المحادثة.' });
        return;
      }
      const [other] = await db.select().from(employees).where(eq(employees.uid, otherUid)).limit(1);
      if (!other || other.status !== 'active') {
        res.status(404).json({ error: 'الموظف غير موجود أو غير نشط.' });
        return;
      }
      const key = directKey(emp.uid, otherUid);
      let [conv] = await db.select().from(chatConversations).where(eq(chatConversations.directKey, key)).limit(1);
      if (!conv) {
        const id = crypto.randomUUID();
        await db.transaction(async (tx) => {
          await tx
            .insert(chatConversations)
            .values({ id, type: 'direct', title: '', directKey: key, createdByUid: emp.uid, createdByName: emp.fullName })
            .onConflictDoNothing();
          await tx
            .insert(chatMembers)
            .values([
              { conversationId: id, employeeUid: emp.uid },
              { conversationId: id, employeeUid: otherUid },
            ])
            .onConflictDoNothing();
        });
        [conv] = await db.select().from(chatConversations).where(eq(chatConversations.directKey, key)).limit(1);
      }
      const list = await loadConversationsFor(emp.uid);
      const found = list.find((c) => c.id === conv.id);
      sendToUids([otherUid], { type: 'conversation', conversationId: conv.id });
      res.json({ conversation: found });
    })
  );

  app.post(
    '/api/chat/conversations',
    requireAuth,
    requireChat,
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const parsed = CreateConversationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'بيانات المحادثة غير صالحة.' });
        return;
      }
      const d = parsed.data;
      if (d.type === 'announcement' ? !hasPermission(emp, 'chat.announce') : !hasPermission(emp, 'chat.groups')) {
        res.status(403).json({ error: 'لا تملك صلاحية إنشاء هذا النوع من المحادثات.' });
        return;
      }
      const active = await db.select({ uid: employees.uid, secretariatId: employees.secretariatId }).from(employees).where(eq(employees.status, 'active'));
      const activeSet = new Set(active.map((a) => a.uid));
      let members: string[];
      if (d.type === 'department') {
        if (!d.secretariatId) {
          res.status(400).json({ error: 'اختر القسم / الأمانة.' });
          return;
        }
        members = active.filter((a) => a.secretariatId === d.secretariatId).map((a) => a.uid);
      } else if (d.type === 'announcement' && !d.isPrivate) {
        members = active.map((a) => a.uid);
      } else {
        members = d.memberUids.filter((u) => activeSet.has(u));
      }
      if (d.requestId) {
        const [r] = await db.select({ id: requests.id }).from(requests).where(eq(requests.id, d.requestId)).limit(1);
        if (!r) {
          res.status(400).json({ error: 'الطلب المرتبط غير موجود.' });
          return;
        }
      }
      if (d.ministryId) {
        const [m] = await db.select({ id: ministries.id }).from(ministries).where(eq(ministries.id, d.ministryId)).limit(1);
        if (!m) {
          res.status(400).json({ error: 'الوزارة المرتبطة غير موجودة.' });
          return;
        }
      }
      const uniqueMembers = Array.from(new Set([emp.uid, ...members]));
      const id = crypto.randomUUID();
      await db.transaction(async (tx) => {
        await tx.insert(chatConversations).values({
          id,
          type: d.type,
          title: d.title,
          description: d.description,
          isPrivate: d.isPrivate,
          secretariatId: d.secretariatId || null,
          requestId: d.requestId || null,
          ministryId: d.ministryId || null,
          createdByUid: emp.uid,
          createdByName: emp.fullName,
        });
        await tx.insert(chatMembers).values(
          uniqueMembers.map((uid) => ({ conversationId: id, employeeUid: uid, role: uid === emp.uid ? 'owner' : 'member' }))
        );
      });
      await audit(req, 'إنشاء محادثة جماعية', 'chat_conversation', id, `${d.title} (${uniqueMembers.length} عضو)`);
      sendToUids(uniqueMembers, { type: 'conversation', conversationId: id });
      const list = await loadConversationsFor(emp.uid);
      res.json({ conversation: list.find((c) => c.id === id) });
    })
  );

  // Rename / change members of a group (owner / admin of the group or chat.groups).
  app.put(
    '/api/chat/conversations/:id',
    requireAuth,
    requireChat,
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const convId = String(req.params.id);
      const [conv] = await db.select().from(chatConversations).where(eq(chatConversations.id, convId)).limit(1);
      const me = conv ? await membership(convId, emp.uid) : null;
      if (!conv || conv.type === 'direct' || (!hasPermission(emp, 'chat.groups') && me?.role !== 'owner')) {
        res.status(403).json({ error: 'لا تملك صلاحية تعديل هذه المحادثة.' });
        return;
      }
      const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) : conv.title;
      const addUids: string[] = Array.isArray(req.body?.addMemberUids) ? req.body.addMemberUids.map(String) : [];
      const removeUids: string[] = Array.isArray(req.body?.removeMemberUids) ? req.body.removeMemberUids.map(String) : [];
      const active = new Set(
        (await db.select({ uid: employees.uid }).from(employees).where(eq(employees.status, 'active'))).map((e) => e.uid)
      );
      await db.transaction(async (tx) => {
        await tx.update(chatConversations).set({ title: title || conv.title, updatedAt: new Date() }).where(eq(chatConversations.id, convId));
        const toAdd = addUids.filter((u) => active.has(u));
        if (toAdd.length) {
          await tx.insert(chatMembers).values(toAdd.map((u) => ({ conversationId: convId, employeeUid: u }))).onConflictDoNothing();
        }
        const toRemove = removeUids.filter((u) => u !== conv.createdByUid);
        if (toRemove.length) {
          await tx.delete(chatMembers).where(and(eq(chatMembers.conversationId, convId), inArray(chatMembers.employeeUid, toRemove)));
        }
      });
      await audit(req, 'تعديل محادثة جماعية', 'chat_conversation', convId, `${title} (+${addUids.length} / -${removeUids.length})`);
      sendToUids([...(await memberUids(convId)), ...removeUids], { type: 'conversation', conversationId: convId });
      res.json({ ok: true });
    })
  );

  app.get(
    '/api/chat/conversations/:id/messages',
    requireAuth,
    requireChat,
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const convId = String(req.params.id);
      if (!(await membership(convId, emp.uid))) {
        res.status(403).json({ error: 'لست عضواً في هذه المحادثة.' });
        return;
      }
      const afterSeq = Number(req.query.afterSeq || 0);
      const beforeSeq = Number(req.query.beforeSeq || 0);
      const limit = Math.min(Math.max(Number(req.query.limit || 60), 1), 200);
      const conds = [eq(chatMessages.conversationId, convId)];
      if (afterSeq > 0) conds.push(gt(chatMessages.seq, afterSeq));
      if (beforeSeq > 0) conds.push(lt(chatMessages.seq, beforeSeq));
      const rows = await db
        .select()
        .from(chatMessages)
        .where(and(...conds))
        .orderBy(afterSeq > 0 ? asc(chatMessages.seq) : desc(chatMessages.seq))
        .limit(limit);
      const ordered = afterSeq > 0 ? rows : rows.reverse();
      const announcementIds = ordered.filter((m) => m.kind === 'announcement').map((m) => m.id);
      const acks = announcementIds.length
        ? await db.select().from(chatAnnouncementAcks).where(inArray(chatAnnouncementAcks.messageId, announcementIds))
        : [];
      res.json({
        messages: ordered.map((m) => ({
          ...mapMessage(m),
          ackCount: acks.filter((a) => a.messageId === m.id).length,
          ackedByMe: acks.some((a) => a.messageId === m.id && a.employeeUid === emp.uid),
        })),
      });
    })
  );

  app.post(
    '/api/chat/conversations/:id/messages',
    requireAuth,
    requireChat,
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const convId = String(req.params.id);
      const parsed = SendSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'بيانات الرسالة غير صالحة.' });
        return;
      }
      const d = parsed.data;
      const [conv] = await db.select().from(chatConversations).where(eq(chatConversations.id, convId)).limit(1);
      if (!conv || !(await membership(convId, emp.uid))) {
        res.status(403).json({ error: 'لست عضواً في هذه المحادثة.' });
        return;
      }
      if (conv.type === 'announcement' && !hasPermission(emp, 'chat.announce')) {
        res.status(403).json({ error: 'قناة الإعلانات للقراءة فقط.' });
        return;
      }
      // Idempotent resend: the same clientId from the same sender returns the stored message.
      const [existing] = await db
        .select()
        .from(chatMessages)
        .where(and(eq(chatMessages.senderUid, emp.uid), eq(chatMessages.clientId, d.clientId)))
        .limit(1);
      if (existing) {
        res.json({ message: mapMessage(existing), duplicate: true });
        return;
      }
      const settings = await getSettings();
      const files = d.attachments || [];
      if (!d.body.trim() && files.length === 0 && !d.archiveDocId) {
        res.status(400).json({ error: 'الرسالة فارغة.' });
        return;
      }
      if (d.archiveDocId && !hasPermission(emp, 'archive.view')) {
        res.status(403).json({ error: 'لا تملك صلاحية مشاركة مستندات الأرشيف.' });
        return;
      }
      if (d.requestId && !hasPermission(emp, 'requests.view')) {
        res.status(403).json({ error: 'لا تملك صلاحية ربط الطلبات.' });
        return;
      }
      const messageId = crypto.randomUUID();
      const saved: ChatAttachment[] = [];
      const month = new Date().toISOString().slice(0, 7);
      for (const f of files) {
        const ext = path.extname(f.fileName).slice(1).toLowerCase();
        const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(f.dataUrl);
        if (!match || !match[2]) {
          res.status(400).json({ error: `صيغة المرفق ${f.fileName} غير صالحة.` });
          return;
        }
        const mime = (match[1] || f.mimeType || 'application/octet-stream').toLowerCase();
        const isAudio = mime.startsWith('audio/');
        if (!settings.allowedExtensions.includes(ext) || BLOCKED_MIME.test(mime) || (isAudio && !settings.allowVoice)) {
          res.status(400).json({ error: `نوع الملف ${f.fileName} غير مسموح به.` });
          return;
        }
        const buf = Buffer.from(match[3], 'base64');
        if (buf.length > settings.maxAttachmentMb * 1024 * 1024) {
          res.status(400).json({ error: `حجم ${f.fileName} يتجاوز ${settings.maxAttachmentMb} ميجابايت.` });
          return;
        }
        const attId = crypto.randomUUID();
        const relPath = path.join(ATTACH_DIR_REL, month, `${attId}_${safeFileName(f.fileName)}`).replace(/\\/g, '/');
        const abs = resolveInsideOffice(relPath);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, buf);
        saved.push({
          id: attId,
          fileName: safeFileName(f.fileName),
          mimeType: mime,
          size: buf.length,
          relPath,
          kind: mime.startsWith('image/') ? 'image' : isAudio ? 'audio' : 'file',
        });
      }
      const kind =
        d.kind === 'announcement' || conv.type === 'announcement'
          ? 'announcement'
          : saved.length && !d.body.trim()
            ? saved[0].kind
            : 'text';
      const [row] = await db
        .insert(chatMessages)
        .values({
          id: messageId,
          conversationId: convId,
          senderUid: emp.uid,
          senderName: emp.fullName,
          kind,
          body: d.body.trim(),
          attachments: saved,
          replyToId: d.replyToId || null,
          forwardedFromId: d.forwardedFromId || null,
          requestId: d.requestId || conv.requestId || null,
          ministryId: d.ministryId || conv.ministryId || null,
          archiveDocId: d.archiveDocId || null,
          clientId: d.clientId,
        })
        .onConflictDoNothing()
        .returning();
      if (!row) {
        // Lost a race with an identical resend: return the stored copy.
        const [dup] = await db
          .select()
          .from(chatMessages)
          .where(and(eq(chatMessages.senderUid, emp.uid), eq(chatMessages.clientId, d.clientId)))
          .limit(1);
        res.json({ message: dup ? mapMessage(dup) : null, duplicate: true });
        return;
      }
      await db.update(chatConversations).set({ lastMessageAt: row.createdAt }).where(eq(chatConversations.id, convId));
      await db
        .update(chatMembers)
        .set({ lastReadSeq: row.seq, lastDeliveredSeq: row.seq })
        .where(and(eq(chatMembers.conversationId, convId), eq(chatMembers.employeeUid, emp.uid)));
      const msg = mapMessage(row);
      const uids = await memberUids(convId);
      sendToUids(uids, { type: 'message', message: { ...msg, ackCount: 0, ackedByMe: false } });
      if (kind === 'announcement') {
        await audit(req, 'إرسال إعلان إداري', 'chat_message', row.id, `${conv.title}: ${row.body.slice(0, 120)}`);
        if (settings.notifyAnnouncements) {
          const recips = await db.select().from(employees).where(inArray(employees.uid, uids.filter((u) => u !== emp.uid)));
          for (const r of recips) {
            await pushNotificationPg({
              recipientUid: r.uid,
              recipientName: r.fullName,
              senderUid: emp.uid,
              senderName: emp.fullName,
              senderJobTitle: emp.jobTitle,
              category: 'system',
              priority: 'عاجل',
              title: `إعلان إداري: ${conv.title}`,
              message: row.body.slice(0, 500),
              targetSection: 'messenger',
              targetRef: convId,
            });
          }
        }
      }
      res.json({ message: msg });
    })
  );

  const canModify = async (req: AuthedReq, msg: MessageRow) => {
    const emp = req.employee!;
    const settings = await getSettings();
    if (hasPermission(emp, 'chat.settings')) return true;
    if (settings.editDeletePolicy !== 'own_within_window' || msg.senderUid !== emp.uid) return false;
    return Date.now() - msg.createdAt.getTime() <= settings.editWindowMinutes * 60_000;
  };

  app.put(
    '/api/chat/messages/:id',
    requireAuth,
    requireChat,
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const body = String(req.body?.body || '').trim().slice(0, 8000);
      const [msg] = await db.select().from(chatMessages).where(eq(chatMessages.id, String(req.params.id))).limit(1);
      if (!msg || msg.deletedAt || !(await membership(msg.conversationId, emp.uid)) || !body) {
        res.status(400).json({ error: 'تعذر تعديل الرسالة.' });
        return;
      }
      if (!(await canModify(req, msg))) {
        res.status(403).json({ error: 'سياسة المكتب لا تسمح بتعديل هذه الرسالة.' });
        return;
      }
      await db.transaction(async (tx) => {
        await tx.insert(chatMessageEdits).values({
          id: crypto.randomUUID(),
          messageId: msg.id,
          action: 'edit',
          previousBody: msg.body,
          newBody: body,
          actorUid: emp.uid,
          actorName: emp.fullName,
        });
        await tx.update(chatMessages).set({ body, editedAt: new Date() }).where(eq(chatMessages.id, msg.id));
      });
      const [updated] = await db.select().from(chatMessages).where(eq(chatMessages.id, msg.id)).limit(1);
      sendToUids(await memberUids(msg.conversationId), { type: 'message_updated', message: mapMessage(updated) });
      res.json({ message: mapMessage(updated) });
    })
  );

  app.delete(
    '/api/chat/messages/:id',
    requireAuth,
    requireChat,
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const [msg] = await db.select().from(chatMessages).where(eq(chatMessages.id, String(req.params.id))).limit(1);
      if (!msg || msg.deletedAt || !(await membership(msg.conversationId, emp.uid))) {
        res.status(400).json({ error: 'تعذر حذف الرسالة.' });
        return;
      }
      if (!(await canModify(req, msg))) {
        res.status(403).json({ error: 'سياسة المكتب لا تسمح بحذف هذه الرسالة.' });
        return;
      }
      // Soft delete: the content stays available to administrative review.
      await db.transaction(async (tx) => {
        await tx.insert(chatMessageEdits).values({
          id: crypto.randomUUID(),
          messageId: msg.id,
          action: 'delete',
          previousBody: msg.body,
          newBody: '',
          actorUid: emp.uid,
          actorName: emp.fullName,
        });
        await tx.update(chatMessages).set({ deletedAt: new Date(), deletedByUid: emp.uid }).where(eq(chatMessages.id, msg.id));
      });
      const [updated] = await db.select().from(chatMessages).where(eq(chatMessages.id, msg.id)).limit(1);
      sendToUids(await memberUids(msg.conversationId), { type: 'message_updated', message: mapMessage(updated) });
      res.json({ ok: true });
    })
  );

  app.post(
    '/api/chat/messages/:id/pin',
    requireAuth,
    requireChat,
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const [msg] = await db.select().from(chatMessages).where(eq(chatMessages.id, String(req.params.id))).limit(1);
      if (!msg || !(await membership(msg.conversationId, emp.uid))) {
        res.status(403).json({ error: 'لست عضواً في هذه المحادثة.' });
        return;
      }
      const [updated] = await db
        .update(chatMessages)
        .set({ isPinned: !msg.isPinned })
        .where(eq(chatMessages.id, msg.id))
        .returning();
      sendToUids(await memberUids(msg.conversationId), { type: 'message_updated', message: mapMessage(updated) });
      res.json({ message: mapMessage(updated) });
    })
  );

  app.post(
    '/api/chat/messages/:id/ack',
    requireAuth,
    requireChat,
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const [msg] = await db.select().from(chatMessages).where(eq(chatMessages.id, String(req.params.id))).limit(1);
      if (!msg || msg.kind !== 'announcement' || !(await membership(msg.conversationId, emp.uid))) {
        res.status(400).json({ error: 'تعذر تأكيد الاطلاع.' });
        return;
      }
      await db.insert(chatAnnouncementAcks).values({ messageId: msg.id, employeeUid: emp.uid }).onConflictDoNothing();
      const acks = await db.select().from(chatAnnouncementAcks).where(eq(chatAnnouncementAcks.messageId, msg.id));
      sendToUids(await memberUids(msg.conversationId), { type: 'ack', messageId: msg.id, ackCount: acks.length, uid: emp.uid });
      res.json({ ackCount: acks.length });
    })
  );

  app.get(
    '/api/chat/messages/:id/acks',
    requireAuth,
    requireChat,
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const [msg] = await db.select().from(chatMessages).where(eq(chatMessages.id, String(req.params.id))).limit(1);
      if (!msg || !(await membership(msg.conversationId, emp.uid))) {
        res.status(403).json({ error: 'لست عضواً في هذه المحادثة.' });
        return;
      }
      const rows = await db
        .select({ uid: chatAnnouncementAcks.employeeUid, ackedAt: chatAnnouncementAcks.ackedAt, name: employees.fullName })
        .from(chatAnnouncementAcks)
        .leftJoin(employees, eq(employees.uid, chatAnnouncementAcks.employeeUid))
        .where(eq(chatAnnouncementAcks.messageId, msg.id));
      res.json({ acks: rows.map((r) => ({ ...r, ackedAt: r.ackedAt.toISOString() })) });
    })
  );

  app.post(
    '/api/chat/conversations/:id/read',
    requireAuth,
    requireChat,
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const convId = String(req.params.id);
      const seq = Number(req.body?.seq || 0);
      const me = await membership(convId, emp.uid);
      if (!me) {
        res.status(403).json({ error: 'لست عضواً في هذه المحادثة.' });
        return;
      }
      if (seq > me.lastReadSeq) {
        await db
          .update(chatMembers)
          .set({ lastReadSeq: seq, lastDeliveredSeq: sql`greatest(${chatMembers.lastDeliveredSeq}, ${seq})` })
          .where(and(eq(chatMembers.conversationId, convId), eq(chatMembers.employeeUid, emp.uid)));
        sendToUids(await memberUids(convId), { type: 'read', conversationId: convId, uid: emp.uid, seq });
      }
      res.json({ ok: true });
    })
  );

  app.get(
    '/api/chat/search',
    requireAuth,
    requireChat,
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const q = String(req.query.q || '').trim().slice(0, 100);
      if (q.length < 2) {
        res.json({ results: [] });
        return;
      }
      const rows = await db
        .select({ m: chatMessages })
        .from(chatMessages)
        .innerJoin(chatMembers, and(eq(chatMembers.conversationId, chatMessages.conversationId), eq(chatMembers.employeeUid, emp.uid)))
        .where(and(ilike(chatMessages.body, `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`), sql`${chatMessages.deletedAt} is null`))
        .orderBy(desc(chatMessages.seq))
        .limit(50);
      res.json({ results: rows.map((r) => mapMessage(r.m)) });
    })
  );

  // Files are only served to members of the conversation (or to administrative reviewers).
  app.get(
    '/api/chat/attachments/:messageId/:attId',
    requireAuth,
    asyncHandler(async (req, res) => {
      const emp = req.employee!;
      const [msg] = await db.select().from(chatMessages).where(eq(chatMessages.id, String(req.params.messageId))).limit(1);
      const reviewer = hasPermission(emp, 'chat.review');
      if (!msg || (!reviewer && (msg.deletedAt || !(await membership(msg.conversationId, emp.uid))))) {
        res.status(404).json({ error: 'المرفق غير متاح.' });
        return;
      }
      const att = ((msg.attachments as ChatAttachment[]) || []).find((a) => a.id === String(req.params.attId));
      if (!att) {
        res.status(404).json({ error: 'المرفق غير موجود.' });
        return;
      }
      const abs = resolveInsideOffice(att.relPath);
      if (!fs.existsSync(abs)) {
        res.status(404).json({ error: 'الملف غير موجود على الخادم.' });
        return;
      }
      const inline = INLINE_MIME.test(att.mimeType);
      res.setHeader('Content-Type', inline ? att.mimeType : 'application/octet-stream');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      res.setHeader(
        'Content-Disposition',
        `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(att.fileName)}`
      );
      fs.createReadStream(abs).pipe(res);
    })
  );

  // ---------------------------------------------------------------- settings
  app.get(
    '/api/chat/settings',
    requireAuth,
    requirePerm('chat.settings'),
    asyncHandler(async (_req, res) => {
      res.json({ settings: await getSettings() });
    })
  );

  app.put(
    '/api/chat/settings',
    requireAuth,
    requirePerm('chat.settings'),
    asyncHandler(async (req, res) => {
      const parsed = SettingsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'إعدادات غير صالحة.' });
        return;
      }
      await db
        .insert(chatSettings)
        .values({ id: 'main', settings: parsed.data, updatedByUid: req.employee!.uid, updatedAt: new Date() })
        .onConflictDoUpdate({ target: chatSettings.id, set: { settings: parsed.data, updatedByUid: req.employee!.uid, updatedAt: new Date() } });
      settingsCache = null;
      await audit(req, 'تعديل إعدادات الدردشة', 'chat_settings', 'main', JSON.stringify(parsed.data).slice(0, 500));
      broadcastAll({ type: 'settings' });
      res.json({ settings: await getSettings() });
    })
  );

  // ------------------------------------------------------------ administrative review
  // Managers with chat.review can read every work conversation, including deleted messages and edit history.
  // Every view and export is written to the audit log.
  app.get(
    '/api/chat/review/conversations',
    requireAuth,
    requirePerm('chat.review'),
    asyncHandler(async (req, res) => {
      const employeeUid = String(req.query.employeeUid || '');
      const rows = await db.execute(sql`
        select c.id, c.type, c.title, c.request_id, c.ministry_id, c.created_by_name, c.created_at, c.last_message_at,
          (select count(*)::int from chat_messages m where m.conversation_id = c.id) as message_count,
          (select string_agg(e.full_name, '، ' order by e.full_name) from chat_members cm join employees e on e.uid = cm.employee_uid
             where cm.conversation_id = c.id) as member_names
        from chat_conversations c
        ${employeeUid ? sql`where exists (select 1 from chat_members cm2 where cm2.conversation_id = c.id and cm2.employee_uid = ${employeeUid})` : sql``}
        order by coalesce(c.last_message_at, c.created_at) desc
        limit 500`);
      res.json({ conversations: rows.rows });
    })
  );

  app.get(
    '/api/chat/review/conversations/:id',
    requireAuth,
    requirePerm('chat.review'),
    asyncHandler(async (req, res) => {
      const convId = String(req.params.id);
      const [conv] = await db.select().from(chatConversations).where(eq(chatConversations.id, convId)).limit(1);
      if (!conv) {
        res.status(404).json({ error: 'المحادثة غير موجودة.' });
        return;
      }
      const msgs = await db.select().from(chatMessages).where(eq(chatMessages.conversationId, convId)).orderBy(asc(chatMessages.seq)).limit(5000);
      const edits = msgs.length
        ? await db.select().from(chatMessageEdits).where(inArray(chatMessageEdits.messageId, msgs.map((m) => m.id))).orderBy(asc(chatMessageEdits.createdAt))
        : [];
      await audit(req, 'اطلاع إداري على محادثة', 'chat_conversation', convId, `${conv.title || 'محادثة فردية'} (${msgs.length} رسالة)`);
      res.json({
        conversation: { ...conv, createdAt: conv.createdAt.toISOString(), updatedAt: conv.updatedAt.toISOString(), lastMessageAt: conv.lastMessageAt?.toISOString() || null },
        messages: msgs.map((m) => mapMessage(m, true)),
        edits: edits.map((e) => ({ ...e, createdAt: e.createdAt.toISOString() })),
      });
    })
  );

  app.get(
    '/api/chat/review/search',
    requireAuth,
    requirePerm('chat.review'),
    asyncHandler(async (req, res) => {
      const q = String(req.query.q || '').trim().slice(0, 100);
      const employeeUid = String(req.query.employeeUid || '');
      const requestId = String(req.query.requestId || '');
      const conversationId = String(req.query.conversationId || '');
      const from = String(req.query.from || '');
      const to = String(req.query.to || '');
      const conds = [];
      if (q) conds.push(ilike(chatMessages.body, `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`));
      if (employeeUid) conds.push(eq(chatMessages.senderUid, employeeUid));
      if (requestId) conds.push(eq(chatMessages.requestId, requestId));
      if (conversationId) conds.push(eq(chatMessages.conversationId, conversationId));
      if (/^\d{4}-\d{2}-\d{2}$/.test(from)) conds.push(sql`${chatMessages.createdAt} >= ${from}::date`);
      if (/^\d{4}-\d{2}-\d{2}$/.test(to)) conds.push(sql`${chatMessages.createdAt} < (${to}::date + 1)`);
      const rows = await db
        .select({ m: chatMessages, title: chatConversations.title, type: chatConversations.type })
        .from(chatMessages)
        .innerJoin(chatConversations, eq(chatConversations.id, chatMessages.conversationId))
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(chatMessages.seq))
        .limit(1000);
      if (req.query.export === '1') {
        if (!hasPermission(req.employee!, 'chat.export')) {
          res.status(403).json({ error: 'لا تملك صلاحية تصدير سجل المراسلات.' });
          return;
        }
        await audit(req, 'تصدير سجل المراسلات', 'chat_review', conversationId || 'search', `${rows.length} رسالة · ${[q && `بحث: ${q}`, employeeUid && 'موظف محدد', from && `من ${from}`, to && `إلى ${to}`].filter(Boolean).join(' · ')}`);
      } else {
        await audit(req, 'بحث إداري في سجل المراسلات', 'chat_review', conversationId || 'search', `${rows.length} نتيجة${q ? ` · ${q}` : ''}`);
      }
      res.json({ results: rows.map((r) => ({ ...mapMessage(r.m, true), conversationTitle: r.title, conversationType: r.type })) });
    })
  );
}

// --------------------------------------------------------------------------------------------- websocket
export function attachChatRealtime(server: http.Server, ctx: Pick<ChatContext, 'verifyToken' | 'isAllowedOrigin'>) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    if (!req.url || !req.url.startsWith('/api/chat/ws')) return; // other upgrades (Vite HMR) are left alone
    if (!ctx.isAllowedOrigin(req)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  wss.on('connection', (ws: WebSocket, upgradeReq: http.IncomingMessage) => {
    let client: Client | null = null;
    // The token is sent as the first message (never in the URL, so it doesn't end up in proxy logs).
    const authTimer = setTimeout(() => ws.close(4001, 'auth timeout'), 10_000);

    ws.on('message', async (raw) => {
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (!client) {
        if (data.type !== 'auth' || typeof data.token !== 'string') return;
        const emp = await ctx.verifyToken(data.token, upgradeReq).catch(() => null);
        const settings = await getSettings();
        if (!emp || !hasPermission(emp, 'chat.use') || !settings.enabled) {
          send(ws, { type: 'auth_error' });
          ws.close(4003, 'forbidden');
          return;
        }
        clearTimeout(authTimer);
        client = { ws, emp, alive: true };
        const wasOnline = (clients.get(emp.uid)?.size || 0) > 0;
        if (!clients.has(emp.uid)) clients.set(emp.uid, new Set());
        clients.get(emp.uid)!.add(client);
        (ws as WebSocket & { token?: string }).token = data.token;
        send(ws, { type: 'ready', online: onlineUids() });
        if (!wasOnline) broadcastAll({ type: 'presence', uid: emp.uid, online: true });
        void db.update(employees).set({ lastActivityAt: new Date() }).where(eq(employees.uid, emp.uid));
        return;
      }
      const emp = client.emp;
      if (data.type === 'ping') {
        send(ws, { type: 'pong' });
        return;
      }
      const conversationId = typeof data.conversationId === 'string' ? data.conversationId : '';
      if (!conversationId || !(await membership(conversationId, emp.uid))) return;
      if (data.type === 'typing') {
        const uids = (await memberUids(conversationId)).filter((u) => u !== emp.uid);
        sendToUids(uids, { type: 'typing', conversationId, uid: emp.uid, name: emp.fullName });
      } else if (data.type === 'delivered' && typeof data.seq === 'number') {
        await db
          .update(chatMembers)
          .set({ lastDeliveredSeq: sql`greatest(${chatMembers.lastDeliveredSeq}, ${data.seq})` })
          .where(and(eq(chatMembers.conversationId, conversationId), eq(chatMembers.employeeUid, emp.uid)));
        sendToUids(await memberUids(conversationId), { type: 'delivered', conversationId, uid: emp.uid, seq: data.seq });
      }
    });

    ws.on('pong', () => {
      if (client) client.alive = true;
    });

    ws.on('close', () => {
      clearTimeout(authTimer);
      if (!client) return;
      const set = clients.get(client.emp.uid);
      set?.delete(client);
      if (set && set.size === 0) {
        clients.delete(client.emp.uid);
        broadcastAll({ type: 'presence', uid: client.emp.uid, online: false });
        void db.update(employees).set({ lastActivityAt: new Date() }).where(eq(employees.uid, client.emp.uid));
      }
    });
  });

  // Drop dead connections and sessions that were revoked or disabled since they connected.
  const sweep = setInterval(async () => {
    for (const set of clients.values()) {
      for (const c of set) {
        if (!c.alive) {
          c.ws.terminate();
          continue;
        }
        c.alive = false;
        c.ws.ping();
        const token = (c.ws as WebSocket & { token?: string }).token;
        if (token && !(await ctx.verifyToken(token).catch(() => null))) c.ws.close(4003, 'session ended');
      }
    }
  }, 30_000);
  sweep.unref();

  // Live office activity for managers' dashboards.
  auditEvents.on('appended', (entry) => {
    broadcastAll({ type: 'activity', entry }, (emp) => hasPermission(emp, 'dashboard.manager'));
  });

  // Retention policy: hourly purge of messages older than the configured number of days (0 = keep forever).
  const retention = setInterval(async () => {
    try {
      const settings = await getSettings();
      if (!settings.retentionDays) return;
      const cutoff = new Date(Date.now() - settings.retentionDays * 86_400_000);
      const old = await db.select().from(chatMessages).where(lt(chatMessages.createdAt, cutoff)).limit(2000);
      if (old.length === 0) return;
      for (const m of old) {
        for (const a of (m.attachments as ChatAttachment[]) || []) {
          try {
            fs.rmSync(resolveInsideOffice(a.relPath), { force: true });
          } catch {
            // already gone
          }
        }
      }
      await db.delete(chatMessages).where(inArray(chatMessages.id, old.map((m) => m.id)));
      await appendAuditPg({
        actorUid: 'system',
        actorName: 'النظام',
        action: 'حذف رسائل منتهية الاحتفاظ',
        module: 'chat',
        targetType: 'chat_retention',
        targetId: 'retention',
        details: `${old.length} رسالة أقدم من ${settings.retentionDays} يوم`,
      });
    } catch (err) {
      console.error('[POMS-CHAT] retention error:', err);
    }
  }, 60 * 60 * 1000);
  retention.unref();

  return wss;
}

export const CHAT_ATTACHMENTS_DIR = path.join(OFFICE_BASE_DIR, ATTACH_DIR_REL);
