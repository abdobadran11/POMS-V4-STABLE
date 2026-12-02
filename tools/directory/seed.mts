// Idempotent seed/update of the directory from a dataset JSON ({regions:[...], orgs:[...]}) through the SAME engine as the UI import (conflicts are kept for review, nothing is overwritten or deleted).
// Dev database only unless the caller sets SQL_* explicitly.   Usage: tools/directory/seed.sh [dataset.json]
import fs from 'node:fs';
import { applyImport } from '../../server/directory/importer.ts';
import { q } from '../../server/dms/store.ts';
const file = process.argv[2] ?? 'data/directory/hawamdeya-abunomros.json'; const j = JSON.parse(fs.readFileSync(file, 'utf8'));
const s = await applyImport(j.orgs, { uid: 'seed', fileName: file.split('/').pop(), format: 'json' }, j.regions);
console.log(JSON.stringify({ batch: s.batchId, created: s.created, updated: s.updated, conflicts: s.conflicts, unchanged: s.unchanged, duplicates: s.duplicates, errors: s.errors }));
for (const r of s.results.filter((x) => x.action === 'error' || x.action === 'duplicate_in_file')) console.log(`ROW ${r.index + 1} ${r.name}: ${r.message}`);
const [t] = await q<any>('SELECT count(*)::int n FROM dir_orgs'); console.log('organisations in directory:', t.n); process.exit(s.errors ? 1 : 0);
