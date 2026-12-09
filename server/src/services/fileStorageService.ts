import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { pool } from '../db';

export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_IMAGE_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB

/**
 * MySQL BLOB mirroring is opt-in (`ENABLE_DB_FILE_BACKUP=true`).
 * Default is filesystem-only persistence (`/private/uploads` on GoDaddy).
 */
export function isDbFileBackupEnabled(): boolean {
  return process.env.ENABLE_DB_FILE_BACKUP === 'true';
}

function isWritableDir(dirPath: string): boolean {
  try {
    if (!fs.existsSync(dirPath)) return false;
    fs.accessSync(dirPath, fs.constants.R_OK | fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

const MIME_EXTENSION_MAP: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp'
};

/**
 * Resolves the stable `server/` root directory regardless of whether the server
 * was launched via `tsx src/...`, `node dist/src/...`, or from the repo root.
 */
function resolveServerRootDir(): string {
  let dir = __dirname;
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(dir, 'package.json'))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

/**
 * Ensures canonical uploads directory exists:
 * 1. Explicit `UPLOADS_DIR` env var
 * 2. GoDaddy / Linux container persistent `/private/uploads` if `/private` mount exists
 * 3. Stable `server/uploads` fallback
 */
export function getUploadsRootDir(): string {
  const configured = process.env.UPLOADS_DIR?.trim();
  let root: string;
  if (configured) {
    root = path.resolve(configured);
  } else if (process.platform !== 'win32' && isWritableDir('/private')) {
    root = '/private/uploads';
  } else {
    root = path.join(resolveServerRootDir(), 'uploads');
  }
  if (!fs.existsSync(root)) {
    fs.mkdirSync(root, { recursive: true });
  }
  return root;
}

/**
 * Returns all candidate upload directories so static serving finds files even if
 * older uploads live under `/private/uploads`, `server/uploads/`, or repo-root `uploads/`.
 */
export function getCandidateUploadsDirs(): string[] {
  const serverRoot = resolveServerRootDir();
  const candidates = [
    getUploadsRootDir(),
    ...(process.platform !== 'win32' ? ['/private/uploads'] : []),
    path.join(serverRoot, 'uploads'),
    path.resolve(serverRoot, '..', 'uploads'),
    path.join(process.cwd(), 'uploads'),
    path.resolve(process.cwd(), 'server', 'uploads'),
    path.resolve(process.cwd(), '..', 'uploads'),
  ];
  const unique: string[] = [];
  const seenLower = new Set<string>();
  for (const dir of candidates) {
    const resolved = path.resolve(dir);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    if (!seenLower.has(key) && fs.existsSync(resolved)) {
      seenLower.add(key);
      unique.push(resolved);
    }
  }
  return unique;
}

export interface SaveImageResult {
  urlPath: string;
  fileSize: number;
  mimeType: string;
  fileName: string;
}

/**
 * Saves a base64 DataURL or raw base64 image string to disk under /uploads/{category}/{subId}/.
 * Returns the web-accessible relative URL path (e.g. /uploads/dental-images/patient_123/img.jpg).
 */
export async function saveImageToDisk(
  payload: string,
  category: 'dental-images' | 'patient-photos',
  subId: string,
  preferredFileName?: string
): Promise<SaveImageResult> {
  // If already a relative uploaded URL path or external URL, return as-is
  if (!payload || payload.startsWith('/uploads/') || payload.startsWith('http://') || payload.startsWith('https://')) {
    return {
      urlPath: payload,
      fileSize: 0,
      mimeType: 'image/jpeg',
      fileName: preferredFileName || 'image'
    };
  }

  let mimeType = 'image/jpeg';
  let base64Data = payload;

  const dataUriMatch = payload.match(/^data:([^;]+);base64,(.*)$/s);
  if (dataUriMatch) {
    mimeType = dataUriMatch[1].toLowerCase();
    base64Data = dataUriMatch[2];
  }

  // Validate MIME type
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(mimeType as any)) {
    throw new Error(`Unsupported image format: ${mimeType}. Only JPEG, PNG, and WEBP are supported.`);
  }

  const buffer = Buffer.from(base64Data, 'base64');

  // Validate size
  if (buffer.length > MAX_IMAGE_SIZE_BYTES) {
    throw new Error(`File size (${(buffer.length / (1024 * 1024)).toFixed(2)} MB) exceeds maximum allowed limit of 2 MB.`);
  }

  const ext = MIME_EXTENSION_MAP[mimeType] || '.jpg';
  const cleanSubId = subId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const targetDir = path.join(getUploadsRootDir(), category, cleanSubId);

  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  const timestamp = Date.now();
  const randomSuffix = crypto.randomBytes(4).toString('hex');
  const sanitizedBase = preferredFileName
    ? preferredFileName.replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40)
    : 'image';
  const finalFileName = `${sanitizedBase}_${timestamp}_${randomSuffix}${ext}`;
  const absoluteFilePath = path.join(targetDir, finalFileName);

  fs.writeFileSync(absoluteFilePath, buffer);

  const relativeUrlPath = `/uploads/${category}/${cleanSubId}/${finalFileName}`;

  if (isDbFileBackupEnabled()) {
    try {
      await pool.query(
        `INSERT INTO \`StoredFile\` (\`urlPath\`, \`mimeType\`, \`fileSize\`, \`data\`)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE \`mimeType\` = VALUES(\`mimeType\`), \`fileSize\` = VALUES(\`fileSize\`), \`data\` = VALUES(\`data\`)`,
        [relativeUrlPath, mimeType, buffer.length, buffer]
      );
    } catch (err: any) {
      console.warn(`[FileStorage] DB backup write notice for ${relativeUrlPath}:`, err?.message || err);
    }
  }

  return {
    urlPath: relativeUrlPath,
    fileSize: buffer.length,
    mimeType,
    fileName: finalFileName
  };
}

