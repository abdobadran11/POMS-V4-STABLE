import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { apiRequest } from '../lib/api';
import {
  ArchiveDocument,
  AuditLog,
  BackupRecord,
  Citizen,
  Employee,
  EmployeeNotification,
  LetterTemplate,
  LocalFolderNode,
  Ministry,
  MinistryRequestLink,
  OfficeSettings,
  PrintedDocument,
  RequestHistory,
  RequestRecord,
  Secretariat,
  StorageStats,
  TrashItem,
  WhatsAppGroup,
  WhatsAppTemplate,
} from '../types/poms';
import { getLinkedFolderName, syncLocalPCFolder } from '../utils/localFolderSync';

interface ApiDataResponse {
  citizens: Citizen[];
  requests: RequestRecord[];
  requestHistory: RequestHistory[];
  requestMinistries: MinistryRequestLink[];
  ministries: Ministry[];
  secretariats?: Secretariat[];
  employees: Employee[];
  archiveDocs: ArchiveDocument[];
  letterTemplates: LetterTemplate[];
  printedDocs: PrintedDocument[];
  notifications: EmployeeNotification[];
  trashItems?: TrashItem[];
  whatsappGroups?: WhatsAppGroup[];
  whatsappTemplates?: WhatsAppTemplate[];
  auditLogs: AuditLog[];
  backups?: BackupRecord[];
  officeSettings: OfficeSettings | null;
  customDistricts: Record<string, string[]>;
  officeBaseDir: string;
  storageStats?: StorageStats | null;
}

interface LocalTreeResponse {
  baseDir: string;
  tree: LocalFolderNode[];
  stats?: StorageStats;
}

export type HeavyKey = 'citizens' | 'requests' | 'requestHistory' | 'requestMinistries' | 'archiveDocs' | 'auditLogs' | 'printedDocs' | 'trashItems' | 'storageStats';
export interface DataCounts { citizens: number; pendingReview: number; requests: number; pendingPrint: number; trash: number }

export interface PomsDataState {
  citizens: Citizen[];
  requests: RequestRecord[];
  requestHistory: RequestHistory[];
  requestMinistries: MinistryRequestLink[];
  ministries: Ministry[];
  secretariats: Secretariat[];
  employees: Employee[];
  archiveDocs: ArchiveDocument[];
  letterTemplates: LetterTemplate[];
  printedDocs: PrintedDocument[];
  notifications: EmployeeNotification[];
  unreadNotificationsCount: number;
  trashItems: TrashItem[];
  whatsappGroups: WhatsAppGroup[];
  whatsappTemplates: WhatsAppTemplate[];
  auditLogs: AuditLog[];
  backups: BackupRecord[];
  officeSettings: OfficeSettings | null;
  customDistricts: Record<string, string[]>;
  setCustomDistricts: (next: Record<string, string[]>) => void;
  officeBaseDir: string;
  localTree: LocalFolderNode[];
  storageStats: StorageStats | null;
  loadingData: boolean;
  /** true while a big list requested with ensure() is on its way */
  loadingHeavy: boolean;
  /** bumped after every refresh(): server lists re-fetch themselves when it changes */
  dataVersion: number;
  /** numbers for the sidebar badges and totals, always from the database (never counted from a loaded page) */
  counts: DataCounts;
  /** Loads the big lists (citizens, requests, requestHistory, requestMinistries, archiveDocs, auditLogs, printedDocs, trashItems, storageStats) the first time a screen needs them. */
  ensure: (keys: HeavyKey[]) => Promise<void>;
  /** Fetches the lists for the local-folder mirror without keeping them in memory. */
  loadSyncData: () => Promise<{ citizens: Citizen[]; requests: RequestRecord[]; printedDocs: PrintedDocument[] }>;
  refresh: () => Promise<void>;
  refreshNotifications: () => Promise<void>;
}

