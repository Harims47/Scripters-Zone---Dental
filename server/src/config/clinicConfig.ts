import fs from 'fs';
import path from 'path';
import { pool } from '../db';

/**
 * Authoritative Backend Clinic Configuration
 *
 * Persists clinic branding, address, phone, email, and location in MySQL (`ClinicSettings` table)
 * so changes saved from the Settings page survive container restarts and code deployments.
 * Maintains an in-memory cache for synchronous access in PDF renderers, plus a secondary
 * disk backup (`/private/clinicProfile.json` on GoDaddy or `server/storage/clinicProfile.json`).
 */

export interface ClinicConfig {
  name: string;
  address?: string;
  city?: string;
  pin?: string;
  phone?: string;
  email?: string;
  language?: string;
}

const DEFAULT_ROW_ID = 'default';

const resolveServerRootDir = (): string => {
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
};

const getPreferredBackupFile = (): string => {
  if (process.platform !== 'win32') {
    try {
      if (fs.existsSync('/private')) {
        fs.accessSync('/private', fs.constants.R_OK | fs.constants.W_OK);
        return '/private/clinicProfile.json';
      }
    } catch {
      // Fall back to local server storage
    }
  }
  return path.join(resolveServerRootDir(), 'storage', 'clinicProfile.json');
};

const getCandidateBackupFiles = (): string[] => [
  ...(process.platform !== 'win32' ? ['/private/clinicProfile.json'] : []),
  path.join(resolveServerRootDir(), 'storage', 'clinicProfile.json'),
  path.join(process.cwd(), 'storage', 'clinicProfile.json')
];

// In-memory cache for ultra-fast, synchronous access in PDF renderers
let cachedConfig: ClinicConfig | null = null;
let dbLoaded = false;
let loadingPromise: Promise<ClinicConfig> | null = null;

const normalizeClinicFields = (raw?: Partial<ClinicConfig> | null): ClinicConfig => {
  const name = raw?.name?.trim() || process.env.CLINIC_NAME?.trim() || 'Rafi Dental Clinic';
  const city = raw?.city?.trim() || process.env.CLINIC_CITY?.trim() || 'Gobichettipalayam';
  const pin = raw?.pin?.trim() || process.env.CLINIC_PIN?.trim() || '638452';
  const phone = raw?.phone?.trim() || process.env.CLINIC_PHONE?.trim() || '094430 23648';
  const email = raw?.email?.trim() || process.env.CLINIC_EMAIL?.trim() || 'clinic@rafidental.com';
  const language = raw?.language?.trim() || 'English';
  const address =
    raw?.address?.trim() ||
    process.env.CLINIC_ADDRESS?.trim() ||
    '37, Dr.Venkatraman St, Gobichettipalayam';

  return {
    name,
    address,
    city,
    pin,
    phone,
    email,
    language
  };
};

const loadConfigFromFile = (): Partial<ClinicConfig> | null => {
  for (const filePath of getCandidateBackupFiles()) {
    try {
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, 'utf-8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return parsed as Partial<ClinicConfig>;
        }
      }
    } catch (err) {
      console.error(`Failed to read clinic profile from disk (${filePath}):`, err);
    }
  }
  return null;
};

const writeConfigBackupToDisk = (config: ClinicConfig): void => {
  try {
    const filePath = getPreferredBackupFile();
    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(filePath, JSON.stringify(config, null, 2), 'utf-8');
  } catch (err) {
    console.warn('Non-blocking warning: Failed to write clinic profile disk backup:', err);
  }
};

