export type EmployeeRole =
  | 'super_admin'
  | 'office_owner'
  | 'secretary_general'
  | 'secretariat_leader'
  | 'employee'
  | 'member'
  | 'reception'
  | 'followup'
  | 'printing';

export const ROLE_LABELS: Record<EmployeeRole, string> = {
  super_admin: 'مدير النظام (Super Admin)',
  office_owner: 'مالك المكتب',
  secretary_general: 'الأمين العام',
  secretariat_leader: 'أمين أمانة',
  employee: 'موظف',
  member: 'عضو',
  reception: 'موظف استقبال',
  followup: 'موظف متابعة',
  printing: 'موظف طباعة',
};

export interface PermissionDefinition {
  key: string;
  label: string;
  group: string;
}

export const ALL_PERMISSIONS: PermissionDefinition[] = [
  { key: 'dashboard.manager', label: 'لوحة تحكم مدير النظام', group: 'لوحة التحكم' },
  { key: 'missions.use', label: 'المأموريات الشخصية', group: 'المأموريات' },
  { key: 'missions.manage', label: 'إدارة واعتماد المأموريات', group: 'المأموريات' },
  { key: 'presence.self', label: 'عرض حضوري في التطبيق (المتابعة الحية)', group: 'المتابعة الحية' },
  { key: 'presence.team', label: 'متابعة حضور موظفي أمانتي', group: 'المتابعة الحية' },
  { key: 'presence.all', label: 'متابعة حضور جميع الموظفين', group: 'المتابعة الحية' },
  { key: 'presence.audit', label: 'سجل من اطّلع على المتابعة الحية', group: 'المتابعة الحية' },
  { key: 'citizens.view', label: 'عرض سجل المواطنين', group: 'المواطنون' },
  { key: 'citizens.create', label: 'تسجيل واستيراد مواطن جديد', group: 'المواطنون' },
  { key: 'citizens.edit', label: 'تعديل بيانات المواطنين', group: 'المواطنون' },
  { key: 'citizens.review', label: 'اعتماد ورفض تسجيلات المواطنين', group: 'المواطنون' },
  { key: 'citizens.delete', label: 'حذف سجل مواطن (سلة المهملات)', group: 'المواطنون' },
  { key: 'citizens.export', label: 'تصدير بيانات المواطنين Excel', group: 'المواطنون' },
  { key: 'citizens.view_id_cards', label: 'عرض صور البطاقة القومية', group: 'المواطنون' },
  { key: 'requests.view', label: 'عرض الطلبات والصادر والوارد', group: 'الطلبات' },
  { key: 'requests.create', label: 'تسجيل طلب / شكوى جديدة', group: 'الطلبات' },
  { key: 'requests.update', label: 'تحديث حالة الطلبات والردود', group: 'الطلبات' },
  { key: 'requests.assign', label: 'توجيه وإحالة الطلبات للموظفين', group: 'الطلبات' },
  { key: 'requests.approve', label: 'اعتماد الردود النهائية للطلبات', group: 'الطلبات' },
  { key: 'requests.delete', label: 'حذف الطلبات (سلة المهملات)', group: 'الطلبات' },
  { key: 'ministries.view', label: 'عرض قاعدة الوزارات والجهات', group: 'الوزارات' },
  { key: 'ministries.manage', label: 'إضافة وتعديل وحذف الوزارات', group: 'الوزارات' },
  { key: 'archive.view', label: 'الاطلاع على الأرشيف الإلكتروني', group: 'الأرشيف' },
  { key: 'archive.upload', label: 'رفع وأرشفة المستندات والملفات القديمة', group: 'الأرشيف' },
  { key: 'archive.delete', label: 'حذف ملفات الأرشيف (سلة المهملات)', group: 'الأرشيف' },
  { key: 'archive.download', label: 'تنزيل ملفات الأرشيف', group: 'الأرشيف' },
  { key: 'archive.download_original', label: 'تنزيل أصول الخطابات الرسمية', group: 'الأرشيف' },
  { key: 'archive.print', label: 'طباعة مستندات الأرشيف', group: 'الأرشيف' },
  { key: 'archive.edit', label: 'تعديل بيانات وإصدارات المستندات', group: 'الأرشيف' },
  { key: 'archive.move', label: 'نقل ونسخ ملفات ومجلدات الأرشيف', group: 'الأرشيف' },
  { key: 'archive.restore', label: 'استعادة من سلة محذوفات الأرشيف', group: 'الأرشيف' },
  { key: 'archive.export', label: 'تصدير مجلدات الأرشيف', group: 'الأرشيف' },
  { key: 'archive.scan', label: 'استخدام مركز الاسكنر', group: 'الأرشيف' },
  { key: 'archive.folders', label: 'إدارة مجلدات الأرشيف وصلاحياتها', group: 'الأرشيف' },
  { key: 'archive.confidential', label: 'الاطلاع على المستندات السرية', group: 'الأرشيف' },
  { key: 'archive.admin', label: 'إدارة الأرشيف: الفهرسة والتخزين والإعدادات', group: 'الأرشيف' },
  { key: 'letters.design', label: 'مصمم الخطابات الرسمية', group: 'الخطابات والطباعة' },
  { key: 'letters.templates', label: 'إدارة قوالب الترويسة الرسمية', group: 'الخطابات والطباعة' },
  { key: 'printing.execute', label: 'طباعة المستندات المعتمدة', group: 'الخطابات والطباعة' },
  { key: 'employees.manage', label: 'إدارة حسابات الموظفين والأعضاء', group: 'الإدارة' },
  { key: 'secretariats.manage', label: 'إدارة الأمانات والأقسام', group: 'الإدارة' },
  { key: 'reports.view', label: 'عرض التقارير الإحصائية', group: 'التقارير' },
  { key: 'reports.export', label: 'تصدير التقارير الإحصائية', group: 'التقارير' },
  { key: 'trash.restore', label: 'استعادة السجلات من سلة المهملات', group: 'الإدارة' },
  { key: 'backups.manage', label: 'إدارة النسخ الاحتياطي المشفر والاستعادة', group: 'الإدارة' },
  { key: 'settings.manage', label: 'إعدادات المكتب وسجل التدقيق', group: 'الإدارة' },
  { key: 'whatsapp.view', label: 'مشاهدة مجموعات واتساب', group: 'واتساب' },
  { key: 'whatsapp.open', label: 'فتح مجموعات واتساب ونسخ المراسلات', group: 'واتساب' },
  { key: 'whatsapp.create', label: 'إضافة مجموعات واتساب', group: 'واتساب' },
  { key: 'whatsapp.edit', label: 'تعديل وتفعيل/تعطيل مجموعات واتساب', group: 'واتساب' },
  { key: 'whatsapp.delete', label: 'حذف مجموعات واتساب', group: 'واتساب' },
  { key: 'whatsapp.templates', label: 'إدارة قوالب رسائل واتساب', group: 'واتساب' },
  { key: 'chat.use', label: 'استخدام الدردشة الداخلية', group: 'الدردشة الداخلية' },
  { key: 'chat.groups', label: 'إنشاء وإدارة مجموعات الدردشة', group: 'الدردشة الداخلية' },
  { key: 'chat.announce', label: 'إرسال الإعلانات الإدارية', group: 'الدردشة الداخلية' },
  { key: 'chat.review', label: 'مراجعة سجل المراسلات (إداري)', group: 'الدردشة الداخلية' },
  { key: 'chat.export', label: 'تصدير سجل المراسلات', group: 'الدردشة الداخلية' },
  { key: 'chat.settings', label: 'إعدادات الدردشة الداخلية', group: 'الدردشة الداخلية' },
  { key: 'eforms.graduates.view', label: 'الاستمارات: عرض تسجيل الخريجين', group: 'الاستمارات الإلكترونية' },
  { key: 'eforms.graduates.review', label: 'الاستمارات: مراجعة الخريجين وتحديث حالة الطلب', group: 'الاستمارات الإلكترونية' },
  { key: 'eforms.graduates.export', label: 'الاستمارات: تصدير بيانات الخريجين', group: 'الاستمارات الإلكترونية' },
  { key: 'eforms.complaints.view', label: 'الاستمارات: عرض الشكاوى', group: 'الاستمارات الإلكترونية' },
  { key: 'eforms.complaints.review', label: 'الاستمارات: مراجعة الشكاوى واعتمادها', group: 'الاستمارات الإلكترونية' },
  { key: 'eforms.complaints.convert', label: 'الاستمارات: تحويل الشكوى المعتمدة إلى طلب رسمي', group: 'الاستمارات الإلكترونية' },
  { key: 'eforms.complaints.export', label: 'الاستمارات: تصدير الشكاوى', group: 'الاستمارات الإلكترونية' },
  { key: 'eforms.memberships.view', label: 'الاستمارات: عرض طلبات العضوية (بيانات مقيّدة)', group: 'الاستمارات الإلكترونية' },
  { key: 'eforms.memberships.review', label: 'الاستمارات: مراجعة طلبات العضوية', group: 'الاستمارات الإلكترونية' },
  { key: 'eforms.memberships.export', label: 'الاستمارات: تصدير طلبات العضوية', group: 'الاستمارات الإلكترونية' },
  { key: 'eforms.custom.view', label: 'الاستمارات: عرض الاستمارات المضافة (أنواع جديدة)', group: 'الاستمارات الإلكترونية' },
  { key: 'eforms.custom.review', label: 'الاستمارات: مراجعة الاستمارات المضافة', group: 'الاستمارات الإلكترونية' },
  { key: 'eforms.custom.export', label: 'الاستمارات: تصدير الاستمارات المضافة', group: 'الاستمارات الإلكترونية' },
  { key: 'eforms.manage', label: 'الاستمارات: إدارة الاتصال بـGoogle والحسابات والمزامنة والأنواع', group: 'الاستمارات الإلكترونية' },
];

