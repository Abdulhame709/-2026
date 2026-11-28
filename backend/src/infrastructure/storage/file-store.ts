import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Pool } from 'pg';

/**
 * مخزن ملفات موحّد (كشوفات/شعار/نسخ احتياطية) بوجهين:
 *   - القرص: الافتراضي في التطوير والاختبار (سلوث المحلي كما كان).
 *   - قاعدة البيانات: للاستضافة السحابية حيث القرص غير دائم (Leapcell/Render/…).
 * الاختيار بمتغيّر FILE_STORAGE=db، وجذر القرص بـSTORAGE_DIR (مثلاً /tmp/storage).
 */

export type FileKind = 'upload' | 'backup';

export interface StoredFileInfo {
  name: string;
  sha256: string;
  sizeBytes: number;
  /** وقت الإنشاء (قاعدة البيانات) أو آخر تعديل (القرص) — ISO */
  createdAt: string;
}

export interface FileStore {
  readonly kind: FileKind;
  /** المسار المنطقي الذي يُسجَّل في source_files.stored_path */
  location(name: string): string;
  put(name: string, data: Buffer, sha256: string): Promise<void>;
  get(name: string): Promise<Buffer | null>;
  list(): Promise<StoredFileInfo[]>;
  remove(name: string): Promise<void>;
}

export const digest = (data: Buffer): string => createHash('sha256').update(data).digest('hex');

const ENOENT = 'ENOENT';

function storageRoot(): string {
  return path.resolve(process.env.STORAGE_DIR?.trim() || 'storage');
}

/** تخزين على القرص المحلي — سلوك ما قبل السحابة حرفياً */
export class DiskFileStore implements FileStore {
  private readonly dir: string;

  constructor(readonly kind: FileKind, dir?: string) {
    this.dir = path.resolve(dir ?? path.join(storageRoot(), kind === 'backup' ? 'backups' : 'uploads'));
  }

  location(name: string): string {
    return path.join(this.dir, name);
  }

  async put(name: string, data: Buffer, _sha256: string): Promise<void> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    await writeFile(this.location(name), data, { flag: 'wx', mode: 0o600 });
  }

  async get(name: string): Promise<Buffer | null> {
    try {
      return await readFile(this.location(name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === ENOENT) return null;
      throw error;
    }
  }

  async list(): Promise<StoredFileInfo[]> {
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const entries = await readdir(this.dir, { withFileTypes: true });
    const out: StoredFileInfo[] = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const full = this.location(entry.name);
      const info = await stat(full);
      const data = await readFile(full);
      out.push({ name: entry.name, sha256: digest(data), sizeBytes: info.size, createdAt: info.mtime.toISOString() });
    }
    return out;
  }

  async remove(name: string): Promise<void> {
    await unlink(this.location(name)).catch(() => undefined);
  }
}

/** تخزين داخل قاعدة البيانات — يبقى بعد إعادة تشغيل الخادم واستبدال الحاوية */
export class DbFileStore implements FileStore {
  constructor(readonly kind: FileKind, private readonly pool: Pool) {}

  location(name: string): string {
    return name;
  }

  async put(name: string, data: Buffer, sha256: string): Promise<void> {
    await this.pool.query(
      `INSERT INTO file_blobs (name, kind, content, sha256, size_bytes)
       VALUES ($1, $2, $3, $4, $5)`,
      [name, this.kind, data, sha256, data.length],
    );
  }

  async get(name: string): Promise<Buffer | null> {
    const { rows } = await this.pool.query<{ content: Buffer }>(
      'SELECT content FROM file_blobs WHERE name = $1 AND kind = $2',
      [name, this.kind],
    );
    return rows[0]?.content ?? null;
  }

  async list(): Promise<StoredFileInfo[]> {
    const { rows } = await this.pool.query<{
      name: string; sha256: string; size_bytes: number; created_at: Date;
    }>(
      'SELECT name, sha256, size_bytes, created_at FROM file_blobs WHERE kind = $1 ORDER BY created_at DESC',
      [this.kind],
    );
    return rows.map((row) => ({
      name: row.name,
      sha256: row.sha256,
      sizeBytes: row.size_bytes,
      createdAt: row.created_at.toISOString(),
    }));
  }

  async remove(name: string): Promise<void> {
    await this.pool.query('DELETE FROM file_blobs WHERE name = $1 AND kind = $2', [name, this.kind]);
  }
}

export const fileStorageMode = (): 'disk' | 'db' =>
  process.env.FILE_STORAGE?.trim().toLowerCase() === 'db' ? 'db' : 'disk';

/** مصنع واحد يقرأ الإعداد من البيئة — يستخدمه التجميع في server.ts */
export function createFileStore(pool: Pool, kind: FileKind, dir?: string): FileStore {
  return fileStorageMode() === 'db' ? new DbFileStore(kind, pool) : new DiskFileStore(kind, dir);
}

/** يقبل مخزناً جاهزاً أو مساراً نصياً (اختبارات قديمة) */
export function asFileStore(kind: FileKind, value: FileStore | string | undefined, dir?: string): FileStore {
  if (value && typeof value !== 'string') return value;
  return new DiskFileStore(kind, value ?? dir);
}
