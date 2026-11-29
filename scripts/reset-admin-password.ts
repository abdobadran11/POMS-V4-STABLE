import 'dotenv/config';
import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import { accountRecoveryKeys, employees } from '../src/db/schema.ts';
import { appendAuditPg, revokeAllUserSessionsPg } from '../server/pgStore.ts';
import { hashPassword } from '../server/storage.ts';

// Emergency reset for a super admin who lost both the password and the recovery key.
// Runs only on the server machine (it reads the database credentials from the local config file):
//   node reset-admin-password.js            -> resets the only super admin, or lists them if there are several
//   node reset-admin-password.js <username> -> resets that super admin
// Prints a one-time temporary password; the admin should change it right after logging in.

function generateTemporaryPassword(): string {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(12);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

async function main() {
  const requested = (process.argv[2] || '').trim().toLowerCase();
  const admins = await db
    .select()
    .from(employees)
    .where(and(eq(employees.role, 'super_admin'), eq(employees.status, 'active')));

  if (admins.length === 0) {
    console.error('No active system administrator account exists. Open POMS in the browser to create one.');
    process.exitCode = 2;
    return;
  }

  let target = requested ? admins.find((a) => a.username === requested) : admins.length === 1 ? admins[0] : undefined;
  if (!target) {
    if (requested) console.error(`No active system administrator with username "${requested}".`);
    console.error('Active system administrators:');
    for (const a of admins) console.error(`  - ${a.username}  (${a.fullName})`);
    console.error('Run again with the username to reset, e.g.: reset-admin-password <username>');
    process.exitCode = 3;
    return;
  }

  const temporaryPassword = generateTemporaryPassword();
  await db
    .update(employees)
    .set({
      passwordHash: hashPassword(temporaryPassword),
      failedLoginAttempts: 0,
      lockedUntil: null,
      version: target.version + 1,
      updatedAt: new Date(),
    })
    .where(eq(employees.id, target.id));
  await db.delete(accountRecoveryKeys).where(eq(accountRecoveryKeys.employeeUid, target.uid));
  await revokeAllUserSessionsPg(target.uid);
  await appendAuditPg({
    actorUid: target.uid,
    actorUsername: target.username,
    actorName: target.fullName,
    action: 'إعادة تعيين طارئة لكلمة مرور المدير من جهاز السيرفر',
    module: 'security',
    targetType: 'employee',
    targetId: target.uid,
    details: `@${target.username} (كلمة مرور مؤقتة، إلغاء مفتاح الاسترداد وإنهاء كل الجلسات)`,
    ipAddress: 'server-console',
    userAgent: 'reset-admin-password',
  });

  console.log('');
  console.log(`Password reset for administrator: ${target.username} (${target.fullName})`);
  console.log(`Temporary password: ${temporaryPassword}`);
  console.log('');
  console.log('Log in with it now, then change the password and create a new recovery key from Settings.');
}

main()
  .catch((err) => {
    const cause = err instanceof Error && err.cause instanceof Error ? ` (${err.cause.message})` : '';
    console.error('Reset failed:', err instanceof Error ? err.message.split('\n')[0] + cause : err);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