export const ROLE_DEFAULT_PERMISSIONS: Record<EmployeeRole, string[]> = {
  super_admin: ALL_PERMISSIONS.map((p) => p.key),
  office_owner: ['dashboard.manager', 'presence.self', 'presence.all', 'presence.audit', 'missions.use', 'missions.manage', 'reports.view', 'requests.view', 'citizens.view', 'ministries.view', 'chat.use'],
  secretary_general: ['missions.use', 'missions.manage', 'presence.self', 'presence.all',
    'dashboard.manager',
    'citizens.view',
    'citizens.create',
    'citizens.edit',
    'citizens.review',
    'citizens.export',
    'citizens.view_id_cards',
    'requests.view',
    'requests.create',
    'requests.update',
    'requests.assign',
    'requests.approve',
    'ministries.view',
    'ministries.manage',
    'archive.view',
    'archive.upload',
    'archive.download',
    'archive.print',
    'archive.edit',
    'archive.move',
    'archive.folders',
    'archive.scan',
    'letters.design',
    'letters.templates',
    'printing.execute',
    'employees.manage',
    'secretariats.manage',
    'reports.view',
    'reports.export',
    'whatsapp.view',
    'whatsapp.open',
    'whatsapp.create',
    'whatsapp.edit',
    'whatsapp.templates',
    'chat.use',
    'chat.groups',
    'chat.announce',
  ],
  secretariat_leader: ['missions.use', 'presence.self', 'presence.team', 
    'citizens.view',
    'citizens.create',
    'citizens.edit',
    'citizens.review',
    'citizens.view_id_cards',
    'requests.view',
    'requests.create',
    'requests.update',
    'requests.assign',
    'ministries.view',
    'archive.view',
    'archive.upload',
    'archive.download',
    'archive.print',
    'archive.edit',
    'archive.move',
    'archive.folders',
    'archive.scan',
    'letters.design',
    'reports.view',
    'chat.use',
  ],
  employee: ['missions.use', 'presence.self', 
    'citizens.view',
    'citizens.create',
    'citizens.edit',
    'requests.view',
    'requests.create',
    'requests.update',
    'ministries.view',
    'archive.view',
    'archive.upload',
    'archive.download',
    'archive.print',
    'archive.edit',
    'archive.move',
    'archive.folders',
    'archive.scan',
    'whatsapp.view',
    'whatsapp.open',
    'chat.use',
  ],
  member: ['requests.view', 'ministries.view', 'chat.use'],
  reception: ['missions.use', 'presence.self', 
    'citizens.view',
    'citizens.create',
    'citizens.edit',
    'citizens.review',
    'citizens.view_id_cards',
    'requests.view',
    'requests.create',
    'ministries.view',
    'chat.use',
  ],
  followup: ['missions.use', 'presence.self', 
    'citizens.view',
    'citizens.review',
    'citizens.view_id_cards',
    'requests.view',
    'requests.create',
    'requests.update',
    'requests.assign',
    'ministries.view',
    'ministries.manage',
    'archive.view',
    'archive.upload',
    'archive.download',
    'archive.print',
    'archive.edit',
    'archive.move',
    'archive.folders',
    'archive.scan',
    'letters.design',
    'reports.view',
    'whatsapp.view',
    'whatsapp.open',
    'whatsapp.create',
    'whatsapp.edit',
    'chat.use',
  ],
  printing: ['missions.use', 'presence.self', 'requests.view', 'archive.view', 'archive.download', 'archive.print', 'printing.execute', 'chat.use'],
};

