// Where the backup key lives by default (no environment key): a per-user directory outside the office data folder, permissions 0700 / 0600, POMS_KEY_DIR honoured, and a SAFE fallback.
// Runs in-process with temporary folders (HOME, XDG_DATA_HOME, the office folder are all redirected: nothing touches the real home). node via tsx.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const results: boolean[] = []; const check = (n: string, c: boolean, d: unknown = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 400)}` : ''}`); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'poms-keydir-')); const home = path.join(tmp, 'home'); const office = path.join(tmp, 'office'); fs.mkdirSync(home); fs.mkdirSync(office);
process.env.HOME = home; process.env.OFFICE_STORAGE_DIR = office; for (const k of ['POMS_KEY_DIR', 'XDG_DATA_HOME', 'BACKUP_ENCRYPTION_KEY']) delete process.env[k];
const keys = await import('../../server/backupKeys.ts');
const mode = (f: string) => fs.statSync(f).mode & 0o777;
check('default key directory = ~/.local/share/poms/keys of the account running POMS', keys.keyDir() === path.join(home, '.local', 'share', 'poms', 'keys'), keys.keyDir());
const k1 = keys.activeKey(); const dir = keys.keyDir();
check('the first backup key is created there, directory 0700 and key file 0600, and it is OUTSIDE the office data folder (separated)', k1.source === 'key-dir' && k1.separated === true && mode(dir) === 0o700 && mode(k1.file!) === 0o600 && !path.resolve(k1.file!).startsWith(path.resolve(office)), [k1.source, mode(dir).toString(8), mode(k1.file!).toString(8)]);
check('nothing is written inside the office folder (no key, no legacy file)', !fs.existsSync(path.join(office, '.system_db', '.backup_key')) && !fs.existsSync(path.join(office, '.poms-keys')));
check('the same key is reused (one key file, same id) on the next call', keys.activeKey().id === k1.id && fs.readdirSync(dir).length === 1);
process.env.XDG_DATA_HOME = path.join(tmp, 'xdg'); check('XDG_DATA_HOME is honoured', keys.keyDir() === path.join(tmp, 'xdg', 'poms', 'keys'));
process.env.POMS_KEY_DIR = path.join(tmp, 'explicit'); const k2 = keys.activeKey(); check('POMS_KEY_DIR wins over the default (and a new key is created there)', keys.keyDir() === path.join(tmp, 'explicit') && k2.id !== k1.id && mode(k2.file!) === 0o600 && mode(path.join(tmp, 'explicit')) === 0o700);
// a key directory inside the office folder is not "separated"
process.env.POMS_KEY_DIR = path.join(office, 'keys-inside'); const k3 = keys.activeKey(); check('a key directory placed INSIDE the office folder is reported as NOT separated', k3.separated === false, k3);
// an unusable key directory (a file in the way) falls back to the legacy location instead of losing the backup, and says so
const blocker = path.join(tmp, 'blocker'); fs.writeFileSync(blocker, 'x'); process.env.POMS_KEY_DIR = path.join(blocker, 'sub');
const k4 = keys.activeKey(); check('an unusable key directory falls back to the legacy location (the backup is not lost) and is reported as NOT separated', k4.source === 'legacy-file' && k4.separated === false && fs.existsSync(path.join(office, '.system_db', '.backup_key')), [k4.source, k4.separated]);
fs.rmSync(tmp, { recursive: true, force: true });
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
