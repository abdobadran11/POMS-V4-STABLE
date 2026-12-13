
export type EnterpriseRole =
  | 'super_admin'
  | 'office_owner'
  | 'secretary_general'
  | 'secretariat_leader'
  | 'employee'
  | 'member';

// Backward-compatible legacy V3 roles preserved as employee-tier aliases
export type LegacyEmployeeRole = 'reception' | 'followup' | 'printing';
export type EmployeeRole = EnterpriseRole | LegacyEmployeeRole;

export const ROLE_HIERARCHY_LEVEL: Record<EmployeeRole, number> = {
  super_admin: 100,
  office_owner: 90,
  secretary_general: 80,
  secretariat_leader: 60,
  employee: 40,
  reception: 40,
  followup: 40,
  printing: 40,
  member: 20,
};

export const ROLE_LABELS_AR: Record<EmployeeRole, string> = {
  super_admin: 'مدير النظام (Super Admin)',
  office_owner: 'مالك المكتب',
  secretary_general: 'الأمين العام',
  secretariat_leader: 'أمين أمانة',
  employee: 'موظف',
  reception: 'موظف استقبال',
  followup: 'موظف متابعة',
  printing: 'موظف طباعة',
  member: 'عضو',
};

export const PERMISSION_VERBS = [
  'view',
  'create',
  'edit',
  'delete',
  'print',
  'export',
  'approve',
  'assign',
  'archive',
  'restore',
  'manage',
] as const;

export type PermissionVerb = (typeof PERMISSION_VERBS)[number];

export interface PermissionDef {
  key: string;
  label: string;
  group: string;
  verb: PermissionVerb;
}

