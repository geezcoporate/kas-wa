import 'dotenv/config';
import { eq, isNull } from 'drizzle-orm';
import { normalizePhoneNumber } from '../config/env.ts';
import { db, sqlite, transactions, users } from '../db/index.ts';
import { getRuntimeSettings } from '../db/repository.ts';
import { hashPassword, normalizeEmail } from '../services/authService.ts';

function readArg(flag: string): string {
  const prefix = `--${flag}=`;
  const found = process.argv.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length).trim() : '';
}

function upsertVerifiedUser(params: {
  name: string;
  email: string;
  password: string;
  role: 'SUPERADMIN' | 'USER';
  whatsappPhone: string;
}) {
  const email = normalizeEmail(params.email);
  const now = new Date().toISOString();
  const passwordHash = hashPassword(params.password);
  const existing = db.select().from(users).where(eq(users.email, email)).get();

  if (existing) {
    return db
      .update(users)
      .set({
        name: params.name,
        passwordHash,
        role: params.role,
        whatsappPhone: params.whatsappPhone || existing.whatsappPhone,
        emailVerified: true,
        adminApproved: true,
        updatedAt: now,
      })
      .where(eq(users.id, existing.id))
      .returning()
      .get();
  }

  return db
    .insert(users)
    .values({
      name: params.name,
      email,
      passwordHash,
      role: params.role,
      whatsappPhone: params.whatsappPhone,
      emailVerified: true,
      adminApproved: true,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();
}

function main() {
  const userName = readArg('user-name') || process.env.MIGRATE_USER_NAME || '';
  const userEmail = readArg('user-email') || process.env.MIGRATE_USER_EMAIL || '';
  const userPassword = readArg('user-password') || process.env.MIGRATE_USER_PASSWORD || '';
  let userPhone = normalizePhoneNumber(
    readArg('user-phone') || process.env.MIGRATE_USER_PHONE || ''
  );

  const adminName = readArg('admin-name') || process.env.SUPERADMIN_NAME || 'Superadmin KasWA';
  const adminEmail = readArg('admin-email') || process.env.SUPERADMIN_EMAIL || '';
  const adminPassword = readArg('admin-password') || process.env.SUPERADMIN_PASSWORD || '';

  if (!userEmail && !adminEmail) {
    console.error(
      'Penggunaan:\n  npm run migrate:users -- --user-name="Nama" --user-email="email@domain.com" --user-password="password" [--user-phone="628xxx"] [--admin-email="admin@domain.com" --admin-password="password"]'
    );
    process.exit(1);
  }

  // Detect primary existing phone from transactions or whitelist when --user-phone is not explicitly provided
  if (userEmail && !userPhone) {
    const existingPhoneRow = sqlite
      .prepare(
        'SELECT user_phone, COUNT(*) as cnt FROM transactions GROUP BY user_phone ORDER BY cnt DESC LIMIT 1'
      )
      .get() as { user_phone?: string } | undefined;

    if (existingPhoneRow?.user_phone) {
      userPhone = normalizePhoneNumber(existingPhoneRow.user_phone);
    } else {
      const settings = getRuntimeSettings();
      userPhone = settings.allowedNumbers[0] || '6285156020662';
    }
  }

  if (userEmail) {
    if (!userName || !userPassword) {
      console.error('Error: --user-name dan --user-password wajib diisi saat membuat/migrasi user.');
      process.exit(1);
    }

    const migratedUser = upsertVerifiedUser({
      name: userName,
      email: userEmail,
      password: userPassword,
      role: 'USER',
      whatsappPhone: userPhone,
    });

    // Assign all unassigned existing transactions to this user (and unify user_phone if needed)
    const unassigned = db
      .select({ id: transactions.id })
      .from(transactions)
      .where(isNull(transactions.userId))
      .all();

    if (unassigned.length > 0) {
      db.update(transactions)
        .set({
          userId: migratedUser.id,
          userPhone: migratedUser.whatsappPhone,
        })
        .where(isNull(transactions.userId))
        .run();
    }

    console.log(
      `[OK] User "${migratedUser.name}" (${migratedUser.email}, WA: ${migratedUser.whatsappPhone}) siap (terverifikasi). Transaksi lama yang dipindahkan: ${unassigned.length}.`
    );
  }

  if (adminEmail) {
    if (!adminPassword) {
      console.error('Error: --admin-password atau SUPERADMIN_PASSWORD wajib diisi.');
      process.exit(1);
    }

    const admin = upsertVerifiedUser({
      name: adminName,
      email: adminEmail,
      password: adminPassword,
      role: 'SUPERADMIN',
      whatsappPhone: '',
    });

    console.log(
      `[OK] Superadmin "${admin.name}" (${admin.email}) siap (terverifikasi).`
    );
  }
}

main();