export const CITIZEN_REVIEW_STATUSES = [
  'بيانات كاملة',
  'ناقص مراته',
  'ناقص جوزها',
  'ناقص بياناته كلها',
  'ناقص أزواجهم',
  'بانتظار المراجعة',
  'مرفوض',
  'مطلوب استكمال بيانات',
] as const;

export type CitizenReviewStatus = (typeof CITIZEN_REVIEW_STATUSES)[number];

export const REQUEST_TYPES = [
  'شكوى',
  'طلب',
  'تزكية',
  'علاج',
  'وظيفة',
  'خدمة عامة',
] as const;

export type RequestType = (typeof REQUEST_TYPES)[number];

export const REQUEST_STATUSES = [
  'جديد',
  'قيد المراجعة',
  'قيد التنفيذ',
  'بانتظار رد الوزارة',
  'مكتمل',
  'مرفوض',
  'يحتاج استكمال بيانات',
  'مؤجل',
] as const;

export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const REQUEST_PRIORITIES = ['عادي', 'عاجل', 'طارئ'] as const;
export type RequestPriority = (typeof REQUEST_PRIORITIES)[number];

export const EGYPT_GOVERNORATES = [
  'القاهرة',
  'الجيزة',
  'الإسكندرية',
  'الدقهلية',
  'الشرقية',
  'القليوبية',
  'البحيرة',
  'الغربية',
  'المنوفية',
  'كفر الشيخ',
  'دمياط',
  'بورسعيد',
  'الإسماعيلية',
  'السويس',
  'الفيوم',
  'بني سويف',
  'المنيا',
  'أسيوط',
  'سوهاج',
  'قنا',
  'الأقصر',
  'أسوان',
  'البحر الأحمر',
  'الوادي الجديد',
  'مطروح',
  'شمال سيناء',
  'جنوب سيناء',
] as const;