export const ALL_ENTERPRISE_PERMISSIONS: PermissionDef[] = [
  { key: 'dashboard.manager', label: 'لوحة تحكم مدير النظام', group: 'لوحة التحكم', verb: 'view' },
  { key: 'missions.use', label: 'المأموريات الشخصية', group: 'المأموريات', verb: 'view' },
  { key: 'missions.manage', label: 'إدارة واعتماد المأموريات', group: 'المأموريات', verb: 'manage' },
  { key: 'presence.self', label: 'عرض حضوري في التطبيق (المتابعة الحية)', group: 'المتابعة الحية', verb: 'view' },
  { key: 'presence.team', label: 'متابعة حضور موظفي أمانتي', group: 'المتابعة الحية', verb: 'view' },
  { key: 'presence.all', label: 'متابعة حضور جميع الموظفين', group: 'المتابعة الحية', verb: 'view' },
  { key: 'presence.audit', label: 'سجل من اطّلع على المتابعة الحية', group: 'المتابعة الحية', verb: 'view' },
  { key: 'citizens.view', label: 'عرض سجل المواطنين', group: 'المواطنون', verb: 'view' },
  { key: 'citizens.create', label: 'تسجيل واستيراد مواطن جديد', group: 'المواطنون', verb: 'create' },
  { key: 'citizens.edit', label: 'تعديل بيانات المواطنين', group: 'المواطنون', verb: 'edit' },
  { key: 'citizens.review', label: 'اعتماد ورفض تسجيلات المواطنين', group: 'المواطنون', verb: 'approve' },
  { key: 'citizens.delete', label: 'نقل سجل مواطن لسلة المهملات', group: 'المواطنون', verb: 'delete' },
  { key: 'citizens.export', label: 'تصدير بيانات المواطنين Excel', group: 'المواطنون', verb: 'export' },
  { key: 'citizens.view_id_cards', label: 'عرض صور البطاقة القومية', group: 'المواطنون', verb: 'view' },
  { key: 'requests.view', label: 'عرض الطلبات والصادر والوارد', group: 'الطلبات', verb: 'view' },
  { key: 'requests.create', label: 'تسجيل طلب / شكوى جديدة', group: 'الطلبات', verb: 'create' },
  { key: 'requests.update', label: 'تحديث حالة الطلبات والردود', group: 'الطلبات', verb: 'edit' },
  { key: 'requests.assign', label: 'توجيه وإحالة الطلبات للموظفين', group: 'الطلبات', verb: 'assign' },
  { key: 'requests.approve', label: 'اعتماد الردود النهائية للطلبات', group: 'الطلبات', verb: 'approve' },
  { key: 'requests.delete', label: 'نقل الطلبات لسلة المهملات', group: 'الطلبات', verb: 'delete' },
  { key: 'ministries.view', label: 'عرض قاعدة الوزارات والجهات', group: 'الوزارات', verb: 'view' },
  { key: 'ministries.manage', label: 'إضافة وتعديل وحذف الوزارات', group: 'الوزارات', verb: 'manage' },
  { key: 'archive.view', label: 'الاطلاع على الأرشيف الإلكتروني', group: 'الأرشيف', verb: 'view' },
  { key: 'archive.upload', label: 'رفع وأرشفة المستندات', group: 'الأرشيف', verb: 'archive' },
  { key: 'archive.delete', label: 'نقل ملفات الأرشيف لسلة المهملات', group: 'الأرشيف', verb: 'delete' },
  { key: 'archive.download', label: 'تنزيل ملفات الأرشيف', group: 'الأرشيف', verb: 'view' },
  { key: 'archive.download_original', label: 'تنزيل أصول الخطابات الرسمية', group: 'الأرشيف', verb: 'view' },
  { key: 'archive.print', label: 'طباعة مستندات الأرشيف', group: 'الأرشيف', verb: 'print' },
  { key: 'archive.edit', label: 'تعديل بيانات وإصدارات المستندات', group: 'الأرشيف', verb: 'edit' },
  { key: 'archive.move', label: 'نقل ونسخ ملفات ومجلدات الأرشيف', group: 'الأرشيف', verb: 'edit' },
  { key: 'archive.restore', label: 'استعادة من سلة محذوفات الأرشيف', group: 'الأرشيف', verb: 'restore' },
  { key: 'archive.export', label: 'تصدير مجلدات الأرشيف', group: 'الأرشيف', verb: 'export' },
  { key: 'archive.scan', label: 'استخدام مركز الاسكنر', group: 'الأرشيف', verb: 'create' },
  { key: 'archive.folders', label: 'إدارة مجلدات الأرشيف وصلاحياتها', group: 'الأرشيف', verb: 'manage' },
  { key: 'archive.confidential', label: 'الاطلاع على المستندات السرية', group: 'الأرشيف', verb: 'view' },
  { key: 'archive.admin', label: 'إدارة الأرشيف: الفهرسة والتخزين والإعدادات', group: 'الأرشيف', verb: 'manage' },
  { key: 'letters.design', label: 'مصمم الخطابات الرسمية', group: 'الخطابات والطباعة', verb: 'create' },
  { key: 'letters.templates', label: 'إدارة قوالب الترويسة الرسمية', group: 'الخطابات والطباعة', verb: 'manage' },
  { key: 'printing.execute', label: 'طباعة المستندات المعتمدة', group: 'الخطابات والطباعة', verb: 'print' },
  { key: 'employees.manage', label: 'إدارة حسابات الموظفين والأعضاء', group: 'الإدارة', verb: 'manage' },
  { key: 'secretariats.manage', label: 'إدارة الأمانات والأقسام', group: 'الإدارة', verb: 'manage' },
  { key: 'reports.view', label: 'عرض التقارير الإحصائية', group: 'التقارير', verb: 'view' },
  { key: 'reports.export', label: 'تصدير التقارير والنسخ الاحتياطي', group: 'التقارير', verb: 'export' },
  { key: 'trash.restore', label: 'استعادة السجلات من سلة المهملات', group: 'الإدارة', verb: 'restore' },
  { key: 'backups.manage', label: 'إدارة النسخ الاحتياطي المشفر والاستعادة', group: 'الإدارة', verb: 'manage' },
  { key: 'settings.manage', label: 'إعدادات النظام وسجل التدقيق', group: 'الإدارة', verb: 'manage' },
  { key: 'whatsapp.view', label: 'مشاهدة مجموعات واتساب', group: 'واتساب', verb: 'view' },
  { key: 'whatsapp.open', label: 'فتح مجموعات واتساب ونسخ المراسلات', group: 'واتساب', verb: 'view' },
  { key: 'whatsapp.create', label: 'إضافة مجموعات واتساب', group: 'واتساب', verb: 'create' },
  { key: 'whatsapp.edit', label: 'تعديل وتفعيل/تعطيل مجموعات واتساب', group: 'واتساب', verb: 'edit' },
  { key: 'whatsapp.delete', label: 'حذف مجموعات واتساب', group: 'واتساب', verb: 'delete' },
  { key: 'whatsapp.templates', label: 'إدارة قوالب رسائل واتساب', group: 'واتساب', verb: 'manage' },
  { key: 'chat.use', label: 'استخدام الدردشة الداخلية', group: 'الدردشة الداخلية', verb: 'view' },
  { key: 'chat.groups', label: 'إنشاء وإدارة مجموعات الدردشة', group: 'الدردشة الداخلية', verb: 'manage' },
  { key: 'chat.announce', label: 'إرسال الإعلانات الإدارية', group: 'الدردشة الداخلية', verb: 'create' },
  { key: 'chat.review', label: 'مراجعة سجل المراسلات (إداري)', group: 'الدردشة الداخلية', verb: 'view' },
  { key: 'chat.export', label: 'تصدير سجل المراسلات', group: 'الدردشة الداخلية', verb: 'export' },
  { key: 'c360.view', label: 'Citizen 360: عرض الملف الموحد والتصنيفات', group: 'Citizen 360', verb: 'view' },
  { key: 'c360.edit', label: 'Citizen 360: تعديل التصنيفات والأحداث', group: 'Citizen 360', verb: 'edit' },
  { key: 'c360.sensitive', label: 'Citizen 360: البيانات الحساسة (اجتماعية/أسرية/طبية)', group: 'Citizen 360', verb: 'view' },
  { key: 'c360.stats', label: 'Citizen 360: الإحصائيات', group: 'Citizen 360', verb: 'view' },
  { key: 'c360.export', label: 'Citizen 360: تصدير البيانات', group: 'Citizen 360', verb: 'export' },
  { key: 'c360.settings', label: 'Citizen 360: إدارة التصنيفات والحقول', group: 'Citizen 360', verb: 'manage' },
  { key: 'directory.view', label: 'دليل المؤسسات: عرض', group: 'دليل المؤسسات', verb: 'view' },
  { key: 'directory.manage', label: 'دليل المؤسسات: إضافة وتعديل وإدارة القوائم', group: 'دليل المؤسسات', verb: 'manage' },
  { key: 'directory.import', label: 'دليل المؤسسات: استيراد والتراجع', group: 'دليل المؤسسات', verb: 'manage' },
  { key: 'directory.export', label: 'دليل المؤسسات: تصدير', group: 'دليل المؤسسات', verb: 'export' },
  { key: 'health.view', label: 'الخدمات الصحية: عرض', group: 'الخدمات الصحية', verb: 'view' },
  { key: 'health.manage', label: 'الخدمات الصحية: إدارة الطلبات', group: 'الخدمات الصحية', verb: 'manage' },
  { key: 'health.availability', label: 'الخدمات الصحية: تسجيل التوافر المؤكد', group: 'الخدمات الصحية', verb: 'edit' },
  { key: 'system.view', label: 'مركز النظام: عرض الحالة والتشخيص والدعم الفني', group: 'مركز النظام', verb: 'view' },
  { key: 'system.manage', label: 'مركز النظام: الأجهزة والجلسات والتحديثات والوصول عن بُعد', group: 'مركز النظام', verb: 'manage' },
  { key: 'remote.access', label: 'السماح بالدخول إلى النظام من خارج المكتب (يتطلب مصادقة ثنائية وجهازاً معتمداً)', group: 'مركز النظام', verb: 'view' },
  { key: 'chat.settings', label: 'إعدادات الدردشة الداخلية', group: 'الدردشة الداخلية', verb: 'manage' },
  { key: 'eforms.graduates.view', label: 'الاستمارات: عرض تسجيل الخريجين', group: 'الاستمارات الإلكترونية', verb: 'view' },
  { key: 'eforms.graduates.review', label: 'الاستمارات: مراجعة الخريجين وتحديث حالة الطلب', group: 'الاستمارات الإلكترونية', verb: 'approve' },
  { key: 'eforms.graduates.export', label: 'الاستمارات: تصدير بيانات الخريجين', group: 'الاستمارات الإلكترونية', verb: 'export' },
  { key: 'eforms.complaints.view', label: 'الاستمارات: عرض الشكاوى', group: 'الاستمارات الإلكترونية', verb: 'view' },
  { key: 'eforms.complaints.review', label: 'الاستمارات: مراجعة الشكاوى واعتمادها', group: 'الاستمارات الإلكترونية', verb: 'approve' },
  { key: 'eforms.complaints.convert', label: 'الاستمارات: تحويل الشكوى المعتمدة إلى طلب رسمي', group: 'الاستمارات الإلكترونية', verb: 'create' },
  { key: 'eforms.complaints.export', label: 'الاستمارات: تصدير الشكاوى', group: 'الاستمارات الإلكترونية', verb: 'export' },
  { key: 'eforms.memberships.view', label: 'الاستمارات: عرض طلبات العضوية (بيانات مقيّدة)', group: 'الاستمارات الإلكترونية', verb: 'view' },
  { key: 'eforms.memberships.review', label: 'الاستمارات: مراجعة طلبات العضوية', group: 'الاستمارات الإلكترونية', verb: 'approve' },
  { key: 'eforms.memberships.export', label: 'الاستمارات: تصدير طلبات العضوية', group: 'الاستمارات الإلكترونية', verb: 'export' },
  { key: 'eforms.custom.view', label: 'الاستمارات: عرض الاستمارات المضافة (أنواع جديدة)', group: 'الاستمارات الإلكترونية', verb: 'view' },
  { key: 'eforms.custom.review', label: 'الاستمارات: مراجعة الاستمارات المضافة', group: 'الاستمارات الإلكترونية', verb: 'approve' },
  { key: 'eforms.custom.export', label: 'الاستمارات: تصدير الاستمارات المضافة', group: 'الاستمارات الإلكترونية', verb: 'export' },
  { key: 'eforms.manage', label: 'الاستمارات: إدارة الاتصال بـGoogle والحسابات والمزامنة والأنواع', group: 'الاستمارات الإلكترونية', verb: 'manage' },
];

