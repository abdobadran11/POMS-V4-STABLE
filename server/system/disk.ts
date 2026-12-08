// Free-space watch for the volumes POMS writes to. The data folder (which also holds the encrypted database backups by default) was already watched; backups kept on ANOTHER disk
// (POMS_FILE_BACKUP_DIR, the good practice) could fill up unnoticed. This only MEASURES: it never deletes, moves or edits a backup or any other file.
import fs from 'node:fs';
import path from 'node:path';

export interface Volume { id: 'data' | 'backups'; label: string; free: number; total: number; low: boolean; critical: boolean }
type StatFs = (p: string) => Promise<{ bavail: number | bigint; bsize: number | bigint; blocks: number | bigint }>;
/** "Low" = under 5 GB or 5 % of the volume (whichever is larger); POMS_LOW_SPACE_BYTES overrides the figure. "Critical" = under 2 GB, or half of an overridden figure. */
export const lowThreshold = (total: number) => { const o = Number(process.env.POMS_LOW_SPACE_BYTES); return o > 0 ? o : Math.max(5e9, total * 0.05); };
export const criticalThreshold = (total: number) => { const o = Number(process.env.POMS_LOW_SPACE_BYTES); return o > 0 ? o / 2 : 2e9; void total; };
const nearestExisting = (p: string) => { let d = path.resolve(p); while (!fs.existsSync(d) && path.dirname(d) !== d) d = path.dirname(d); return d; };
async function measure(p: string, id: Volume['id'], label: string, statfs: StatFs): Promise<(Volume & { dev: number }) | null> {
  try { const d = nearestExisting(p); const s = await statfs(d); const free = Number(s.bavail) * Number(s.bsize); const total = Number(s.blocks) * Number(s.bsize); return { id, label, free, total, low: free < lowThreshold(total), critical: free < criticalThreshold(total), dev: fs.statSync(d).dev }; } catch { return null; }
}
/** The data volume, plus the backup volume when it is a DIFFERENT disk (the same disk is already covered by the data volume). */
export async function watchedVolumes(dataDir: string, backupDir: string, statfs: StatFs = (fs.promises as unknown as { statfs: StatFs }).statfs): Promise<Volume[]> {
  const out: (Volume & { dev: number })[] = []; const data = await measure(dataDir, 'data', 'قرص بيانات POMS', statfs); if (data) out.push(data);
  const bk = await measure(backupDir, 'backups', 'قرص النسخ الاحتياطية', statfs); if (bk && (!data || bk.dev !== data.dev)) out.push(bk);
  return out.map(({ dev: _dev, ...v }) => v);
}
export const describeLow = (v: Volume) => `المتبقي ${(v.free / 1e9).toFixed(1)} جيجابايت فقط على «${v.label}». لا يُحذف شيء تلقائيًا: افرغ مساحة أو انقل الأرشيف/النسخ إلى قرص أكبر.`;
