// Free-space watch (server/system/disk.ts): the data volume and a SEPARATE backup volume are measured, a backup folder on the same disk is not counted twice, "low" / "critical" follow the thresholds,
// the message never promises or performs a deletion, and nothing in the watched folders is ever touched. Fake statfs for the numbers, real folders on two real filesystems for the device check.
//   npx tsx test-disk-watch.mts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
const { watchedVolumes, describeLow, lowThreshold, criticalThreshold } = await import('../../server/system/disk.ts');
const results: boolean[] = []; const check = (n: string, c: boolean, d: unknown = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 300)}` : ''}`); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'poms-disk-')); const data = path.join(tmp, 'data'); fs.mkdirSync(data); fs.writeFileSync(path.join(data, 'backup-1.enc'), 'synthetic backup bytes');
const shm = fs.existsSync('/dev/shm') ? fs.mkdtempSync('/dev/shm/poms-disk-') : null;
const stat = (freeGb: number, totalGb = 500) => async () => ({ bavail: Math.round(freeGb * 1e9 / 4096), bsize: 4096, blocks: Math.round(totalGb * 1e9 / 4096) });
const snapshot = () => fs.readdirSync(data).map((f) => `${f}:${fs.statSync(path.join(data, f)).size}:${fs.statSync(path.join(data, f)).mtimeMs}`).join('|'); const before = snapshot();
delete process.env.POMS_LOW_SPACE_BYTES;

check('thresholds: low under max(5 GB, 5 %), critical under 2 GB; an override halves into the critical figure', lowThreshold(500e9) === 25e9 && lowThreshold(20e9) === 5e9 && criticalThreshold(500e9) === 2e9);
const same = await watchedVolumes(data, path.join(data, 'office_file_backup'), stat(100)); check('a backup folder on the SAME disk (the default) is not counted twice', same.length === 1 && same[0].id === 'data', same);
if (shm) {
  const two = await watchedVolumes(data, path.join(shm, 'backups-not-created-yet'), stat(100)); check('a backup folder on ANOTHER disk is watched as its own volume (even before the folder exists)', two.length === 2 && two[1].id === 'backups' && two[1].label.includes('النسخ'), two);
  const lowB = await watchedVolumes(data, path.join(shm, 'x'), async (p: string) => (p.startsWith('/dev/shm') ? stat(1.5)() : stat(400)())); check('only the backup disk is low: it is flagged critical, the data disk is fine', lowB[0].low === false && lowB[1].low === true && lowB[1].critical === true, lowB);
  const midB = await watchedVolumes(data, path.join(shm, 'x'), async (p: string) => (p.startsWith('/dev/shm') ? stat(10, 100)() : stat(400)())); check('10 GB of 100 GB is not low (above 5 GB and 5 %)', midB[1].low === false, midB[1]);
  const warnB = await watchedVolumes(data, path.join(shm, 'x'), async (p: string) => (p.startsWith('/dev/shm') ? stat(4, 50)() : stat(400)())); check('4 GB is low but not critical', warnB[1].low === true && warnB[1].critical === false, warnB[1]);
} else console.log('SKIP no /dev/shm on this machine: the two-disk cases were not run');
const lowData = await watchedVolumes(data, path.join(data, 'b'), stat(3)); check('the data disk at 3 GB is flagged low', lowData[0].low === true && lowData[0].critical === false);
process.env.POMS_LOW_SPACE_BYTES = '50000000000'; const ov = await watchedVolumes(data, path.join(data, 'b'), stat(40)); check('POMS_LOW_SPACE_BYTES overrides the threshold (40 GB free is low under a 50 GB limit)', ov[0].low === true && ov[0].critical === false); delete process.env.POMS_LOW_SPACE_BYTES;
check('an unreadable path simply yields no volume (no crash)', (await watchedVolumes('/nonexistent/zzz', '/nonexistent/yyy', async () => { throw new Error('boom'); })).length === 0);
const msg = describeLow({ id: 'backups', label: 'قرص النسخ الاحتياطية', free: 1.2e9, total: 500e9, low: true, critical: true });
check('the message states the figure and says nothing is deleted automatically (never offers or performs deletion)', /1\.2/.test(msg) && /لا يُحذف شيء تلقائيًا/.test(msg) && !/سيتم حذف|حذف النسخ/.test(msg), msg);
check('the watched folders are byte-for-byte unchanged (the watch only measures)', snapshot() === before && fs.readFileSync(path.join(data, 'backup-1.enc'), 'utf8') === 'synthetic backup bytes');
fs.rmSync(tmp, { recursive: true, force: true }); if (shm) fs.rmSync(shm, { recursive: true, force: true });
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