const persistConfigToDb = async (config: ClinicConfig): Promise<void> => {
  await pool.query(
    `INSERT INTO \`ClinicSettings\`
       (\`id\`, \`name\`, \`address\`, \`city\`, \`pin\`, \`phone\`, \`email\`, \`language\`, \`createdAt\`, \`updatedAt\`)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW(3), NOW(3))
     ON DUPLICATE KEY UPDATE
       \`name\` = VALUES(\`name\`),
       \`address\` = VALUES(\`address\`),
       \`city\` = VALUES(\`city\`),
       \`pin\` = VALUES(\`pin\`),
       \`phone\` = VALUES(\`phone\`),
       \`email\` = VALUES(\`email\`),
       \`language\` = VALUES(\`language\`),
       \`updatedAt\` = NOW(3)`,
    [
      DEFAULT_ROW_ID,
      config.name,
      config.address || '',
      config.city || '',
      config.pin || '',
      config.phone || '',
      config.email || '',
      config.language || 'English'
    ]
  );
};

/**
 * Loads ClinicSettings from MySQL into cache.
 * If no row exists in MySQL yet, seeds it once from disk/env defaults.
 */
export const ensureClinicConfigLoaded = async (forceRefresh = false): Promise<ClinicConfig> => {
  if (dbLoaded && cachedConfig && !forceRefresh) {
    return cachedConfig;
  }

  if (loadingPromise && !forceRefresh) {
    return loadingPromise;
  }

  loadingPromise = (async () => {
    try {
      const [rows]: any = await pool.query(
        `SELECT \`name\`, \`address\`, \`city\`, \`pin\`, \`phone\`, \`email\`, \`language\`
         FROM \`ClinicSettings\`
         WHERE \`id\` = ?
         LIMIT 1`,
        [DEFAULT_ROW_ID]
      );

      if (Array.isArray(rows) && rows.length > 0 && rows[0]) {
        const normalized = normalizeClinicFields(rows[0]);
        cachedConfig = normalized;
        dbLoaded = true;
        return normalized;
      }

      // First boot before any Settings save: seed MySQL once from disk backup/env/defaults
      const seeded = normalizeClinicFields(loadConfigFromFile());
      try {
        await persistConfigToDb(seeded);
      } catch (seedErr: any) {
        console.warn('[ClinicConfig] Could not seed initial ClinicSettings row to MySQL:', seedErr?.message || seedErr);
      }
      cachedConfig = seeded;
      dbLoaded = true;
      return seeded;
    } catch (err: any) {
      console.warn('[ClinicConfig] Failed to load from MySQL, using fallback cache:', err?.message || err);
      const fallback = cachedConfig || normalizeClinicFields(loadConfigFromFile());
      cachedConfig = fallback;
      return fallback;
    } finally {
      loadingPromise = null;
    }
  })();

  return loadingPromise;
};

export const getCanonicalClinicConfig = (): ClinicConfig => {
  if (cachedConfig) {
    return cachedConfig;
  }
  const fallback = normalizeClinicFields(loadConfigFromFile());
  cachedConfig = fallback;
  return fallback;
};

export const updateCanonicalClinicConfig = async (updates: Partial<ClinicConfig>): Promise<ClinicConfig> => {
  const current = await ensureClinicConfigLoaded();

  const updated: ClinicConfig = {
    name: updates.name !== undefined && updates.name.trim() ? updates.name.trim() : current.name,
    address: updates.address !== undefined ? updates.address.trim() : (current.address || ''),
    city: updates.city !== undefined ? updates.city.trim() : (current.city || ''),
    pin: updates.pin !== undefined ? updates.pin.trim() : (current.pin || ''),
    phone: updates.phone !== undefined && updates.phone.trim() ? updates.phone.trim() : current.phone,
    email: updates.email !== undefined ? updates.email.trim() : (current.email || ''),
    language: updates.language !== undefined && updates.language.trim() ? updates.language.trim() : (current.language || 'English')
  };

  // Persist authoritatively in MySQL so deploys/restarts never wipe changes
  await persistConfigToDb(updated);
  cachedConfig = updated;
  dbLoaded = true;

  writeConfigBackupToDisk(updated);

  return updated;
};

export const clearClinicConfigCache = (): void => {
  cachedConfig = null;
  dbLoaded = false;
};
