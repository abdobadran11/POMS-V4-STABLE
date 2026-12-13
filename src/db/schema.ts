import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const secretariats = pgTable('secretariats', {
  id: text('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull().unique(),
  description: text('description').notNull().default(''),
  leaderUid: text('leader_uid').notNull().default(''),
  isActive: boolean('is_active').notNull().default(true),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const employees = pgTable(
  'employees',
  {
    id: text('id').primaryKey(),
    uid: text('uid').notNull().unique(),
    firebaseUid: text('firebase_uid').unique(),
    username: text('username').notNull().unique(),
    email: text('email'),
    passwordHash: text('password_hash').notNull(),
    fullName: text('full_name').notNull(),
    phone: text('phone').notNull().default(''),
    nationalId: text('national_id').notNull().default(''),
    jobTitle: text('job_title').notNull(),
    department: text('department').notNull(),
    secretariatId: text('secretariat_id'),
    role: text('role').notNull(),
    permissions: jsonb('permissions').$type<string[]>().notNull().default([]),
    status: text('status').notNull().default('active'),
    profilePhotoPath: text('profile_photo_path').notNull().default(''),
    notes: text('notes').notNull().default(''),
    activeSeconds: integer('active_seconds').notNull().default(0),
    citizensRegisteredCount: integer('citizens_registered_count').notNull().default(0),
    requestsCreatedCount: integer('requests_created_count').notNull().default(0),
    lettersCreatedCount: integer('letters_created_count').notNull().default(0),
    printsCount: integer('prints_count').notNull().default(0),
    completedRequestsCount: integer('completed_requests_count').notNull().default(0),
    failedLoginAttempts: integer('failed_login_attempts').notNull().default(0),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    lastActivityLabel: text('last_activity_label').notNull().default(''),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true }),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('employees_role_idx').on(table.role),
    index('employees_secretariat_idx').on(table.secretariatId),
  ]
);

export const sessions = pgTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    tokenHash: text('token_hash').notNull().unique(),
    employeeId: text('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    employeeUid: text('employee_uid').notNull(),
    deviceName: text('device_name').notNull().default('Web Browser'),
    userAgent: text('user_agent').notNull().default(''),
    ipAddress: text('ip_address').notNull().default(''),
    isRevoked: boolean('is_revoked').notNull().default(false),
    lastActiveAt: timestamp('last_active_at', { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('sessions_employee_id_idx').on(table.employeeId),
    index('sessions_employee_uid_idx').on(table.employeeUid),
  ]
);

export const citizens = pgTable(
  'citizens',
  {
    id: text('id').primaryKey(),
    seqNumber: integer('seq_number').notNull().unique(),
    registrationNumber: text('registration_number').notNull().unique(),
    fullName: text('full_name').notNull(),
    age: integer('age').notNull().default(30),
    nationalId: text('national_id').notNull().unique(),
    phone: text('phone').notNull(),
    whatsapp: text('whatsapp').notNull().default(''),
    governorate: text('governorate').notNull(),
    center: text('center').notNull(),
    village: text('village').notNull().default(''),
    detailedAddress: text('detailed_address').notNull(),
    reviewStatus: text('review_status').notNull(),
    registrationSource: text('registration_source').notNull(),
    registeredByUid: text('registered_by_uid').notNull(),
    registeredByName: text('registered_by_name').notNull(),
    initialRequestType: text('initial_request_type').notNull().default(''),
    initialRequestDescription: text('initial_request_description').notNull().default(''),
    reviewNotes: text('review_notes').notNull().default(''),
    hasFrontId: boolean('has_front_id').notNull().default(false),
    hasBackId: boolean('has_back_id').notNull().default(false),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('citizens_governorate_idx').on(table.governorate)]
);

export const citizenDocs = pgTable(
  'citizen_docs',
  {
    id: text('id').primaryKey(),
    citizenId: text('citizen_id')
      .notNull()
      .references(() => citizens.id, { onDelete: 'cascade' }),
    docType: text('doc_type').notNull(),
    mimeType: text('mime_type').notNull(),
    fileName: text('file_name').notNull(),
    fileSize: integer('file_size').notNull(),
    relPath: text('rel_path').notNull(),
    uploadedByUid: text('uploaded_by_uid').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('citizen_docs_citizen_idx').on(table.citizenId)]
);

export const ministries = pgTable('ministries', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  code: text('code').notNull().unique(),
  sector: text('sector').notNull(),
  contactPerson: text('contact_person').notNull().default(''),
  phone: text('phone').notNull().default(''),
  email: text('email').notNull().default(''),
  address: text('address').notNull().default(''),
  departments: jsonb('departments').$type<string[]>().notNull().default([]),
  isActive: boolean('is_active').notNull().default(true),
  notes: text('notes').notNull().default(''),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const requests = pgTable(
  'requests',
  {
    id: text('id').primaryKey(),
    requestNumber: text('request_number').notNull(),
    direction: text('direction').notNull(),
    saderNumber: text('sader_number').notNull().default(''),
    waredNumber: text('wared_number').notNull().default(''),
    requestType: text('request_type').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull(),
    citizenId: text('citizen_id')
      .notNull()
      .references(() => citizens.id, { onDelete: 'restrict' }),
    citizenName: text('citizen_name').notNull(),
    citizenNationalId: text('citizen_national_id').notNull().default(''),
    citizenPhone: text('citizen_phone').notNull().default(''),
    ministryId: text('ministry_id').notNull().default(''),
    ministryName: text('ministry_name').notNull().default(''),
    secretariatId: text('secretariat_id').notNull().default(''),
    status: text('status').notNull(),
    priority: text('priority').notNull(),
    assignedToUid: text('assigned_to_uid').notNull().default(''),
    assignedToName: text('assigned_to_name').notNull().default(''),
    createdByUid: text('created_by_uid').notNull(),
    createdByName: text('created_by_name').notNull(),
    submissionDate: text('submission_date').notNull(),
    deadlineDate: text('deadline_date').notNull().default(''),
    completionDate: text('completion_date').notNull().default(''),
    officialResponse: text('official_response').notNull().default(''),
    readyForPrint: boolean('ready_for_print').notNull().default(false),
    handwrittenAttachments: jsonb('handwritten_attachments').$type<unknown[]>().notNull().default([]),
    ministryReplyAttachments: jsonb('ministry_reply_attachments').$type<unknown[]>().notNull().default([]),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('requests_number_uidx').on(table.requestNumber),
    index('requests_citizen_idx').on(table.citizenId),
    index('requests_status_idx').on(table.status),
    index('requests_assigned_idx').on(table.assignedToUid),
  ]
);

export const requestMinistries = pgTable(
  'request_ministries',
  {
    id: text('id').primaryKey().default(sql`gen_random_uuid()::text`),
    requestId: text('request_id')
      .notNull()
      .references(() => requests.id, { onDelete: 'cascade' }),
    ministryId: text('ministry_id')
      .notNull()
      .references(() => ministries.id, { onDelete: 'restrict' }),
    ministryName: text('ministry_name').notNull().default(''),
    ministryRequestNumber: text('ministry_request_number').notNull(),
    dispatchStatus: text('dispatch_status').notNull().default('not_sent'),
    sentAt: timestamp('sent_at'),
    sentByUid: text('sent_by_uid'),
    sentByName: text('sent_by_name'),
    officialResponse: text('official_response'),
    replyAttachments: jsonb('reply_attachments').$type<unknown[]>().notNull().default([]),
    actionNote: text('action_note'),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('request_ministries_request_idx').on(table.requestId),
    index('request_ministries_ministry_idx').on(table.ministryId),
    index('request_ministries_status_idx').on(table.dispatchStatus),
    uniqueIndex('request_ministries_request_ministry_unique').on(
      table.requestId,
      table.ministryId
    ),
    uniqueIndex('request_ministries_ministry_request_number_unique').on(
      table.ministryRequestNumber
    ),
  ]
);

export const requestHistory = pgTable(
  'request_history',
  {
    id: text('id').primaryKey(),
    requestId: text('request_id')
      .notNull()
      .references(() => requests.id, { onDelete: 'cascade' }),
    requestNumber: text('request_number').notNull(),
    fromStatus: text('from_status').notNull(),
    toStatus: text('to_status').notNull(),
    actionNote: text('action_note').notNull(),
    actorUid: text('actor_uid').notNull(),
    actorName: text('actor_name').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('request_history_req_idx').on(table.requestId)]
);

export const archiveDocs = pgTable(
  'archive_docs',
  {
    id: text('id').primaryKey(),
    archivePath: text('archive_path').notNull(),
    relFilePath: text('rel_file_path').notNull(),
    monthFolder: text('month_folder').notNull(),
    requestType: text('request_type').notNull(),
    ministryId: text('ministry_id').notNull().default(''),
    ministryName: text('ministry_name').notNull(),
    requestId: text('request_id').notNull().default(''),
    requestNumber: text('request_number').notNull(),
    citizenId: text('citizen_id').notNull().default(''),
    citizenName: text('citizen_name').notNull().default(''),
    fileName: text('file_name').notNull(),
    fileFormat: text('file_format').notNull(),
    mimeType: text('mime_type').notNull(),
    fileSize: integer('file_size').notNull(),
    uploadedByUid: text('uploaded_by_uid').notNull(),
    uploadedByName: text('uploaded_by_name').notNull(),
    notes: text('notes').notNull().default(''),
    sourceType: text('source_type').notNull().default('manual'),
    legacyBatchName: text('legacy_batch_name').notNull().default(''),
    relativeSubPath: text('relative_sub_path').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('archive_docs_source_idx').on(table.sourceType),
    index('archive_docs_month_idx').on(table.monthFolder),
    index('archive_docs_req_idx').on(table.requestId),
  ]
);

export const letterTemplates = pgTable('letter_templates', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  officeTitle: text('office_title').notNull(),
  deputyName: text('deputy_name').notNull(),
  headerSubtitle: text('header_subtitle').notNull().default(''),
  bodyTemplate: text('body_template').notNull(),
  signatureTitle: text('signature_title').notNull(),
  footerText: text('footer_text').notNull(),
  isDefault: boolean('is_default').notNull().default(false),
  updatedByUid: text('updated_by_uid').notNull(),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const printedDocs = pgTable(
  'printed_docs',
  {
    id: text('id').primaryKey(),
    referenceNumber: text('reference_number').notNull(),
    title: text('title').notNull(),
    requestId: text('request_id').notNull().default(''),
    requestNumber: text('request_number').notNull().default(''),
    citizenName: text('citizen_name').notNull().default(''),
    ministryName: text('ministry_name').notNull().default(''),
    renderedContent: text('rendered_content').notNull(),
    officeTitle: text('office_title').notNull().default(''),
    deputyName: text('deputy_name').notNull().default(''),
    signatureTitle: text('signature_title').notNull().default(''),
    footerText: text('footer_text').notNull().default(''),
    status: text('status').notNull().default('pending_print'),
    createdByUid: text('created_by_uid').notNull(),
    createdByName: text('created_by_name').notNull(),
    printedByUid: text('printed_by_uid').notNull().default(''),
    printedByName: text('printed_by_name').notNull().default(''),
    printCount: integer('print_count').notNull().default(0),
    version: integer('version').notNull().default(1),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('printed_docs_ref_uidx').on(table.referenceNumber)]
);

export const notifications = pgTable(
  'notifications',
  {
    id: text('id').primaryKey(),
    recipientUid: text('recipient_uid').notNull(),
    recipientName: text('recipient_name').notNull(),
    senderUid: text('sender_uid').notNull(),
    senderName: text('sender_name').notNull(),
    senderJobTitle: text('sender_job_title').notNull().default(''),
    category: text('category').notNull(),
    priority: text('priority').notNull().default('عادي'),
    title: text('title').notNull(),
    message: text('message').notNull(),
    targetSection: text('target_section').notNull(),
    targetRef: text('target_ref').notNull().default(''),
    isRead: boolean('is_read').notNull().default(false),
    readAt: timestamp('read_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('notifications_recipient_idx').on(table.recipientUid, table.isRead)]
);

export const trashItems = pgTable(
  'trash_items',
  {
    id: text('id').primaryKey(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    title: text('title').notNull(),
    subtitle: text('subtitle').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    relatedDocs: jsonb('related_docs').$type<unknown[]>(),
    relatedHistory: jsonb('related_history').$type<unknown[]>(),
    relatedArchiveDocs: jsonb('related_archive_docs').$type<unknown[]>(),
    deletedByUid: text('deleted_by_uid').notNull(),
    deletedByName: text('deleted_by_name').notNull(),
    deletedByJobTitle: text('deleted_by_job_title').notNull().default(''),
    deletedByRole: text('deleted_by_role').notNull(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('trash_items_type_idx').on(table.entityType)]
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: text('id').primaryKey(),
    actorUid: text('actor_uid').notNull(),
    actorUsername: text('actor_username').notNull().default(''),
    actorName: text('actor_name').notNull(),
    action: text('action').notNull(),
    module: text('module').notNull().default('system'),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    details: text('details').notNull(),
    ipAddress: text('ip_address').notNull().default(''),
    userAgent: text('user_agent').notNull().default(''),
    prevValues: jsonb('prev_values').$type<Record<string, unknown> | null>(),
    newValues: jsonb('new_values').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('audit_logs_actor_idx').on(table.actorUid),
    index('audit_logs_created_idx').on(table.createdAt),
    index('audit_logs_module_created_idx').on(table.module, table.createdAt.desc()),
  ]
);

export const officeSettings = pgTable('office_settings', {
  id: text('id').primaryKey(),
  officeName: text('office_name').notNull(),
  deputyName: text('deputy_name').notNull(),
  governorate: text('governorate').notNull(),
  address: text('address').notNull().default(''),
  phone: text('phone').notNull().default(''),
  email: text('email').notNull().default(''),
  defaultFooter: text('default_footer').notNull().default(''),
  backupSchedule: text('backup_schedule').notNull().default('daily'),
  backupRetentionDays: integer('backup_retention_days').notNull().default(30),
  customDistricts: jsonb('custom_districts').$type<Record<string, string[]>>().notNull().default({}),
  defaultMinistriesSeeded: boolean('default_ministries_seeded').notNull().default(false),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const backupRecords = pgTable('backup_records', {
  id: text('id').primaryKey(),
  backupType: text('backup_type').notNull(),
  fileName: text('file_name').notNull(),
  relFilePath: text('rel_file_path').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  checksumSha256: text('checksum_sha256').notNull(),
  encrypted: boolean('encrypted').notNull().default(true),
  status: text('status').notNull().default('verified'),
  createdByUid: text('created_by_uid').notNull(),
  createdByName: text('created_by_name').notNull(),
  notes: text('notes').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

// One-time recovery key for the super admin (only a scrypt hash is stored; the key itself is shown once).
export const accountRecoveryKeys = pgTable('account_recovery_keys', {
  employeeUid: text('employee_uid')
    .primaryKey()
    .references(() => employees.uid, { onDelete: 'cascade' }),
  keyHash: text('key_hash').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const whatsappGroups = pgTable(
  'whatsapp_groups',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    groupType: text('group_type').notNull().default('ministry'),
    entityName: text('entity_name').notNull().default(''),
    ministryId: text('ministry_id').references(() => ministries.id, {
      onDelete: 'set null',
    }),
    purpose: text('purpose').notNull().default('general'),
    // Request type the group is limited to ('' = every type); used to pick the right group automatically.
    requestType: text('request_type').notNull().default(''),
    description: text('description').notNull().default(''),
    inviteUrl: text('invite_url').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    // At most one default group per ministry / entity (enforced by the API).
    isDefault: boolean('is_default').notNull().default(false),
    notes: text('notes').notNull().default(''),
    createdByUid: text('created_by_uid').notNull(),
    createdByName: text('created_by_name').notNull().default(''),
    updatedByUid: text('updated_by_uid').notNull(),
    updatedByName: text('updated_by_name').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('whatsapp_groups_ministry_idx').on(table.ministryId),
    index('whatsapp_groups_type_idx').on(table.groupType),
    index('whatsapp_groups_active_idx').on(table.isActive),
  ]
);

export const whatsappTemplates = pgTable('whatsapp_templates', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  templateType: text('template_type').notNull().default('custom'),
  body: text('body').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  isSystem: boolean('is_system').notNull().default(false),
  createdByUid: text('created_by_uid').notNull().default(''),
  createdByName: text('created_by_name').notNull().default(''),
  updatedByUid: text('updated_by_uid').notNull().default(''),
  updatedByName: text('updated_by_name').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// --- POMS Messenger (internal work chat; independent of WhatsApp) ---
export const chatConversations = pgTable(
  'chat_conversations',
  {
    id: text('id').primaryKey(),
    // direct | group | department | announcement
    type: text('type').notNull().default('direct'),
    title: text('title').notNull().default(''),
    description: text('description').notNull().default(''),
    isPrivate: boolean('is_private').notNull().default(true),
    secretariatId: text('secretariat_id'),
    requestId: text('request_id').references(() => requests.id, { onDelete: 'set null' }),
    ministryId: text('ministry_id').references(() => ministries.id, { onDelete: 'set null' }),
    // Sorted "uidA|uidB" so a pair of employees has exactly one direct conversation.
    directKey: text('direct_key').unique(),
    createdByUid: text('created_by_uid').notNull(),
    createdByName: text('created_by_name').notNull().default(''),
    isArchived: boolean('is_archived').notNull().default(false),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('chat_conversations_last_msg_idx').on(table.lastMessageAt),
    index('chat_conversations_request_idx').on(table.requestId),
  ]
);

export const chatMembers = pgTable(
  'chat_members',
  {
    conversationId: text('conversation_id')
      .notNull()
      .references(() => chatConversations.id, { onDelete: 'cascade' }),
    employeeUid: text('employee_uid')
      .notNull()
      .references(() => employees.uid, { onDelete: 'cascade' }),
    role: text('role').notNull().default('member'),
    lastReadSeq: bigint('last_read_seq', { mode: 'number' }).notNull().default(0),
    lastDeliveredSeq: bigint('last_delivered_seq', { mode: 'number' }).notNull().default(0),
    isMuted: boolean('is_muted').notNull().default(false),
    joinedAt: timestamp('joined_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.conversationId, table.employeeUid] }),
    index('chat_members_employee_idx').on(table.employeeUid),
  ]
);

export const chatMessages = pgTable(
  'chat_messages',
  {
    id: text('id').primaryKey(),
    // Global ordering; clients resume after a reconnect with "messages after seq N".
    seq: bigserial('seq', { mode: 'number' }).notNull().unique(),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => chatConversations.id, { onDelete: 'cascade' }),
    senderUid: text('sender_uid').notNull(),
    senderName: text('sender_name').notNull().default(''),
    // text | image | file | audio | announcement | system
    kind: text('kind').notNull().default('text'),
    body: text('body').notNull().default(''),
    attachments: jsonb('attachments').$type<unknown[]>().notNull().default([]),
    replyToId: text('reply_to_id'),
    forwardedFromId: text('forwarded_from_id'),
    requestId: text('request_id'),
    ministryId: text('ministry_id'),
    archiveDocId: text('archive_doc_id'),
    // Client-generated id: a resend after a dropped connection is stored once.
    clientId: text('client_id'),
    isPinned: boolean('is_pinned').notNull().default(false),
    editedAt: timestamp('edited_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    deletedByUid: text('deleted_by_uid'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('chat_messages_conv_seq_idx').on(table.conversationId, table.seq),
    index('chat_messages_sender_idx').on(table.senderUid),
    index('chat_messages_created_idx').on(table.createdAt),
    index('chat_messages_request_idx').on(table.requestId),
    uniqueIndex('chat_messages_client_idx').on(table.senderUid, table.clientId),
  ]
);

// Full history of edits and deletions (kept for administrative review).
export const chatMessageEdits = pgTable(
  'chat_message_edits',
  {
    id: text('id').primaryKey(),
    messageId: text('message_id')
      .notNull()
      .references(() => chatMessages.id, { onDelete: 'cascade' }),
    action: text('action').notNull(),
    previousBody: text('previous_body').notNull().default(''),
    newBody: text('new_body').notNull().default(''),
    actorUid: text('actor_uid').notNull(),
    actorName: text('actor_name').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('chat_message_edits_msg_idx').on(table.messageId)]
);

export const chatAnnouncementAcks = pgTable(
  'chat_announcement_acks',
  {
    messageId: text('message_id')
      .notNull()
      .references(() => chatMessages.id, { onDelete: 'cascade' }),
    employeeUid: text('employee_uid').notNull(),
    ackedAt: timestamp('acked_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.messageId, table.employeeUid] })]
);

export const chatSettings = pgTable('chat_settings', {
  id: text('id').primaryKey(),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  updatedByUid: text('updated_by_uid').notNull().default(''),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// T02: local daily union of sampled app activity, never a raw event stream.
export const appActivityDays = pgTable('app_activity_days', {
  employeeUid: text('employee_uid').notNull().references(() => employees.uid, { onDelete: 'cascade' }),
  localDay: text('local_day').notNull(),
  activeRanges: jsonb('active_ranges').$type<[number, number][]>().notNull().default([]),
  idleRanges: jsonb('idle_ranges').$type<[number, number][]>().notNull().default([]),
  activeSeconds: integer('active_seconds').notNull().default(0),
  idleSeconds: integer('idle_seconds').notNull().default(0),
}, (t) => [primaryKey({ columns: [t.employeeUid, t.localDay] })]);

// T03: separate administrative field-work records, not application usage.
export const officeMissions = pgTable('office_missions', {
  id: text('id').primaryKey(),
  employeeUid: text('employee_uid').notNull().references(() => employees.uid, { onDelete: 'cascade' }),
  createdByUid: text('created_by_uid').notNull(),
  destination: text('destination').notNull(),
  purpose: text('purpose').notNull(),
  plannedStart: timestamp('planned_start', { withTimezone: true }).notNull(),
  plannedEnd: timestamp('planned_end', { withTimezone: true }).notNull(),
  actualStart: timestamp('actual_start', { withTimezone: true }),
  actualEnd: timestamp('actual_end', { withTimezone: true }),
  status: text('status').notNull().default('pending'),
  result: text('result').notNull().default(''),
  decisionReason: text('decision_reason').notNull().default(''),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index('office_missions_employee_idx').on(t.employeeUid,t.plannedStart), uniqueIndex('office_missions_one_running_idx').on(t.employeeUid).where(sql`status='running'`)]);
