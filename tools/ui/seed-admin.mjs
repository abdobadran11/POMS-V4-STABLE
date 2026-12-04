// usage: node tools/ui/seed-admin.mjs <poms_ui_* database> <trash items> <audit rows>
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const { insertAdminRows } = await import(new URL('./synth-sql.mjs', import.meta.url));
const [DB, T, A] = process.argv.slice(2); if (!/^poms_ui_[a-z0-9_]+$/.test(DB ?? '')) { console.error('database must be named poms_ui_*'); process.exit(2); }
const sec = Object.fromEntries(fs.readFileSync(path.join(os.homedir(), 'POMS-Dev/.dev-secrets'), 'utf8').split('\n').map((l) => l.replace(/^export\s+/, '').match(/^(\w+)=["']?(.*?)["']?$/)).filter(Boolean).map((m) => [m[1], m[2]]));
const db = new Client({ host: '127.0.0.1', port: Number(sec.DEV_PGPORT || 55433), user: sec.DEV_USER || 'poms_dev', password: sec.DEV_APP_PASSWORD, database: DB }); await db.connect();
await insertAdminRows(db, Number(T), Number(A)); console.log('seeded', DB, T, 'trash,', A, 'audit'); await db.end();
