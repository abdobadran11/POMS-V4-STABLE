import { SearchSettings } from '../search/SearchSettings';
import { NetworkSettings } from '../network/NetworkSettings';
import { UpdateSettings } from './UpdateSettings';
import React, { useEffect, useState } from 'react';
import {
  Settings,
  ShieldCheck,
  Download,
  Save,
  FolderSync,
  HardDrive,
  RefreshCw,
  FolderArchive,
  Building,
  Plus,
  Lock,
  CheckCircle2,
  RotateCcw,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { apiRequest, downloadAuthorizedFile } from '../../lib/api';
import { fetchAllRows, useServerList } from '../../lib/serverList';
import { AuditLogCard } from './AuditLogCard';
import { Button, Field, Input, Modal, Select } from '../../ui';
import {
  BackupRecord,
  Citizen,
  Employee,
  Ministry,
  OfficeSettings,
  RequestRecord,
  Secretariat,
  StorageStats,
} from '../../types/poms';
import { formatBytesLabel, formatDateTimeDMY, toIsoDate } from '../../utils/formatters';
import {
  getLinkedFolderName,
  isFileSystemSyncSupported,
  pickLocalOfficeDirectory,
  syncLocalPCFolder,
} from '../../utils/localFolderSync';
import { MultiDevicePanel } from '../common/MultiDevicePanel';
import { RecoveryKeyPanel } from '../auth/RecoveryKeyPanel';
import { AboutButton, AppearanceCard, LegacySwitchCard } from './InterfaceCards';

interface SettingsViewProps {
  officeSettings: OfficeSettings | null;
  officeBaseDir: string;
  storageStats?: StorageStats | null;
  /** bumped by the app after every change: the audit list refetches */
  dataVersion: number;
  ministries: Ministry[];
  employees: Employee[];
  secretariats: Secretariat[];
  backups: BackupRecord[];
  onRefresh: () => Promise<void>;
}

export function SettingsView({
  officeSettings,
  officeBaseDir,
  storageStats,
  dataVersion,
  ministries,
  employees,
  secretariats,
  backups,
  onRefresh,
}: SettingsViewProps) {
  const { employee: currentEmp, hasPermission } = useAuth();
  const { showToast } = useToast();

  const canManage = hasPermission('settings.manage');
  const canManageBackups = currentEmp?.role === 'super_admin' || hasPermission('backups.manage') || canManage;
  const isSuperAdmin = currentEmp?.role === 'super_admin';

  const [officeName, setOfficeName] = useState(officeSettings?.officeName || 'مكتب النائب محمد كليب');
  const [deputyName, setDeputyName] = useState(officeSettings?.deputyName || 'السيد النائب محمد كليب');
  const [governorate, setGovernorate] = useState(officeSettings?.governorate || 'القاهرة');
  const [address, setAddress] = useState(officeSettings?.address || '');
  const [phone, setPhone] = useState(officeSettings?.phone || '');
  const [email, setEmail] = useState(officeSettings?.email || '');
  const [defaultFooter, setDefaultFooter] = useState(
    officeSettings?.defaultFooter || 'مكتب النائب محمد كليب لخدمة المواطنين – المراسلات الرسمية'
  );
  const [backupSchedule, setBackupSchedule] = useState<'daily' | 'weekly' | 'manual'>(
    officeSettings?.backupSchedule || 'daily'
  );
  const [backupRetentionDays, setBackupRetentionDays] = useState<number>(
    officeSettings?.backupRetentionDays || 30
  );

  const [saving, setSaving] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);
  const [linkedName, setLinkedName] = useState<string | null>(() => getLinkedFolderName());

  // Secretariats management state
  const [secName, setSecName] = useState('');
  const [secCode, setSecCode] = useState('');
  const [secDesc, setSecDesc] = useState('');
  const [secLeaderUid, setSecLeaderUid] = useState('');
  const [creatingSec, setCreatingSec] = useState(false);

  // Encrypted backup state
  const [backupNotes, setBackupNotes] = useState('');
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [restoreConfirmBackup, setRestoreConfirmBackup] = useState<BackupRecord | null>(null);
  const [restoring, setRestoring] = useState(false);
  // what the restore would do, asked from the server BEFORE the administrator confirms (nothing is changed by this request)
  interface RestorePlanView { planToken: string; replace: { table: string }[]; collateral: { table: string; rows: number; effect: 'delete' | 'nullify' }[]; exposure: { table: string; kind: 'replace' | 'merge' | 'insertMissing'; willLose: number | null; willOverwrite?: number; keepExisting?: number }[]; files?: { inBackup: number; willOverwrite: number; missingFromMirror: number; notRecoverable: number } }
  const [restorePlan, setRestorePlan] = useState<RestorePlanView | null>(null);
  const [restorePlanError, setRestorePlanError] = useState('');
  const [acceptLoss, setAcceptLoss] = useState(false);
  useEffect(() => {
    setRestorePlan(null); setRestorePlanError(''); setAcceptLoss(false);
    if (!restoreConfirmBackup) return;
    let live = true;
    apiRequest<{ plan: RestorePlanView }>(`/api/backups/${restoreConfirmBackup.id}/restore`, { method: 'POST', body: JSON.stringify({ dryRun: true }) })
      .then((r) => { if (live) setRestorePlan(r.plan); })
      .catch((e) => { if (live) setRestorePlanError(e instanceof Error ? e.message : 'تعذر فحص النسخة.'); });
    return () => { live = false; };
  }, [restoreConfirmBackup]);

  useEffect(() => {
    if (!officeSettings) return;
    setOfficeName(officeSettings.officeName || 'مكتب النائب محمد كليب');
    setDeputyName(officeSettings.deputyName || 'السيد النائب محمد كليب');
    setGovernorate(officeSettings.governorate || 'القاهرة');
    setAddress(officeSettings.address || '');
    setPhone(officeSettings.phone || '');
    setEmail(officeSettings.email || '');
    setDefaultFooter(officeSettings.defaultFooter || 'مكتب النائب محمد كليب لخدمة المواطنين – المراسلات الرسمية');
    setBackupSchedule(officeSettings.backupSchedule || 'daily');
    setBackupRetentionDays(officeSettings.backupRetentionDays || 30);
  }, [officeSettings]);

  if (!canManage && !isSuperAdmin) {
    return (
      <div className="bg-ui-surface border border-ui-border rounded-ui-md p-12 text-center">
        <p className="text-sm font-bold text-ui-text">صلاحية مقصورة على مدير النظام</p>
      </div>
    );
  }

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          officeName: officeName.trim(),
          deputyName: deputyName.trim(),
          governorate: governorate.trim(),
          address: address.trim(),
          phone: phone.trim(),
          email: email.trim(),
          defaultFooter: defaultFooter.trim(),
          backupSchedule,
          backupRetentionDays: Number(backupRetentionDays) || 30,
        }),
      });
      await onRefresh();
      showToast('تم حفظ إعدادات المكتب وجدولة النسخ الاحتياطي بنجاح.', 'success');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'تعذر حفظ الإعدادات.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateSecretariat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!secName.trim() || creatingSec) return;
    setCreatingSec(true);
    try {
      await apiRequest('/api/secretariats', {
        method: 'POST',
        body: JSON.stringify({
          name: secName.trim(),
          code: secCode.trim() || undefined,
          description: secDesc.trim(),
          leaderUid: secLeaderUid,
        }),
      });
      setSecName('');
      setSecCode('');
      setSecDesc('');
      setSecLeaderUid('');
      await onRefresh();
      showToast('تم إنشاء الأمانة / القسم الجديد بنجاح.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر إنشاء الأمانة.', 'error');
    } finally {
      setCreatingSec(false);
    }
  };

  const handleToggleSecretariat = async (sec: Secretariat) => {
    try {
      await apiRequest(`/api/secretariats/${sec.id}`, {
        method: 'PUT',
        body: JSON.stringify({ isActive: !sec.isActive }),
      });
      await onRefresh();
      showToast(sec.isActive ? 'تم تعطيل الأمانة مؤقتاً.' : 'تم تفعيل الأمانة.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر تحديث الأمانة.', 'error');
    }
  };

  const handleCreateEncryptedBackup = async () => {
    if (creatingBackup) return;
    setCreatingBackup(true);
    try {
      await apiRequest('/api/backups', {
        method: 'POST',
        body: JSON.stringify({
          backupType: 'manual',
          notes: backupNotes.trim() || 'نسخة احتياطية مشفرة يدوية',
        }),
      });
      setBackupNotes('');
      await onRefresh();
      showToast('تم إنشاء نسخة احتياطية مشفرة (AES-256-GCM + SHA-256) لقاعدة البيانات والملفات.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر إنشاء النسخة الاحتياطية.', 'error');
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleVerifyBackup = async (b: BackupRecord) => {
    setVerifyingId(b.id);
    try {
      const res = await apiRequest<{ verified: boolean; message?: string; checksumSha256?: string; counts?: Record<string, number> }>(
        `/api/backups/${b.id}/verify`,
        { method: 'POST' }
      );
      if (res.verified) {
        showToast('التحقق سليم: البصمة الرقمية SHA-256 وفك التشفير متطابقان 100%.', 'success');
      } else {
        showToast(res.message || 'فشل التحقق من سلامة النسخة الاحتياطية!', 'error');
      }
      await onRefresh();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر فحص سلامة النسخة.', 'error');
    } finally {
      setVerifyingId(null);
    }
  };

  const handleRestoreConfirmed = async () => {
    if (!restoreConfirmBackup || restoring) return;
    setRestoring(true);
    try {
      const res = await apiRequest<{ complete?: boolean; problems?: { missingFiles: string[]; failedFiles: string[]; dmsUnrecoverable: number; stageErrors: string[]; skippedRows?: Record<string, number> } }>(`/api/backups/${restoreConfirmBackup.id}/restore`, { method: 'POST', body: JSON.stringify({ acceptPlan: acceptLoss ? restorePlan?.planToken : undefined }) });
      setRestoreConfirmBackup(null);
      await onRefresh();
      if (res.complete === false) {
        // the database part IS restored, but something did not come back clean: never shown as a success
        const p = res.problems;
        showToast(`استُعيدت قاعدة البيانات لكن الاستعادة غير مكتملة: ${p?.missingFiles.length ?? 0} ملف مفقود، ${p?.failedFiles.length ?? 0} ملف تالف أو فشل، ${p?.dmsUnrecoverable ?? 0} ملف أرشيف غير قابل للاسترجاع${Object.keys(p?.skippedRows ?? {}).length ? `، ${Object.values(p?.skippedRows ?? {}).reduce((a, b) => a + b, 0)} سجلًا لم يُستعد` : ''}${p?.stageErrors.length ? `، تعذّرت مرحلة: ${p.stageErrors.join(' + ')}` : ''}. القاعدة استُعيدت؛ لإكمالها أعد الاستعادة نفسها أو ارجع بنسخة الأمان «أمان قبل الاستعادة». راجع سجل التدقيق.`, 'warning');
      } else {
        showToast('تمت استعادة البيانات والملفات من النسخة الاحتياطية المشفرة بنجاح.', 'success');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر استعادة النسخة الاحتياطية.', 'error');
    } finally {
      setRestoring(false);
    }
  };

  const handleLinkPCDir = async () => {
    try {
      const name = await pickLocalOfficeDirectory();
      if (name) {
        setLinkedName(name);
        const [citizens, requests] = await Promise.all([
          fetchAllRows<Citizen>('/api/lists/citizens', {}).catch(() => [] as Citizen[]),
          fetchAllRows<RequestRecord>('/api/lists/requests', {}).catch(() => [] as RequestRecord[]),
        ]);
        await syncLocalPCFolder({ citizens, employees, requests, ministries });
        showToast(`تم ربط المجلد "${name}" ومزامنة كافة ملفات Excel والمجلدات فيه بنجاح.`, 'success');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر ربط المجلد المحلي.', 'warning');
    }
  };

  const handleExportBackup = async () => {
    // the backup file carries every record: they are fetched now, not held in the page all the time
    const [citizens, requests] = await Promise.all([
      fetchAllRows<Citizen>('/api/lists/citizens', {}).catch(() => [] as Citizen[]),
      fetchAllRows<RequestRecord>('/api/lists/requests', {}).catch(() => [] as RequestRecord[]),
    ]);
    const backup = {
      exportedAt: new Date().toISOString(),
      officeSettings,
      counts: {
        citizens: citizens.length,
        requests: requests.length,
        ministries: ministries.length,
        employees: employees.length,
      },
      citizens,
      requests,
      ministries,
      employees,
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `poms_v4_backup_${toIsoDate()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('تم تنزيل النسخة الاحتياطية الكاملة بنجاح.', 'success');
  };

  const handleForceSync = async () => {
    setSyncingNow(true);
    try {
      await apiRequest('/api/local-storage/sync', { method: 'POST' });
      await onRefresh();
      showToast('تم تحديث ومزامنة جميع ملفات Excel والمجلدات المحلية بنجاح.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر مزامنة التخزين المحلي.', 'error');
    } finally {
      setSyncingNow(false);
    }
  };

  const handleDownloadZip = async () => {
    try {
      await downloadAuthorizedFile('/api/local-storage/export-zip', `مجلد_المكتب_${toIsoDate()}.zip`);
      showToast('تم تنزيل نسخة كاملة من مجلد المكتب (ZIP).', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'تعذر تنزيل المجلد المضغوط.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      {/* Local Storage & PC Folder Sync Banner */}
      <div className="bg-ui-surface border border-ui-border rounded-ui-md p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-ui-sm bg-[#0F2C59]/10 text-ui-link flex items-center justify-center shrink-0">
            <HardDrive className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-ui-link">الحفظ المحلي التلقائي للمكتب</h3>
            <p className="text-xs text-ui-muted mt-0.5">
              يتم حفظ جميع السجلات وملفات Excel والأرشيف المنظم والخطابات تلقائياً على المسار المحلي:
            </p>
            <p className="text-sm font-mono-num text-ui-muted mt-1" dir="ltr">
              {officeBaseDir}
            </p>
            {storageStats && (
              <p className="text-sm text-ui-muted mt-1">
                المجلدات: <strong className="font-mono-num">{storageStats.totalFolders}</strong> · الملفات:{' '}
                <strong className="font-mono-num">{storageStats.totalFiles}</strong> · الحجم:{' '}
                <strong className="font-mono-num">{Math.round(storageStats.totalSizeBytes / 1024)} KB</strong>
              </p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={syncingNow}
            onClick={() => void handleForceSync()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-ui-sm border border-ui-brand bg-[#0F2C59]/5 text-ui-link text-xs font-bold hover:bg-[#0F2C59]/10 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${syncingNow ? 'animate-spin' : ''}`} />
            <span>{syncingNow ? 'جارٍ التحديث...' : 'فحص ومزامنة الآن'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleDownloadZip()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-ui-sm bg-ui-brand text-ui-on-brand text-xs font-bold hover:bg-ui-brand-hover cursor-pointer"
          >
            <FolderArchive className="w-4 h-4 text-[#C5A253]" />
            <span>تنزيل المجلد كاملاً (ZIP)</span>
          </button>
          {isFileSystemSyncSupported() && (
            <button
              type="button"
              onClick={() => void handleLinkPCDir()}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-ui-sm border border-[#C5A253] bg-[#C5A253]/15 text-ui-link text-xs font-bold hover:bg-[#C5A253]/25 cursor-pointer"
            >
              <FolderSync className="w-4 h-4" />
              <span>
                {linkedName ? `متزامن: ${linkedName}` : 'ربط مجلد على الجهاز'}
              </span>
            </button>
          )}
        </div>
      </div>

      <AppearanceCard />
      <LegacySwitchCard />
      <div className="flex flex-wrap gap-3"><AboutButton /></div>

      {/* Multi-device LAN + PWA Config */}
      <MultiDevicePanel />

      {/* Secretariats & Departments Management */}
      <div className="bg-ui-surface border border-ui-border rounded-ui-md p-6 space-y-4">
        <div className="flex items-center gap-2 border-b border-ui-border pb-3">
          <Building className="w-5 h-5 text-ui-link" />
          <h2 className="text-base font-bold text-ui-link">إدارة الأمانات والأقسام ({secretariats.length})</h2>
        </div>

        <form onSubmit={handleCreateSecretariat} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <div>
            <Field label="اسم الأمانة / القسم" required>
              {(p) => <Input {...p} type="text" value={secName} onChange={(e) => setSecName(e.target.value)} placeholder="مثال: أمانة شؤون المواطنين" required />}
            </Field>
          </div>
          <div>
            <Field label="الكود المختصر">
              {(p) => <Input {...p} type="text" dir="ltr" value={secCode} onChange={(e) => setSecCode(e.target.value)} placeholder="SEC-02" className="font-mono-num text-left" />}
            </Field>
          </div>
          <div>
            <Field label="رئيس الأمانة">
              {(p) => <Select {...p} value={secLeaderUid} onChange={(e) => setSecLeaderUid(e.target.value)}>
                <option value="">-- غير محدد --</option>
              {employees
                .filter((emp) => emp.status === 'active')
                .map((emp) => (
                  <option key={emp.uid} value={emp.uid}>
                    {emp.fullName}
                  </option>
                ))}
              </Select>}
            </Field>
          </div>
          <Button type="submit" size="sm" disabled={creatingSec} icon={<Plus className="w-4 h-4" />}>{creatingSec ? 'جارٍ الإضافة...' : 'إضافة أمانة'}</Button>
        </form>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {secretariats.map((sec) => {
            const leader = employees.find((e) => e.uid === sec.leaderUid);
            return (
              <div
                key={sec.id}
                className="border border-ui-border rounded-ui-sm p-3.5 bg-[#F5F7FA]/60 flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-bold text-ui-link truncate">{sec.name}</p>
                  <p className="text-sm text-ui-muted font-mono-num">
                    {sec.code} {leader ? `· المسؤول: ${leader.fullName}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleToggleSecretariat(sec)}
                  className={`px-2.5 py-1 rounded text-sm font-bold cursor-pointer shrink-0 ${
                    sec.isActive
                      ? 'bg-ui-success-soft text-ui-success border border-ui-success'
                      : 'bg-ui-border text-ui-muted'
                  }`}
                >
                  {sec.isActive ? 'نشطة' : 'معطلة'}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {isSuperAdmin && <RecoveryKeyPanel />}


      {/* Encrypted Backup & Disaster Recovery Panel */}
      {canManageBackups && (
        <div className="bg-ui-surface border border-ui-border rounded-ui-md p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-ui-border pb-3">
            <div className="flex items-center gap-2">
              <Lock className="w-5 h-5 text-ui-link" />
              <div>
                <h2 className="text-base font-bold text-ui-link">
                  النسخ الاحتياطي المشفر والتعافي (AES-256-GCM + SHA-256)
                </h2>
                <p className="text-sm text-ui-muted">
                  نسخ احتياطي كامل لقاعدة البيانات PostgreSQL وملفات المكتب بتشفير AES-256-GCM والتحقق من التكامل
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={backupNotes}
                onChange={(e) => setBackupNotes(e.target.value)}
                aria-label="ملاحظة للنسخة الاحتياطية"
                placeholder="ملاحظة للنسخة (اختياري)"
                className="rounded-ui-sm border border-ui-border-strong px-3 py-2 text-xs"
              />
              <button
                type="button"
                disabled={creatingBackup}
                onClick={() => void handleCreateEncryptedBackup()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-ui-sm bg-ui-brand text-ui-on-brand text-xs font-semibold hover:bg-ui-brand-hover disabled:opacity-60 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5 text-[#C5A253]" />
                <span>{creatingBackup ? 'جارٍ التشفير والحفظ...' : 'إنشاء نسخة مشفرة الآن'}</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right border-collapse" aria-label="النسخ الاحتياطية">
              <thead>
                <tr className="bg-ui-surface-2 border-b border-ui-border text-xs font-bold text-ui-muted">
                  <th className="py-2.5 px-3">اسم الملف</th>
                  <th className="py-2.5 px-3">النوع</th>
                  <th className="py-2.5 px-3">الحجم</th>
                  <th className="py-2.5 px-3">البصمة SHA-256</th>
                  <th className="py-2.5 px-3">تاريخ الإنشاء</th>
                  <th className="py-2.5 px-3">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ui-border text-xs">
                {backups.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-ui-muted">
                      لا توجد نسخ احتياطية مشفرة بعد. أنشئ أول نسخة الآن لضمان التعافي السريع.
                    </td>
                  </tr>
                ) : (
                  backups.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3">
                        <p className="font-mono-num font-bold text-ui-link">{b.fileName}</p>
                        {b.status === 'partial' && <p className="text-sm font-bold text-ui-danger" data-testid="backup-partial">⚠ نسخة غير كاملة — لا تعتمد عليها وحدها</p>}
                        {b.notes && <p className="text-sm text-ui-muted">{b.notes}</p>}
                      </td>
                      <td className="py-2.5 px-3">
                        {b.backupType === 'daily' ? 'يومي تلقائي' : b.backupType === 'weekly' ? 'أسبوعي' : (b.backupType as string) === 'pre_restore' ? 'أمان قبل الاستعادة' : 'يدوي'}
                      </td>
                      <td className="py-2.5 px-3 font-mono-num">{formatBytesLabel(b.sizeBytes)}</td>
                      <td className="py-2.5 px-3 font-mono-num text-sm text-ui-muted" dir="ltr">
                        {b.checksumSha256.slice(0, 16)}...
                      </td>
                      <td className="py-2.5 px-3 font-mono-num text-ui-muted">
                        {formatDateTimeDMY(b.createdAt)}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={verifyingId === b.id}
                            onClick={() => void handleVerifyBackup(b)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-ui-success bg-ui-success-soft text-ui-success text-sm font-semibold hover:opacity-90 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            <span>{verifyingId === b.id ? 'فحص...' : 'فحص SHA-256'}</span>
                          </button>
                          {isSuperAdmin && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  void downloadAuthorizedFile(`/api/backups/${b.id}/download`, b.fileName)
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-ui-border-strong text-ui-link text-sm font-semibold hover:bg-ui-surface-2 cursor-pointer"
                              >
                                <Download className="w-3 h-3" />
                                <span>تنزيل</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setRestoreConfirmBackup(b)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-ui-warn bg-ui-warn-soft text-ui-warn text-sm font-semibold hover:bg-amber-100 cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>استعادة</span>
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleSaveSettings} className="bg-ui-surface border border-ui-border rounded-ui-md p-6 space-y-4">
          <div className="flex items-center gap-2 border-b border-ui-border pb-3">
            <Settings className="w-5 h-5 text-ui-link" />
            <h2 className="text-base font-bold text-ui-link">إعدادات المكتب الرسمية والجدولة</h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <Field label="اسم المكتب" required>
                {(p) => <Input {...p} type="text" value={officeName} onChange={(e) => setOfficeName(e.target.value)} required />}
              </Field>
            </div>
            <div>
              <Field label="اسم / لقب النائب" required>
                {(p) => <Input {...p} type="text" value={deputyName} onChange={(e) => setDeputyName(e.target.value)} required />}
              </Field>
            </div>
            <div>
              <Field label="المحافظة" required>
                {(p) => <Input {...p} type="text" value={governorate} onChange={(e) => setGovernorate(e.target.value)} required />}
              </Field>
            </div>
            <div>
              <Field label="هاتف المكتب">
                {(p) => <Input {...p} type="text" value={phone} onChange={(e) => setPhone(e.target.value)} className="font-mono-num" />}
              </Field>
            </div>
            <div>
              <Field label="البريد الإلكتروني">
                {(p) => <Input {...p} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />}
              </Field>
            </div>
            <div className="sm:col-span-2">
              <Field label="عنوان المقر">
                {(p) => <Input {...p} type="text" value={address} onChange={(e) => setAddress(e.target.value)} />}
              </Field>
            </div>
            <div className="sm:col-span-2">
              <Field label="تذييل المراسلات الافتراضي">
                {(p) => <Input {...p} type="text" value={defaultFooter} onChange={(e) => setDefaultFooter(e.target.value)} />}
              </Field>
            </div>
            <div>
              <Field label="جدولة النسخ الاحتياطي">
                {(p) => <Select {...p} value={backupSchedule} onChange={(e) => setBackupSchedule(e.target.value as 'daily' | 'weekly' | 'manual')}>
                  <option value="daily">نسخ يومي تلقائي</option>
                <option value="weekly">نسخ أسبوعي تلقائي</option>
                <option value="manual">يدوي فقط</option>
                </Select>}
              </Field>
            </div>
            <div>
              <Field label="مدة الاحتفاظ بالنسخ (أيام)" hint="لا يحذف النظام أي نسخة احتياطية تلقائيًا. تُحفظ كل النسخ حتى تنقلها أو تحذفها يدويًا؛ سياسة نقل النسخ القديمة إلى الأرشيف (دون حذف) تُضبط من ملف config\backup-policy.json.">
                {(p) => <Input {...p} type="number" min={7} max={365} value={backupRetentionDays} onChange={(e) => setBackupRetentionDays(Number(e.target.value) || 30)} className="font-mono-num" />}
              </Field>
            </div>
          </div>

          <div className="flex items-center justify-between pt-4 border-t border-ui-border">
            <Button variant="accent" size="sm" onClick={() => void handleExportBackup()} icon={<Download className="w-4 h-4" />}>نسخة احتياطية (JSON)</Button>
            <Button type="submit" size="sm" disabled={saving} loading={false} icon={<Save className="w-4 h-4" />}>{saving ? 'جارٍ الحفظ...' : 'حفظ الإعدادات'}</Button>
          </div>
        </form>

        {hasPermission('settings.manage') && <SearchSettings />}
        {hasPermission('settings.manage') && <NetworkSettings />}
        {hasPermission('system.manage') && <UpdateSettings />}

        <AuditLogCard dataVersion={dataVersion} />
      </div>

      {/* Inline Restore Confirmation Modal */}
      <Modal
        open={Boolean(restoreConfirmBackup)}
        onClose={() => !restoring && setRestoreConfirmBackup(null)}
        title="تأكيد استعادة النسخة الاحتياطية المشفرة"
        description={restoreConfirmBackup ? `سيتم التحقق من البصمة الرقمية SHA-256 وفك تشفير النسخة ${restoreConfirmBackup.fileName} واستعادة البيانات والملفات. هل تريد المتابعة؟` : undefined}
        dismissOnBackdrop={false}
        testId="restore-dialog"
        footer={<>
          <Button variant="secondary" disabled={restoring} onClick={() => setRestoreConfirmBackup(null)}>إلغاء</Button>
          <Button variant="primary" disabled={restoring || !restorePlan || ((restorePlan.collateral.length > 0 || (restorePlan.files?.missingFromMirror ?? 0) > 0) && !acceptLoss)} onClick={() => void handleRestoreConfirmed()}>{restoring ? 'جارٍ الاستعادة...' : 'تأكيد الاستعادة'}</Button>
        </>}
      >
        {restorePlanError && <p role="alert" className="text-xs text-ui-danger">{restorePlanError}</p>}
        {!restorePlan && !restorePlanError && <p className="text-xs text-ui-muted">جارٍ فحص ما ستفعله الاستعادة…</p>}
        {restorePlan && (
          <div className="space-y-2 text-xs" data-testid="restore-plan">
            <p className="text-ui-text">ستُستعاد <strong className="font-mono-num">{restorePlan.replace.length}</strong> جدولًا إلى حالتها وقت النسخة (كل العمليات في معاملة واحدة: إن فشلت أي خطوة لا يتغيّر شيء)، وتُؤخذ نسخة أمان تلقائية من الوضع الحالي قبل البدء.</p>
            {restorePlan.exposure.some((x) => (x.willLose ?? 0) > 0 || (x.willOverwrite ?? 0) > 0) && (
              <div className="rounded-ui-sm border border-ui-warn/50 bg-ui-warn/10 p-3 text-ui-text" data-testid="restore-exposure">
                <p className="font-bold">بيانات موجودة الآن ستتغير:</p>
                <ul className="list-disc ps-5">
                  {restorePlan.exposure.filter((x) => (x.willLose ?? 0) > 0).map((x) => (<li key={x.table}><span className="font-mono-num" dir="ltr">{x.table}</span> — {x.willLose} سجلًا أُنشئ بعد النسخة ولن يوجد بعد الاستعادة</li>))}
                  {restorePlan.exposure.filter((x) => (x.willOverwrite ?? 0) > 0).map((x) => (<li key={`o-${x.table}`}><span className="font-mono-num" dir="ltr">{x.table}</span> — {x.willOverwrite} حسابًا/سجلًا ستعود حقوله إلى قيم النسخة (كلمات المرور لا تتغير)</li>))}
                </ul>
              </div>
            )}
            {restorePlan.exposure.some((x) => x.kind === 'insertMissing' && (x.keepExisting ?? 0) > 0) && (
              <div className="rounded-ui-sm border border-ui-border bg-ui-surface-2 p-3 text-ui-text" data-testid="restore-kept">
                <p className="font-bold">تبقى كما هي ولا تُستبدل (الموجود الآن يغلب النسخة):</p>
                <ul className="list-disc ps-5">{restorePlan.exposure.filter((x) => x.kind === 'insertMissing' && (x.keepExisting ?? 0) > 0).map((x) => (<li key={`k-${x.table}`}><span className="font-mono-num" dir="ltr">{x.table}</span> — {x.keepExisting} سجلًا موجودًا الآن يُحفظ كما هو</li>))}</ul>
              </div>
            )}
            {restorePlan.files && (restorePlan.files.willOverwrite > 0 || restorePlan.files.missingFromMirror > 0 || restorePlan.files.notRecoverable > 0) && (
              <div className="rounded-ui-sm border border-ui-warn/50 bg-ui-warn/10 p-3 text-ui-text" role={restorePlan.files.missingFromMirror > 0 ? 'alert' : undefined} data-testid="restore-files">
                {restorePlan.files.willOverwrite > 0 && <p>سيُستبدل {restorePlan.files.willOverwrite} ملفًا موجودًا الآن بنسخته المحفوظة.</p>}
                {restorePlan.files.missingFromMirror > 0 && <p className="font-bold text-ui-danger">{restorePlan.files.missingFromMirror} ملفًا كبيرًا مفقود من مرآة الملفات ولن يمكن إرجاعه.</p>}
                {restorePlan.files.notRecoverable > 0 && <p>{restorePlan.files.notRecoverable} ملفًا لم تشمله النسخة أصلًا (أكبر من الحد أو تعذّرت قراءته).</p>}
              </div>
            )}
            {(restorePlan.collateral.length > 0 || (restorePlan.files?.missingFromMirror ?? 0) > 0) && (
              <div className="space-y-2 rounded-ui-sm border border-ui-danger/50 bg-ui-danger/10 p-3" role="alert">
                <p className="font-bold text-ui-danger">{restorePlan.collateral.length > 0 ? 'تنبيه: جداول غير موجودة في هذه النسخة ستتأثر:' : 'تنبيه: ملفات ناقصة لن تعود:'}</p>
                <ul className="list-disc ps-5 text-ui-text">
                  {restorePlan.collateral.map((c) => (<li key={c.table}><span className="font-mono-num" dir="ltr">{c.table}</span> — {c.rows} سجلًا ({c.effect === 'delete' ? 'سيُحذف' : 'سيُفصل ارتباطه'})</li>))}
                </ul>
                <label className="flex items-center gap-2 font-semibold text-ui-text">
                  <input type="checkbox" checked={acceptLoss} onChange={(e) => setAcceptLoss(e.target.checked)} data-testid="restore-accept-loss" />
                  أفهم وأوافق على هذه الخطة بالضبط (نسخة الأمان تحفظ الوضع الحالي)
                </label>
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