/**
 * Retrieves an uploaded file from MySQL fallback storage if missing on disk,
 * and re-hydrates it onto the active uploads disk directory.
 */
export async function getStoredFileFromDb(urlPath: string): Promise<{ mimeType: string; data: Buffer } | null> {
  if (!isDbFileBackupEnabled() || !urlPath || !urlPath.startsWith('/uploads/')) return null;
  try {
    const rows: any = await pool.query(
      `SELECT \`mimeType\`, \`data\` FROM \`StoredFile\` WHERE \`urlPath\` = ? LIMIT 1`,
      [urlPath]
    );
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row || !row.data) return null;

    const buffer = Buffer.isBuffer(row.data) ? row.data : Buffer.from(row.data);
    const mimeType = String(row.mimeType || 'image/jpeg');

    // Re-cache back onto disk non-blockingly so subsequent requests hit static middleware
    try {
      const relativePart = urlPath.replace(/^\/uploads\/?/, '');
      const uploadsRoot = getUploadsRootDir();
      const target = path.normalize(path.join(uploadsRoot, relativePart));
      if (target.startsWith(uploadsRoot) && !fs.existsSync(target)) {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, buffer);
      }
    } catch {
      // Non-blocking cache restore
    }

    return { mimeType, data: buffer };
  } catch {
    return null;
  }
}

/**
 * Checks whether a relative `/uploads/...` URL exists on disk in any candidate uploads folder.
 */
export function storedUploadExistsOnDisk(
  urlPath?: string | null,
  candidateDirs: string[] = getCandidateUploadsDirs()
): boolean {
  if (!urlPath || !urlPath.startsWith('/uploads/')) {
    return true;
  }
  const relativePart = urlPath.replace(/^\/uploads\/?/, '').split('?')[0];
  if (!relativePart || relativePart.includes('..')) {
    return false;
  }
  for (const uploadsRoot of candidateDirs) {
    const absoluteTarget = path.normalize(path.join(uploadsRoot, relativePart));
    if (!absoluteTarget.startsWith(uploadsRoot)) continue;
    if (fs.existsSync(absoluteTarget)) {
      return true;
    }
  }
  return false;
}

/**
 * Strips missing `/uploads/...` URLs from outgoing GET JSON payloads without touching the DB,
 * preventing browser 404 console spam while leaving DB records intact.
 */
export function stripMissingUploadUrlsInPayload(payload: unknown): void {
  if (!payload || typeof payload !== 'object') return;
  const candidateDirs = getCandidateUploadsDirs();
  const existsCache = new Map<string, boolean>();
  const visited = new WeakSet<object>();

  const checkUrl = (url: string): boolean => {
    const cached = existsCache.get(url);
    if (cached !== undefined) return cached;
    const exists = storedUploadExistsOnDisk(url, candidateDirs);
    existsCache.set(url, exists);
    return exists;
  };

  const walk = (node: unknown) => {
    if (!node || typeof node !== 'object') return;
    if (visited.has(node)) return;
    visited.add(node);

    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }

    const proto = Object.getPrototypeOf(node);
    if (proto !== Object.prototype && proto !== null) return;

    const record = node as Record<string, unknown>;
    if (typeof record.photoUrl === 'string' && record.photoUrl.startsWith('/uploads/')) {
      if (!checkUrl(record.photoUrl)) {
        record.photoUrl = null;
      }
    }
    if (typeof record.imageUrl === 'string' && record.imageUrl.startsWith('/uploads/')) {
      if (!checkUrl(record.imageUrl)) {
        record.imageUrl = '';
      }
    }

    for (const val of Object.values(record)) {
      walk(val);
    }
  };

  walk(payload);
}