export const ALL_PERMISSION_KEYS = ALL_ENTERPRISE_PERMISSIONS.map((p) => p.key);

export const ROLE_DEFAULT_PERMS: Record<EmployeeRole, string[]> = {
  super_admin: [...ALL_PERMISSION_KEYS],
  // T04: an independent owner account: sees the executive dashboard, the live presence of everyone and who looked at it; it cannot manage accounts or settings.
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
  printing: ['missions.use', 'presence.self', 'requests.view', 'archive.view', 'printing.execute', 'chat.use'],
  member: ['requests.view', 'ministries.view', 'chat.use'],
};

export function isValidRole(role: string): role is EmployeeRole {
  return Object.prototype.hasOwnProperty.call(ROLE_HIERARCHY_LEVEL, role);
}

export function getRoleLevel(role: string): number {
  return ROLE_HIERARCHY_LEVEL[role as EmployeeRole] ?? 0;
}

export function normalizePermissionsList(perms: unknown): string[] {
  if (!Array.isArray(perms)) return [];

  const valid = new Set(ALL_PERMISSION_KEYS);

  return Array.from(
    new Set(
      perms
        .map((p) => String(p || '').trim())
        .filter((p) => valid.has(p))
    )
  );
}

export function hasPermission(
  actor: { role: string; permissions: string[]; status?: string },
  perm: string
): boolean {
  if (actor.status && actor.status !== 'active') return false;

  if (actor.role === 'super_admin') return true;

  if (Array.isArray(actor.permissions) && actor.permissions.includes(perm)) {
    return true;
  }

  // Backward compatibility: requests.update implies requests.assign
  if (perm === 'requests.assign' && actor.permissions?.includes('requests.update')) {
    return true;
  }
  // Citizen 360 is the unified citizens screen: whoever could view / register citizens keeps doing so there
  // (sensitive data, statistics, export and settings stay separate permissions).
  if (perm === 'c360.view' && actor.permissions?.includes('citizens.view')) return true;
  if (perm === 'c360.edit' && actor.permissions?.includes('citizens.create')) return true;

  return false;
}

