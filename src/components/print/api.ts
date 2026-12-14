// Print centre — client API helpers and the shapes the server answers with.
import { apiRequest, getMemoryAuthToken, resolveApiUrl } from '../../lib/api';
import type { FieldDef, FieldValues, PNode } from '../../lib/printDoc';

export const api = <T,>(path: string, method = 'GET', body?: unknown) => apiRequest<T>(path, { method, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
export const errMsg = (e: unknown) => (e instanceof Error ? e.message : 'حصلت مشكلة. حاول مرة أخرى');

export type DocStatus = 'draft' | 'final' | 'printed';
export const STATUS_LABEL: Record<DocStatus, string> = { draft: 'مسودة', final: 'نهائي', printed: 'مطبوع' };

export interface Can { design: boolean; templates: boolean; print: boolean; archive: boolean; requests: boolean; citizens: boolean; ministries: boolean }
export interface PrintState { tourDone: boolean; fields: FieldDef[]; nextReference: string; can: Can }
export interface DocSummary {
  id: string; referenceNumber: string | null; title: string; status: DocStatus; paper: string; requestId: string; requestNumber: string; citizenId: string; citizenName: string; ministryId: string; ministryName: string;
  printCount: number; lastPrintedAt: string | null; createdByUid: string; createdByName: string; finalizedAt: string | null; version: number; createdAt: string; updatedAt: string;
}
export interface Links { requestId: string; ministryLinkId: string; citizenId: string; ministryId: string }
export interface PrintDoc extends Links {
  id: string; referenceNumber: string | null; title: string; status: DocStatus; content: PNode; templateId: string | null; letterheadId: string | null; paper: string; fieldOverrides: FieldValues;
  printCount: number; createdByUid: string; createdByName: string; finalizedAt: string | null; archiveDocumentId: string | null; version: number; updatedAt: string; nextReference?: string;
  copies?: { copyNo: number; code: string; issuedByName: string; issuedAt: string }[];
}
export interface TemplateSummary { id: string; name: string; description: string; category: string; builtIn: boolean; letterheadId: string | null; version: number; updatedAt: string | null; createdByName?: string }
export interface Letterhead { id: string; name: string; kind: 'digital' | 'preprinted'; config: LetterheadConfig; hasLogo: boolean; hasArtwork: boolean; isDefault: boolean; version: number; updatedAt: string }
export interface LetterheadConfig { officeName?: string; subtitle?: string; contact?: string; color?: string; font?: string; offsetXmm?: number; offsetYmm?: number; topExtraMm?: number; bottomExtraMm?: number; showFooter?: boolean }
export interface LookupRequest { id: string; requestNumber: string; title: string; direction: string; citizenName: string; ministryName: string; status: string; links: { id: string; ministryName: string }[] }
export interface LookupCitizen { id: string; fullName: string; nationalId: string; fileNumber: string }
export interface LookupMinistry { id: string; name: string }
export interface ContextAnswer { links: Links; values: FieldValues; labels: { request: string; citizen: string; ministry: string } }

/** POST/GET that answers a PDF: the bytes and the headers the server adds. Errors come back as the server's Arabic message (and its `missing` list when fields are absent). */
export async function pdfRequest(path: string, method: 'GET' | 'POST', body?: unknown): Promise<{ blob: Blob; headers: Headers }> {
  const token = getMemoryAuthToken();
  const res = await fetch(resolveApiUrl(path), { method, credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
  if (!res.ok) {
    const data = await res.json().catch(() => ({})) as { error?: string; missing?: string[] };
    const e = new Error(data.error ?? 'تعذر إنشاء ملف PDF') as Error & { status?: number; missing?: string[] }; e.status = res.status; e.missing = data.missing; throw e;
  }
  return { blob: await res.blob(), headers: res.headers };
}

export const dateText = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('ar-EG', { year: 'numeric', month: 'long', day: 'numeric' }) : '—');
export const dateTimeText = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' }) : '—');
