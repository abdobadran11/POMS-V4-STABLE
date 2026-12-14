/** Display only: the archive copy of a registered request is stored as «طلب وارد REQ-2026-00001 — الموضوع»; screens show «الموضوع» (the number has its own column). Stored data is not changed. */
export const cleanTitle = (title?: string | null): string => (title ?? '').replace(/^\s*(?:طلب|ملف)\s+(?:وارد|صادر)\s+REQ-\d{4}-\d+\s*[—–-]\s*/, '').trim();