/**
 * Copies any existing image files from legacy upload folders (e.g. `App/uploads` or `server/uploads`)
 * into the active persistent uploads root (`/private/uploads` on GoDaddy) without overwriting existing files.
 */
export function syncLegacyUploadsToPrivateStorage(): number {
  const primaryRoot = path.resolve(getUploadsRootDir());
  const primaryKey = process.platform === 'win32' ? primaryRoot.toLowerCase() : primaryRoot;
  const allowedExts = new Set(['.jpg', '.jpeg', '.png', '.webp']);
  let copiedCount = 0;

  for (const candidateDir of getCandidateUploadsDirs()) {
    const resolvedCandidate = path.resolve(candidateDir);
    const candidateKey = process.platform === 'win32' ? resolvedCandidate.toLowerCase() : resolvedCandidate;
    if (candidateKey === primaryKey) continue;

    const walkAndCopy = (dir: string) => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const fullSrc = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walkAndCopy(fullSrc);
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          if (!allowedExts.has(ext)) continue;
          const relPath = path.relative(resolvedCandidate, fullSrc);
          const target = path.normalize(path.join(primaryRoot, relPath));
          if (!target.startsWith(primaryRoot)) continue;
          try {
            if (!fs.existsSync(target)) {
              fs.mkdirSync(path.dirname(target), { recursive: true });
              fs.copyFileSync(fullSrc, target);
              copiedCount += 1;
            }
          } catch {
            // Non-blocking copy
          }
        }
      }
    };
    walkAndCopy(resolvedCandidate);
  }
  return copiedCount;
}

/**
 * Non-blocking startup sync: backs up any existing disk files in `/uploads` into `StoredFile`.
 * Only runs when `ENABLE_DB_FILE_BACKUP=true`.
 */
export async function backfillLocalUploadsToDb(): Promise<void> {
  if (!isDbFileBackupEnabled()) return;
  const extMime: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp'
  };
  for (const rootDir of getCandidateUploadsDirs()) {
    const walk = async (dir: string) => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.isFile()) {
          const ext = path.extname(entry.name).toLowerCase();
          const mime = extMime[ext];
          if (!mime) continue;
          const rel = path.relative(rootDir, full).replace(/\\/g, '/');
          const urlPath = `/uploads/${rel}`;
          try {
            const existing: any = await pool.query(
              `SELECT 1 FROM \`StoredFile\` WHERE \`urlPath\` = ? LIMIT 1`,
              [urlPath]
            );
            if (!Array.isArray(existing) || existing.length === 0) {
              const buf = fs.readFileSync(full);
              if (buf.length <= MAX_IMAGE_SIZE_BYTES) {
                await pool.query(
                  `INSERT IGNORE INTO \`StoredFile\` (\`urlPath\`, \`mimeType\`, \`fileSize\`, \`data\`) VALUES (?, ?, ?, ?)`,
                  [urlPath, mime, buf.length, buf]
                );
              }
            }
          } catch {
            // Non-blocking
          }
        }
      }
    };
    await walk(rootDir);
  }
}

/**
 * Deletes a file from the /uploads directory if it exists.
 * Safely prevents path traversal.
 */
export function deleteStoredFile(urlPath?: string | null): boolean {
  if (!urlPath || !urlPath.startsWith('/uploads/')) {
    return false;
  }

  try {
    const relativePart = urlPath.replace(/^\/uploads\/?/, '');
    let deleted = false;
    for (const uploadsRoot of getCandidateUploadsDirs()) {
      const absoluteTarget = path.normalize(path.join(uploadsRoot, relativePart));

      // Security check: ensure path does not escape uploads directory
      if (!absoluteTarget.startsWith(uploadsRoot)) {
        console.warn(`Path traversal attempt detected and blocked: ${urlPath}`);
        continue;
      }

      if (fs.existsSync(absoluteTarget)) {
        fs.unlinkSync(absoluteTarget);
        deleted = true;
      }
    }
    if (isDbFileBackupEnabled()) {
      void pool.query(`DELETE FROM \`StoredFile\` WHERE \`urlPath\` = ?`, [urlPath]).catch(() => {});
    }
    return deleted;
  } catch (err) {
    console.error(`Failed to delete stored file at ${urlPath}:`, err);
  }
  return false;
}
