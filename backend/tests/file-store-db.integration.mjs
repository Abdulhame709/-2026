import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import pg from 'pg';
import { BackupService } from '../dist/application/backup.service.js';
import {
  createFileStore,
  DbFileStore,
  digest,
} from '../dist/infrastructure/storage/file-store.js';

/**
 * المسار الإنتاجي للاستضافة السحابية: الملفات في قاعدة البيانات لا على القرص.
 * يتحقق من CRUD المخزن، ثم دورة نسخة/استرجاع كاملة في وضع FILE_STORAGE=db.
 */
const databaseName = `reconciliation_store_test_${randomBytes(6).toString('hex')}`;
const connection = { host: '127.0.0.1', port: 5432, user: 'postgres', password: process.env.PGPASSWORD };
const admin = new pg.Client({ ...connection, database: 'postgres' });
const previousKey = process.env.BACKUP_ENCRYPTION_KEY;
const previousMode = process.env.FILE_STORAGE;
let pool;
let created = false;

try {
  if (!process.env.PGPASSWORD) throw new Error('اضبط PGPASSWORD محلياً قبل الاختبار؛ لا تستخدم قاعدة العمل');
  await admin.connect();
  await admin.query(`CREATE DATABASE "${databaseName}"`);
  created = true;
  pool = new pg.Pool({ ...connection, database: databaseName });
  const migrations = join(process.cwd(), 'src', 'infrastructure', 'db', 'migrations');
  for (const name of (await readdir(migrations)).filter((file) => file.endsWith('.sql')).sort()) {
    await pool.query((await readFile(join(migrations, name))).toString('utf8'));
  }

  process.env.FILE_STORAGE = 'db';
  process.env.BACKUP_ENCRYPTION_KEY = randomBytes(32).toString('hex');

  // ===== 1) المخزن نفسه =====
  const uploads = createFileStore(pool, 'upload');
  const backups = createFileStore(pool, 'backup');
  assert.ok(uploads instanceof DbFileStore, 'FILE_STORAGE=db يجب أن يختار مخزن قاعدة البيانات');

  const logo = Buffer.from('synthetic-logo-bytes');
  const invoice = Buffer.from('synthetic statement bytes');
  await uploads.put('logo-1.png', logo, digest(logo));
  await uploads.put('synthetic-invoice.pdf', invoice, digest(invoice));
  assert.deepEqual(await uploads.get('logo-1.png'), logo);
  assert.deepEqual(await uploads.get('synthetic-invoice.pdf'), invoice);
  assert.equal(await uploads.get('missing.pdf'), null);
  assert.equal(uploads.location('synthetic-invoice.pdf'), 'synthetic-invoice.pdf');

  const listed = await uploads.list();
  assert.equal(listed.length, 2);
  assert.deepEqual(
    listed.map((f) => f.name).sort(),
    ['logo-1.png', 'synthetic-invoice.pdf'],
  );
  assert.equal(listed.find((f) => f.name === 'logo-1.png').sha256, digest(logo));
  assert.equal(listed.find((f) => f.name === 'logo-1.png').sizeBytes, logo.length);

  // لا تسريب بين الأنواع: نسخة لا تظهر ضمن ملفات الرفع
  await backups.put('backup-x.enc', Buffer.from('enc'), digest(Buffer.from('enc')));
  assert.equal((await uploads.list()).length, 2);
  assert.equal((await backups.list()).length, 1);
  await backups.remove('backup-x.enc');

  // ===== 2) نسخة احتياطية كاملة في قاعدة البيانات =====
  await pool.query(
    "INSERT INTO settings (key, value) VALUES ('company', $1::jsonb), ('probe', '{\"n\":1}'::jsonb)",
    [JSON.stringify({ nameAr: 'شركة اختبار', logoFileName: 'logo-1.png' })],
  );
  await pool.query(
    "INSERT INTO users (username, password_hash, full_name, role, is_active) VALUES ('store_test','synthetic-only','Synthetic','admin',false)",
  );
  await pool.query(
    `INSERT INTO source_files (original_name, stored_path, sha256, uploaded_by)
     SELECT 'synthetic-invoice.pdf', 'synthetic-invoice.pdf', $1, id FROM users WHERE username='store_test'`,
    [digest(invoice)],
  );

  const service = new BackupService(pool, { write: async () => {} }, backups, uploads);
  const info = await service.create({ id: 1, username: 'store_test' }, null);
  assert.equal(info.fileCount, 2, 'النسخة يجب أن تضم ملفَي الرفع (ومنها الشعار)');
  assert.ok(info.sizeBytes > 0);

  const listedBackups = await service.list();
  assert.equal(listedBackups.length, 1);
  assert.equal(listedBackups[0].name, info.name);
  assert.equal(listedBackups[0].readable, true);
  assert.equal(listedBackups[0].fileCount, 2);

  const downloaded = await service.read(info.name);
  assert.ok(downloaded.length > 0, 'تنزيل النسخة يعمل بلا قرص');

  // تغيير البيانات ثم استرجاعها من النسخة
  await pool.query("UPDATE settings SET value = '{\"n\":2}'::jsonb WHERE key = 'probe'");
  await service.restore(info.name, { id: 1, username: 'store_test' }, null);
  const probe = await pool.query("SELECT value FROM settings WHERE key = 'probe'");
  assert.equal(probe.rows[0].value.n, 1, 'الاسترجاع يعيد القيم المحفوظة');

  // الاسترجاع ينسخ الملفات بأسماء جديدة داخل المخزن نفسه
  const afterRestore = await uploads.list();
  assert.equal(afterRestore.length, 4, 'ملفان أصليان + ملفان مسترجعان');
  const source = await pool.query('SELECT stored_path, sha256 FROM source_files');
  assert.equal(source.rows[0].sha256, digest(invoice));
  const restored = await uploads.get(source.rows[0].stored_path);
  assert.deepEqual(restored, invoice, 'المسار المسجَّل بعد الاسترجاع يقرأ المحتوى الصحيح');
  const company = await pool.query("SELECT value FROM settings WHERE key = 'company'");
  assert.ok(await uploads.get(company.rows[0].value.logoFileName), 'الشعار المسترجع موجود في المخزن');

  // الحذف
  await service.deleteBackup(info.name, { id: 1, username: 'store_test' }, null);
  assert.deepEqual(await service.list(), []);
  await uploads.remove('logo-1.png');
  assert.equal(await uploads.get('logo-1.png'), null);

  console.log('PASS: database-backed file store (CRUD) and full backup/restore cycle without disk');
} finally {
  if (previousKey === undefined) delete process.env.BACKUP_ENCRYPTION_KEY;
  else process.env.BACKUP_ENCRYPTION_KEY = previousKey;
  if (previousMode === undefined) delete process.env.FILE_STORAGE;
  else process.env.FILE_STORAGE = previousMode;
  if (pool) await pool.end().catch(() => undefined);
  if (created) await admin.query(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`).catch(() => undefined);
  await admin.end().catch(() => undefined);
}