export interface ActorIdentity {
  uid: string;
  role: string;
  permissions: string[];
  secretariatId?: string | null;
}

export interface TargetEmployeeContext {
  uid: string;
  role: string;
  secretariatId?: string | null;
}

export function assertCanManageTargetUser(params: {
  actor: ActorIdentity;
  existingTarget?: TargetEmployeeContext;
  requestedRole: string;
  requestedPermissions?: string[];
  requestedStatus?: string;
  requestedSecretariatId?: string | null;
}): { ok: true } | { ok: false; status: number; error: string } {
  const {
    actor,
    existingTarget,
    requestedRole,
    requestedPermissions,
    requestedStatus,
    requestedSecretariatId,
  } = params;

  if (!isValidRole(requestedRole)) {
    return {
      ok: false,
      status: 400,
      error: 'الدور الوظيفي المحدد غير صالح.',
    };
  }

  // Super admin checks
  if (actor.role === 'super_admin') {
    if (existingTarget && existingTarget.uid === actor.uid) {
      if (requestedStatus === 'inactive' || requestedStatus === 'suspended') {
        return {
          ok: false,
          status: 400,
          error: 'لا يمكنك تعطيل أو إيقاف حسابك النشط.',
        };
      }

      if (requestedRole !== 'super_admin') {
        return {
          ok: false,
          status: 400,
          error: 'لا يمكنك سحب صلاحية مدير النظام من حسابك مباشرة.',
        };
      }
    }

    return { ok: true };
  }

  // Non-super-admin actor checks
  if (!hasPermission(
    {
      role: actor.role,
      permissions: actor.permissions,
    },
    'employees.manage'
  )) {
    return {
      ok: false,
      status: 403,
      error: 'لا تملك صلاحية إدارة حسابات المستخدمين.',
    };
  }

  const actorLevel = getRoleLevel(actor.role);
  const requestedRoleLevel = getRoleLevel(requestedRole);

  if (requestedRole === 'super_admin' || requestedRoleLevel >= actorLevel) {
    return {
      ok: false,
      status: 403,
      error: 'غير مصرح لك بمنح هذا الدور الوظيفي أو الترقية لمستوى إداري مساوٍ أو أعلى من صلاحياتك.',
    };
  }

  // Strict secretariat scope enforcement
  if (actor.role === 'secretariat_leader') {
    const actorSecretariatId = actor.secretariatId?.trim();

    if (!actorSecretariatId) {
      return {
        ok: false,
        status: 403,
        error: 'لا يمكن إدارة الموظفين قبل تحديد الأمانة التابعة لحسابك.',
      };
    }

    const targetSecretariatId = existingTarget
      ? (
          requestedSecretariatId !== undefined
            ? requestedSecretariatId?.trim() || null
            : existingTarget.secretariatId?.trim() || null
        )
      : requestedSecretariatId?.trim() || actorSecretariatId;

    if (targetSecretariatId !== actorSecretariatId) {
      return {
        ok: false,
        status: 403,
        error: 'أمين الأمانة يملك صلاحية إدارة موظفي أمانته فقط، ولا يمكنه نقل الموظفين إلى أمانة أخرى.',
      };
    }
  }

  if (existingTarget) {
    if (existingTarget.uid === actor.uid) {
      return {
        ok: false,
        status: 403,
        error: 'لا يمكنك تعديل دورك أو صلاحياتك الخاصة.',
      };
    }

    const existingLevel = getRoleLevel(existingTarget.role);

    if (existingTarget.role === 'super_admin' || existingLevel >= actorLevel) {
      return {
        ok: false,
        status: 403,
        error: 'غير مصرح لك بتعديل حساب مدير النظام أو مسؤول أعلى منك في الصلاحيات.',
      };
    }
  }

  if (Array.isArray(requestedPermissions)) {
    const actorPermSet = new Set(actor.permissions);

    const forbidden = requestedPermissions.filter(
      (p) =>
        !actorPermSet.has(p) ||
        p === 'settings.manage' ||
        p === 'backups.manage' ||
        p === 'trash.restore'
    );

    if (forbidden.length > 0) {
      return {
        ok: false,
        status: 403,
        error: 'غير مصرح لك بمنح صلاحيات إدارية لا تمتلكها.',
      };
    }
  }

  return { ok: true };
}
