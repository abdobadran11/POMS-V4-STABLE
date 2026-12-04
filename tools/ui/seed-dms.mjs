// usage: node tools/ui/seed-dms.mjs <poms_ui_* database> <documents>   — adds synthetic smart-archive index rows to a UI preview database (never poms_dev / live)
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const require = createRequire(new URL('../../package.json', import.meta.url)); const { Client } = require('pg');
const { insertDms } = await import(new URL('./synth-sql.mjs', import.meta.url));
const [DB, N] = process.argv.slice(2); if (!/^poms_ui_[a-z0-9_]+$/.test(DB ?? '')) { console.error('database must be named poms_ui_*'); process.exit(2); }
const sec = Object.fromEntries(fs.readFileSync(path.join(os.homedir(), 'POMS-Dev/.dev-secrets'), 'utf8').split('\n').map((l) => l.replace(/^export\s+/, '').match(/^(\w+)=["']?(.*?)["']?$/)).filter(Boolean).map((m) => [m[1], m[2]]));
const db = new Client({ host: '127.0.0.1', port: Number(sec.DEV_PGPORT || 55433), user: sec.DEV_USER || 'poms_dev', password: sec.DEV_APP_PASSWORD, database: DB }); await db.connect();
console.log('added', await insertDms(db, Number(N)), 'documents to', DB); await db.end();
