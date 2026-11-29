import 'dotenv/config';
import path from 'node:path';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { db, pool } from '../src/db/index.ts';

// Applies drizzle/*.sql in journal order; already-applied entries are tracked in drizzle.__drizzle_migrations.
async function main() {
  const migrationsFolder = path.resolve(process.env.POMS_MIGRATIONS_DIR || path.join(process.cwd(), 'drizzle'));
  console.log(`[POMS] Applying database migrations from ${migrationsFolder}`);
  await migrate(db, { migrationsFolder });
  console.log('[POMS] Database schema is up to date.');
}

main()
  .catch((err) => {
    console.error('[POMS] Migration failed:', err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
