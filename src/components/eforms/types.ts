// Shapes of the /api/eforms/* answers (server/eforms.ts). Nothing here ever holds a Google key: the server only returns e-mail + fingerprint.
export type EfStatus = 'new' | 'in_review' | 'approved' | 'rejected';
import { numLocale } from '../../lib/locale';
export const EF_STATUS_LABEL: Record<EfStatus, string> = { new: 'جديد', in_review: 'قيد المراجعة', approved: 'معتمد', rejected: 'مرفوض' };
export const EF_STATUS_TONE: Record<EfStatus, 'info' | 'warn' | 'success' | 'danger'> = { new: 'info', in_review: 'warn', approved: 'success', rejected: 'danger' };

export interface EfCounts { total: number; new: number; in_review: number; approved: number; rejected: number; missing: number; changedAfterReview: number }
export interface EfTypeOverview {
  id: string; key: string; label: string; section: string;
  canView: boolean; canReview: boolean; canExport: boolean; canConvert: boolean;
  counts: EfCounts | null;
  connections: { total: number; ok: number; error: number; disconnected: number; waiting: number };
  lastSyncAt: string | null; lastAttemptAt: string | null;
}
export interface EfOverview { types: EfTypeOverview[]; totals: { total: number; new: number; in_review: number; approved: number; rejected: number; lastSyncAt: string | null }; canManage: boolean }

export interface EfColumn { key: string; label: string; title: boolean }
export interface EfRow {
  id: string; formId: string; formName: string; status: EfStatus; statusLabel: string; importedAt: string; updatedAt: string; sourceTs: string; sourceRow: number;
  missing: boolean; changedAfterReview: boolean; consentOk: boolean | null; linkedRequestId: string | null; linkedRequestNumber: string | null; fields: Record<string, string>;
}
export interface EfList { items: EfRow[]; total: number; columns: EfColumn[] }

export interface EfDetail {
  id: string; formName: string; typeLabel: string; section: string; status: EfStatus; statusLabel: string; reviewNote: string; reviewedByName: string; reviewedAt: string | null; version: number;
  importedAt: string; updatedAt: string; sourceRow: number; missing: boolean; missingSince: string | null; changedAfterReview: boolean; consentOk: boolean | null; requireConsent: boolean;
  purpose: string; consentText: string; retentionDays: number;
  fields: { key: string; label: string; type: string; sensitive: boolean; value: string }[];
  events: { at: string; actor_name: string; action: string; from_status: string | null; to_status: string | null; note: string }[];
  linkedRequest: { id: string; requestNumber: string } | null;
  suggestedCitizen: { id: string; fullName: string; registrationNumber: string } | null;
  permissions: { review: boolean; convert: boolean };
}

export interface EfFieldDef { key: string; label: string; header: string; type: string; id?: boolean; list?: boolean; title?: boolean; sensitive?: boolean; noExport?: boolean; semantic?: string }
export interface EfCredential { id: string; label: string; clientEmail: string; projectId: string; fingerprint: string; createdAt: string; rotatedAt: string | null; revokedAt: string | null; lastVerifiedAt: string | null; lastVerifyError: string; usedBy: number }
export interface EfForm {
  id: string; typeId: string; typeLabel: string; section: string; name: string; credentialId: string; credentialLabel: string; clientEmail: string; credentialRevoked: boolean;
  spreadsheetId: string; sheetTitle: string; headerRow: number; mapping: EfFieldDef[]; purpose: string; consentText: string; consentField: string; requireConsent: boolean; retentionDays: number;
  intervalMinutes: number; enabled: boolean; status: 'new' | 'ok' | 'error' | 'disconnected'; lastSyncAt: string | null; lastSuccessAt: string | null; lastError: string; consecutiveFailures: number;
  nextRunAt: string | null; records: number; missingRecords: number; createdAt: string;
}
export interface EfRun { id: string; form_id: string; form_name?: string; type_label?: string; trigger: string; status: string; started_at: string; finished_at: string | null; rows_read: number; inserted: number; updated: number; unchanged: number; missing: number; duplicates: number; skipped: number; error_message: string; duration_ms: number }
export interface EfProbe { title: string; sheets: { title: string }[]; sheet: string; headers: string[]; rowCount: number; sample: string[][]; spreadsheetId: string }
export interface EfSyncResult { runId: string; status: string; rowsRead: number; inserted: number; updated: number; unchanged: number; missing: number; duplicates: number; durationMs: number; error?: string }

export const FIELD_TYPE_LABEL: Record<string, string> = { text: 'نص', longtext: 'نص طويل', phone: 'هاتف', nid: 'رقم قومي', email: 'بريد إلكتروني', date: 'تاريخ', number: 'رقم', yesno: 'نعم / لا' };
export const SEMANTIC_LABEL: Record<string, string> = { '': '—', name: 'الاسم', nid: 'الرقم القومي', phone: 'الهاتف', email: 'البريد', consent: 'الموافقة', timestamp: 'وقت التسجيل' };

export const fmtDateTime = (v: string | null | undefined) => { if (!v) return '—'; const d = new Date(v); return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString(numLocale(), { dateStyle: 'short', timeStyle: 'short' }); };
export const fmtAgo = (v: string | null | undefined) => {
  if (!v) return 'لم تتم بعد'; const s = Math.max(0, (Date.now() - new Date(v).getTime()) / 1000);
  if (s < 90) return 'قبل لحظات'; if (s < 3600) return `قبل ${Math.round(s / 60)} دقيقة`; if (s < 86400) return `قبل ${Math.round(s / 3600)} ساعة`; return fmtDateTime(v);
};
