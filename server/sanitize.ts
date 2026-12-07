import type { mapRequestRow } from './pgStore.ts';

/** Attachments reach the browser without their storage path; the file itself is fetched through a permission-checked endpoint. */
export function sanitizeAttachmentForClient(att: unknown) {
  if (!att || typeof att !== 'object') return att;
  const { relFilePath: _ignored, ...safe } = att as Record<string, unknown>;
  return safe;
}

export function sanitizeRequestForClient(reqItem: ReturnType<typeof mapRequestRow>) {
  return {
    ...reqItem,
    handwrittenAttachments: (reqItem.handwrittenAttachments || []).map(sanitizeAttachmentForClient),
    ministryReplyAttachments: (reqItem.ministryReplyAttachments || []).map(sanitizeAttachmentForClient),
  };
}