export interface Secretariat {
  id: string;
  code: string;
  name: string;
  description?: string;
  leaderUid?: string;
  isActive: boolean;
  version?: number;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface UserSession {
  id: string;
  employeeUid: string;
  deviceName: string;
  ipAddress: string;
  userAgent: string;
  isRevoked: boolean;
  lastActiveAt: string;
  expiresAt: string;
  createdAt: string;
}

export interface BackupRecord {
  id: string;
  fileName: string;
  backupType: 'manual' | 'daily' | 'weekly';
  encryptedAlg: string;
  checksumSha256: string;
  sizeBytes: number;
  status: string;
  createdByUid: string;
  createdByName: string;
  notes?: string;
  verifiedAt?: string | null;
  createdAt: string;
}

export interface Employee {
  id: string;
  uid: string;
  username: string;
  fullName: string;
  phone?: string;
  nationalId?: string;
  email?: string;
  jobTitle: string;
  department: string;
  secretariatId?: string | null;
  role: EmployeeRole;
  permissions: string[];
  status: 'active' | 'inactive' | 'suspended';
  notes?: string;
  activeSeconds: number;
  citizensRegisteredCount: number;
  requestsCreatedCount: number;
  lettersCreatedCount: number;
  printsCount: number;
  completedRequestsCount: number;
  lastActivityLabel?: string;
  lastLoginAt?: string | null;
  lastActivityAt?: string | null;
  version?: number;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface Citizen {
  id: string;
  seqNumber: number;
  registrationNumber: string;
  fullName: string;
  age: number;
  nationalId: string;
  phone: string;
  whatsapp?: string;
  governorate: string;
  center: string;
  village?: string;
  detailedAddress: string;
  reviewStatus: CitizenReviewStatus;
  registrationSource: 'بوابة المواطن' | 'استقبال المكتب' | 'استيراد';
  registeredByUid: string;
  registeredByName: string;
  initialRequestType?: string;
  initialRequestDescription?: string;
  reviewNotes?: string;
  hasFrontId: boolean;
  hasBackId: boolean;
  version?: number;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface CitizenDocument {
  id: string;
  citizenId: string;
  docType: 'front_id' | 'back_id';
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  fileName: string;
  fileSize: number;
  dataUrl: string;
  uploadedByUid: string;
  createdAt?: string | null;
}

export interface Ministry {
  id: string;
  name: string;
  code: string;
  sector: string;
  contactPerson?: string;
  phone?: string;
  email?: string;
  address?: string;
  departments: string[];
  isActive: boolean;
  notes?: string;
  version?: number;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export type WhatsAppGroupType =
  | 'ministry'
  | 'authority'
  | 'governorate'
  | 'directorate'
  | 'deputies'
  | 'internal'
  | 'followup'
  | 'custom'
  | 'request_type'
  | 'default';

export const WHATSAPP_GROUP_TYPE_LABELS: Record<WhatsAppGroupType, string> = {
  ministry: 'مجموعة وزارة',
  authority: 'مجموعة هيئة حكومية',
  governorate: 'مجموعة محافظة',
  directorate: 'مجموعة مديرية',
  deputies: 'مجموعة نواب',
  internal: 'مجموعة المكتب الداخلية',
  followup: 'مجموعة متابعة',
  custom: 'مجموعة مخصصة',
  request_type: 'مجموعة نوع طلب (كل الوزارات)',
  default: 'المجموعة الافتراضية العامة',
};

export interface WhatsAppGroup {
  id: string;
  name: string;
  groupType: WhatsAppGroupType;
  ministryId?: string | null;
  entityName: string;
  purpose: string;
  /** Request type the group is limited to ('' = every type). */
  requestType: string;
  description: string;
  /** Empty when the viewer may see groups but not open them. */
  inviteUrl: string;
  isActive: boolean;
  isDefault: boolean;
  notes?: string;
  createdByUid?: string;
  createdByName?: string;
  updatedByName?: string;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export type WhatsAppTemplateType =
  | 'follow_up'
  | 'new_request'
  | 'urgent'
  | 'outgoing_letter'
  | 'status_inquiry'
  | 'citizen_reply'
  | 'missing_docs'
  | 'custom';

export const WHATSAPP_TEMPLATE_TYPE_LABELS: Record<WhatsAppTemplateType, string> = {
  follow_up: 'متابعة طلب',
  new_request: 'إرسال طلب جديد',
  urgent: 'استعجال الرد',
  outgoing_letter: 'متابعة خطاب صادر',
  status_inquiry: 'الاستفسار عن حالة الطلب',
  citizen_reply: 'إبلاغ المواطن بوصول الرد',
  missing_docs: 'طلب استكمال المستندات',
  custom: 'رسالة مخصصة',
};

export interface WhatsAppTemplate {
  id: string;
  name: string;
  templateType: WhatsAppTemplateType;
  body: string;
  isActive: boolean;
  isSystem: boolean;
  updatedByName?: string;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export type RequestAttachmentKind = 'handwritten_request' | 'ministry_reply';

export interface RequestAttachment {
  id: string;
  requestId: string;
  kind: RequestAttachmentKind;
  fileName: string;
  fileFormat: 'image' | 'pdf';
  mimeType: string;
  fileSize: number;
  archiveDocId?: string;
  archivePath?: string;
  historyId?: string;
  uploadedByUid: string;
  uploadedByName: string;
  createdAt: string;
}

export interface RequestRecord {
  id: string;
  requestNumber: string;
  direction: 'وارد' | 'صادر';
  saderNumber?: string;
  waredNumber?: string;
  requestType: RequestType;
  title: string;
  description: string;
  citizenId: string;
  citizenName: string;
  citizenNationalId?: string;
  citizenPhone?: string;
  ministryId?: string;
  ministryName?: string;
  secretariatId?: string;
  status: RequestStatus;
  priority: RequestPriority;
  assignedToUid?: string;
  assignedToName?: string;
  createdByUid: string;
  createdByName: string;
  submissionDate: string;
  deadlineDate?: string;
  completionDate?: string;
  officialResponse?: string;
  readyForPrint: boolean;
  handwrittenAttachments?: RequestAttachment[];
  ministryReplyAttachments?: RequestAttachment[];
  version?: number;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export type MinistryDispatchStatus =
  | 'not_sent'
  | 'waiting_reply'
  | 'in_progress'
  | 'completed'
  | 'rejected'
  | 'needs_info'
  | 'deferred'
  | 'needs_review';

export interface MinistryRequestLink {
  id: string;
  requestId: string;
  ministryId: string;
  ministryName: string;
  ministryRequestNumber: string;
  dispatchStatus: MinistryDispatchStatus;
  sentAt?: string | null;
  sentByUid?: string | null;
  sentByName?: string | null;
  officialResponse?: string | null;
  replyAttachments: NonNullable<RequestRecord['ministryReplyAttachments']>;
  actionNote?: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface RequestHistory {
  id: string;
  requestId: string;
  requestNumber: string;
  fromStatus: string;
  toStatus: string;
  actionNote: string;
  actorUid: string;
  actorName: string;
  createdAt?: string | null;
}

export type ArchiveSourceType =
  | 'manual'
  | 'handwritten_request'
  | 'ministry_reply'
  | 'legacy_import';

export interface ArchiveDocument {
  id: string;
  archivePath: string;
  monthFolder: string;
  requestType: string;
  ministryId?: string;
  ministryName: string;
  requestId?: string;
  requestNumber: string;
  citizenId?: string;
  citizenName?: string;
  fileName: string;
  fileFormat: 'pdf' | 'docx' | 'image' | 'video';
  mimeType: string;
  fileSize: number;
  dataUrl?: string;
  uploadedByUid: string;
  uploadedByName: string;
  notes?: string;
  sourceType?: ArchiveSourceType;
  legacyBatchName?: string;
  relativeSubPath?: string;
  createdAt?: string | null;
}

export interface LetterTemplate {
  id: string;
  name: string;
  category: string;
  officeTitle: string;
  deputyName: string;
  headerSubtitle?: string;
  bodyTemplate: string;
  signatureTitle: string;
  footerText: string;
  isDefault: boolean;
  updatedByUid: string;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface PrintedDocument {
  officialIssue?: boolean;
  id: string;
  referenceNumber: string;
  title: string;
  requestId?: string;
  requestNumber?: string;
  citizenName?: string;
  ministryName?: string;
  renderedContent: string;
  officeTitle?: string;
  deputyName?: string;
  signatureTitle?: string;
  footerText?: string;
  status: 'pending_print' | 'printed' | 'cancelled';
  createdByUid: string;
  createdByName: string;
  printedByUid?: string;
  printedByName?: string;
  printCount: number;
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface AuditLog {
  id: string;
  actorUid: string;
  actorUsername?: string;
  actorName: string;
  action: string;
  module?: string;
  targetType: string;
  targetId: string;
  details: string;
  ipAddress?: string;
  createdAt?: string | null;
}

export interface OfficeSettings {
  officeName: string;
  deputyName: string;
  governorate: string;
  address?: string;
  phone?: string;
  email?: string;
  defaultFooter?: string;
  backupSchedule?: 'daily' | 'weekly' | 'manual';
  backupRetentionDays?: number;
  updatedAt?: string | null;
}

export interface LocalFolderNode {
  name: string;
  relPath: string;
  type: 'dir' | 'file';
  size?: number;
  children?: LocalFolderNode[];
}

export interface StorageStats {
  totalFiles: number;
  totalFolders: number;
  totalSizeBytes: number;
  lastSyncedAt: string;
}

export type NotificationCategory =
  | 'request_assigned'
  | 'direct_task'
  | 'letter_print'
  | 'archive_shared'
  | 'admin_edit_alert'
  | 'admin_delete_alert'
  | 'system';

export interface EmployeeNotification {
  id: string;
  recipientUid: string;
  recipientName: string;
  senderUid: string;
  senderName: string;
  senderJobTitle?: string;
  category: NotificationCategory;
  priority: RequestPriority;
  title: string;
  message: string;
  targetSection: AppSection;
  targetRef?: string;
  isRead: boolean;
  readAt?: string | null;
  createdAt: string;
}

export type TrashEntityType =
  | 'citizen'
  | 'request'
  | 'ministry'
  | 'archive'
  | 'letter_template'
  | 'printed_document';

export interface TrashItem {
  id: string;
  entityType: TrashEntityType;
  entityId: string;
  title: string;
  subtitle: string;
  payload: Record<string, unknown>;
  deletedByUid: string;
  deletedByName: string;
  deletedByJobTitle?: string;
  deletedByRole: string;
  deletedAt: string;
}

export type AppSection =
  | 'dashboard'
  | 'system'
  | 'citizens'
  | 'requests'
  | 'ministries'
  | 'citizens360'
  | 'directory'
  | 'health'
  | 'outgoing'
  | 'incoming'
  | 'archive'
  | 'letters'
  | 'employees'
  | 'missions'
  | 'monitor'
  | 'presence'
  | 'activityReport'
  | 'reports'
  | 'trash'
  | 'whatsapp'
  | 'messenger'
  | 'chat_review'
  | 'eforms'
  | 'settings'
  | 'more';