export function usePomsData(): PomsDataState {
  const { employee } = useAuth();
  const { showToast } = useToast();
  const [citizens, setCitizens] = useState<Citizen[]>([]);
  const [requests, setRequests] = useState<RequestRecord[]>([]);
  const [requestHistory, setRequestHistory] = useState<RequestHistory[]>([]);
  const [requestMinistries, setRequestMinistries] = useState<MinistryRequestLink[]>([]);
  const [ministries, setMinistries] = useState<Ministry[]>([]);
  const [secretariats, setSecretariats] = useState<Secretariat[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [archiveDocs, setArchiveDocs] = useState<ArchiveDocument[]>([]);
  const [letterTemplates, setLetterTemplates] = useState<LetterTemplate[]>([]);
  const [printedDocs, setPrintedDocs] = useState<PrintedDocument[]>([]);
  const [notifications, setNotifications] = useState<EmployeeNotification[]>([]);
  const [trashItems, setTrashItems] = useState<TrashItem[]>([]);
  const [whatsappGroups, setWhatsappGroups] = useState<WhatsAppGroup[]>([]);
  const [whatsappTemplates, setWhatsappTemplates] = useState<WhatsAppTemplate[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [backups, setBackups] = useState<BackupRecord[]>([]);
  const [officeSettings, setOfficeSettings] = useState<OfficeSettings | null>(null);
  const [customDistricts, setCustomDistricts] = useState<Record<string, string[]>>({});
  const [officeBaseDir, setOfficeBaseDir] = useState<string>('');
  const [localTree, setLocalTree] = useState<LocalFolderNode[]>([]);
  const [storageStats, setStorageStats] = useState<StorageStats | null>(null);
  const [loadingData, setLoadingData] = useState(true);
  const [loadingHeavy, setLoadingHeavy] = useState(false);
  const [dataVersion, setDataVersion] = useState(0);
  const [counts, setCounts] = useState<DataCounts>({ citizens: 0, pendingReview: 0, requests: 0, pendingPrint: 0, trash: 0 });
  const loadedHeavy = useRef<Set<HeavyKey>>(new Set());
  const knownNotifIdsRef = useRef<Set<string>>(new Set());
  const initializedNotifsRef = useRef(false);

  const applyHeavy = useCallback((d: Partial<ApiDataResponse>) => {
    if (d.citizens) setCitizens(d.citizens);
    if (d.requests) setRequests(d.requests);
    if (d.requestHistory) setRequestHistory(d.requestHistory);
    if (d.requestMinistries) setRequestMinistries(d.requestMinistries);
    if (d.archiveDocs) setArchiveDocs(d.archiveDocs);
    if (d.auditLogs) setAuditLogs(d.auditLogs);
    if (d.printedDocs) setPrintedDocs(d.printedDocs);
    if (d.trashItems) setTrashItems(d.trashItems);
    if (d.storageStats !== undefined && d.storageStats !== null) setStorageStats(d.storageStats);
  }, []);

  const loadHeavy = useCallback(async (keys: HeavyKey[], force = false) => {
    const need = force ? keys : keys.filter((k) => !loadedHeavy.current.has(k));
    if (need.length === 0) return;
    setLoadingHeavy(true);
    try {
      const d = await apiRequest<Partial<ApiDataResponse>>(`/api/data?scope=heavy&keys=${need.join(',')}`);
      need.forEach((k) => loadedHeavy.current.add(k));
      applyHeavy(d);
    } finally { setLoadingHeavy(false); }
  }, [applyHeavy]);

  const ensure = useCallback((keys: HeavyKey[]) => (employee && employee.status === 'active' ? loadHeavy(keys).catch((e) => console.error('Failed loading POMS lists:', e)) : Promise.resolve()), [employee?.uid, employee?.status, loadHeavy]);

  const loadSyncData = useCallback(async () => {
    const d = await apiRequest<Partial<ApiDataResponse>>('/api/data?scope=heavy&keys=citizens,requests,printedDocs');
    return { citizens: d.citizens || [], requests: d.requests || [], printedDocs: d.printedDocs || [] };
  }, []);

  const refresh = useCallback(async () => {
    if (!employee || employee.status !== 'active') {
      setCitizens([]);
      setRequests([]);
      setRequestHistory([]);
      setRequestMinistries([]);
      setMinistries([]);
      setSecretariats([]);
      setEmployees([]);
      setArchiveDocs([]);
      setLetterTemplates([]);
      setPrintedDocs([]);
      setNotifications([]);
      setTrashItems([]);
      setWhatsappGroups([]);
      setWhatsappTemplates([]);
      setAuditLogs([]);
      setBackups([]);
      setOfficeSettings(null);
      setLocalTree([]);
      setStorageStats(null);
      knownNotifIdsRef.current = new Set();
      initializedNotifsRef.current = false;
      loadedHeavy.current = new Set();
      setCounts({ citizens: 0, pendingReview: 0, requests: 0, pendingPrint: 0, trash: 0 });
      setLoadingData(false);
      return;
    }

    try {
      const empPerms = Array.isArray(employee.permissions) ? employee.permissions : [];
      const canViewTree =
        employee.role === 'super_admin' ||
        empPerms.includes('archive.view') ||
        empPerms.includes('settings.manage');

      const [dataRes, treeRes] = await Promise.all([
        apiRequest<ApiDataResponse>('/api/data?scope=core'),
        canViewTree
          ? apiRequest<LocalTreeResponse>('/api/local-storage/tree').catch(
              (): LocalTreeResponse => ({
                baseDir: '',
                tree: [],
              })
            )
          : Promise.resolve<LocalTreeResponse>({ baseDir: '', tree: [] }),
      ]);
      if (!dataRes) return;
      const nextNotifs = Array.isArray(dataRes.notifications) ? dataRes.notifications : [];
      if (!initializedNotifsRef.current) {
        knownNotifIdsRef.current = new Set(nextNotifs.map((n) => n.id));
        initializedNotifsRef.current = true;
      } else {
        for (const n of nextNotifs) {
          if (!knownNotifIdsRef.current.has(n.id)) {
            knownNotifIdsRef.current.add(n.id);
            if (!n.isRead) {
              if (n.category === 'admin_delete_alert') {
                showToast(`تنبيه حذف للأدمن: ${n.title}`, 'error');
              } else if (n.category === 'admin_edit_alert') {
                showToast(`تنبيه تعديل للأدمن: ${n.title}`, 'warning');
              } else {
                showToast(`إشعار عمل جديد: ${n.title}`, 'info');
              }
            }
          }
        }
      }

      // core answer: reference data only. The big lists are filled in by applyHeavy() for the screens that asked for them.
      setMinistries(dataRes.ministries || []);
      setSecretariats(dataRes.secretariats || []);
      setEmployees(dataRes.employees || []);
      setLetterTemplates(dataRes.letterTemplates || []);
      setNotifications(nextNotifs);
      setWhatsappGroups(dataRes.whatsappGroups || []);
      setWhatsappTemplates(dataRes.whatsappTemplates || []);
      setBackups(dataRes.backups || []);
      setOfficeSettings(dataRes.officeSettings || null);
      setCustomDistricts(dataRes.customDistricts || {});
      setOfficeBaseDir(dataRes.officeBaseDir || treeRes.baseDir || '');
      setLocalTree(treeRes.tree || []);
      if (dataRes.storageStats !== undefined && dataRes.storageStats !== null) setStorageStats(dataRes.storageStats);
      else if (treeRes.stats) setStorageStats(treeRes.stats);

      void apiRequest<DataCounts>('/api/lists/counts').then(setCounts).catch(() => undefined);
      // lists a screen already loaded are re-read so they never show stale rows after a save; screens using server lists re-fetch on dataVersion
      const again = Array.from(loadedHeavy.current);
      if (again.length > 0) await loadHeavy(again, true);
      setDataVersion((v) => v + 1);

      if (getLinkedFolderName()) {
        void loadSyncData().then((d) => syncLocalPCFolder({ ...d, employees: dataRes.employees || [], ministries: dataRes.ministries || [], notifications: nextNotifs }));
      }
    } catch (err) {
      console.error('Failed loading POMS data:', err);
    } finally {
      setLoadingData(false);
    }
  }, [employee?.uid, employee?.status, showToast, loadHeavy, loadSyncData]);

  const refreshNotifications = useCallback(async () => {
    if (!employee || employee.status !== 'active') return;
    try {
      const res = await apiRequest<{ notifications: EmployeeNotification[] }>('/api/notifications');
      const nextNotifs = res.notifications || [];
      let shouldRefreshTrash = false;
      for (const n of nextNotifs) {
        if (!knownNotifIdsRef.current.has(n.id)) {
          knownNotifIdsRef.current.add(n.id);
          if (!n.isRead) {
            if (n.category === 'admin_delete_alert') {
              showToast(`تنبيه حذف للأدمن: ${n.title}`, 'error');
              shouldRefreshTrash = true;
            } else if (n.category === 'admin_edit_alert') {
              showToast(`تنبيه تعديل للأدمن: ${n.title}`, 'warning');
            } else {
              showToast(`إشعار تكليف جديد من ${n.senderName}: ${n.title}`, 'info');
            }
          }
        }
      }
      setNotifications(nextNotifs);
      if (shouldRefreshTrash && employee.role === 'super_admin') {
        const trashRes = await apiRequest<{ trashItems: TrashItem[] }>('/api/trash').catch(() => null);
        if (trashRes) setTrashItems(trashRes.trashItems || []);
      }
    } catch {
      // Ignore transient polling error
    }
  }, [employee?.uid, employee?.status, employee?.role, showToast]);

  useEffect(() => {
    setLoadingData(true);
    void refresh();
  }, [refresh]);

  // Poll notifications every 10s so admin alerts & team assignments arrive promptly
  useEffect(() => {
    if (!employee || employee.status !== 'active') return;
    const interval = window.setInterval(() => {
      void refreshNotifications();
    }, 10000);
    return () => window.clearInterval(interval);
  }, [employee?.uid, employee?.status, refreshNotifications]);

  const unreadNotificationsCount = notifications.filter((n) => !n.isRead).length;

  return {
    citizens,
    requests,
    requestHistory,
    requestMinistries,
    ministries,
    secretariats,
    employees,
    archiveDocs,
    letterTemplates,
    printedDocs,
    notifications,
    unreadNotificationsCount,
    trashItems,
    whatsappGroups,
    whatsappTemplates,
    auditLogs,
    backups,
    officeSettings,
    customDistricts,
    setCustomDistricts,
    officeBaseDir,
    localTree,
    storageStats,
    loadingData,
    loadingHeavy,
    dataVersion,
    counts,
    ensure,
    loadSyncData,
    refresh,
    refreshNotifications,
  };
}
