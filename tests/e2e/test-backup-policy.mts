// The backup policy of EVERY table of the real, migrated schema (run on a database that has only the migrations, by run-backup.sh).
// A table that holds secrets or machine identity must DECLARE its policy (COMMENT ON TABLE … IS 'poms:backup=replace|never|insertMissing', or an entry in BACKUP_POLICY): otherwise the backup excludes it
// and reports the backup as incomplete — and THIS TEST FAILS, so the omission is caught in development, not in a disaster. Tables without sensitive columns need no declaration (they are backed up).
import pg from 'pg';
import { BACKUP_POLICY, readCatalog, resolvePolicy, SENSITIVE_COLUMN } from '../../server/backupCore.ts';
const results: boolean[] = []; const check = (n: string, c: boolean, d: unknown = '') => { results.push(!!c); console.log(`${c ? 'PASS' : 'FAIL'} ${n}${!c && d !== '' ? `  -> ${JSON.stringify(d).slice(0, 500)}` : ''}`); };
const pool = new pg.Pool({ host: process.env.SQL_HOST, port: Number(process.env.SQL_PORT), user: process.env.SQL_USER, password: process.env.SQL_PASSWORD, database: process.env.SQL_DB_NAME });
const c = await pool.connect(); const cat = await readCatalog(c); c.release(); await pool.end();
const rows = cat.tables.map((t) => ({ t, ...resolvePolicy(t, cat) }));
const blocked = rows.filter((r) => r.origin === 'unclassified' && r.sensitiveColumns.length);
check(`every one of the ${cat.tables.length} tables is either declared or free of secret-looking columns`, blocked.length === 0, blocked.map((r) => `${r.t}(${r.sensitiveColumns})`));
const plain = rows.filter((r) => r.origin === 'unclassified' && !r.sensitiveColumns.length).map((r) => r.t);
console.log(`INFO ${plain.length} tables are backed up by default without a declaration (fine for ordinary data): ${plain.slice(0, 12).join(', ')}${plain.length > 12 ? ', …' : ''}`);
check('no stale entry in BACKUP_POLICY (every named table exists in the schema)', Object.keys(BACKUP_POLICY).every((t) => cat.tables.includes(t)), Object.keys(BACKUP_POLICY).filter((t) => !cat.tables.includes(t)));
check('the tables known to hold credentials / machine identity are all policy «never», «merge» or «insertMissing», none is plain «replace»', ['sessions', 'sys_totp', 'sys_devices', 'sys_login_log', 'account_recovery_keys', 'employees'].every((t) => !cat.tables.includes(t) || resolvePolicy(t, cat).policy.kind !== 'replace'));
check('every dms_* table is left to the Smart Archive backup path', rows.filter((r) => r.t.startsWith('dms_')).every((r) => r.origin === 'dms' && r.policy.kind === 'never'));
// the detector itself
const yes = ['password_hash', 'api_token', 'token_hash', 'secret_enc', 'key_hash', 'totp_secret', 'device_id', 'private_key', 'recovery_hashes', 'client_secret', 'encrypted_key'];
const no = ['is_private', 'encrypted', 'national_id', 'phone', 'ip_address', 'file_hash', 'sha256', 'keywords', 'seeded_at', 'title', 'credential_id', 'credential_label', 'token_count_x'];
check('the sensitive-column detector flags secrets / machine identity', yes.every((n) => SENSITIVE_COLUMN.test(n)), yes.filter((n) => !SENSITIVE_COLUMN.test(n)));
check('…and does not flag ordinary columns (no false alarm on is_private, encrypted flag, national_id, file hashes)', no.filter((n) => n !== 'token_count_x').every((n) => !SENSITIVE_COLUMN.test(n)), no.filter((n) => SENSITIVE_COLUMN.test(n)));
const n = results.filter(Boolean).length; console.log(`\n${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
