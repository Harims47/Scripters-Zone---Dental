import { PrismaClient } from '@prisma/client';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import mariadb, { type PoolConnection } from 'mariadb';
import type { SecureContextOptions } from 'node:tls';
import crypto from 'node:crypto';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { requestMonitorStorage } from './services/requestContext';
dotenv.config();
dotenv.config({ path: path.resolve(process.cwd(), 'server/.env') });
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export interface ValidatedDatabaseConfig {
  host: string;
  port: number;
  user: string;
  password?: string;
  database: string;
  ssl?: boolean | (SecureContextOptions & { rejectUnauthorized?: boolean });
  source?: string;
}

/**
 * Parses TLS / SSL configuration safely from query parameters and environment overrides.
 * Preserves strict certificate verification by default. Never leaks secrets.
 */
function parseTlsConfiguration(
  searchParams?: URLSearchParams | null
): boolean | (SecureContextOptions & { rejectUnauthorized?: boolean }) | undefined {
  const sslParam = searchParams?.get('ssl');
  const sslModeParam = searchParams?.get('sslmode') || searchParams?.get('ssl-mode');
  const rejectUnauthorizedParam = searchParams?.get('rejectUnauthorized') || searchParams?.get('reject-unauthorized');
  const sslCaParam = searchParams?.get('sslca') || searchParams?.get('ssl-ca');

  const isSslRequested =
    sslParam === 'true' ||
    sslParam === '1' ||
    (sslModeParam !== null &&
      sslModeParam !== undefined &&
      ['require', 'required', 'verify_ca', 'verify-ca', 'verify_identity', 'verify-full', 'prefer'].includes(
        sslModeParam.toLowerCase()
      )) ||
    process.env.DATABASE_SSL === 'true';

  const isSslExplicitlyDisabled =
    sslParam === 'false' ||
    sslParam === '0' ||
    (sslModeParam !== null &&
      sslModeParam !== undefined &&
      ['disable', 'disabled'].includes(sslModeParam.toLowerCase())) ||
    process.env.DATABASE_SSL === 'false';

  if (isSslExplicitlyDisabled) {
    return false;
  }

  if (isSslRequested) {
    // Default to strict certificate verification; do not silently disable verification
    let rejectUnauthorized = true;
    if (
      rejectUnauthorizedParam === 'false' ||
      sslModeParam?.toLowerCase() === 'no-verify' ||
      process.env.DATABASE_SSL_REJECT_UNAUTHORIZED === 'false'
    ) {
      rejectUnauthorized = false;
    }

    const sslConfig: SecureContextOptions & { rejectUnauthorized?: boolean } = {
      rejectUnauthorized,
    };

    if (sslCaParam) {
      if (fs.existsSync(sslCaParam)) {
        sslConfig.ca = fs.readFileSync(sslCaParam);
      } else {
        throw new Error(`FATAL: Specified SSL CA file does not exist at "${sslCaParam}".`);
      }
    } else if (process.env.DATABASE_SSL_CA) {
      if (fs.existsSync(process.env.DATABASE_SSL_CA)) {
        sslConfig.ca = fs.readFileSync(process.env.DATABASE_SSL_CA);
      } else {
        sslConfig.ca = process.env.DATABASE_SSL_CA;
      }
    }

    return sslConfig;
  }

  return undefined;
}

/**
 * Validates the database configuration from environment variables.
 * Precedence:
 * 1. If all five GoDaddy DB_* variables (DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD) are present and valid,
 *    use them directly to configure the connection. (A localhost DATABASE_URL will never override GoDaddy DB_*).
 * 2. Otherwise, fall back to DATABASE_URL for local development and other environments.
 * 3. If neither configuration is complete, fail closed immediately with a sanitized error message.
 * Never logs or exposes credentials.
 */
function parseDatabaseUrl(urlStr: string, sourceName: string): ValidatedDatabaseConfig {
  let u: URL;
  try {
    u = new URL(urlStr);
  } catch {
    throw new Error(`FATAL: ${sourceName} is malformed. Ensure it is a valid URL.`);
  }

  if (u.protocol !== 'mysql:' && u.protocol !== 'mariadb:') {
    throw new Error(`FATAL: ${sourceName} protocol "${u.protocol}" is unsupported. Only "mysql:" and "mariadb:" protocols are allowed.`);
  }

  const database = u.pathname.replace(/^\//, '').trim();
  if (!database) {
    throw new Error(`FATAL: ${sourceName} must specify a target database name.`);
  }

  if (!u.hostname) {
    throw new Error(`FATAL: ${sourceName} must specify a target host.`);
  }

  let port = 3306;
  if (u.port) {
    port = parseInt(u.port, 10);
    if (isNaN(port) || port < 1 || port > 65535) {
      throw new Error(`FATAL: ${sourceName} port "${u.port}" is invalid. Port must be an integer between 1 and 65535.`);
    }
  }

  const ssl = parseTlsConfiguration(u.searchParams);

  return {
    host: u.hostname,
    port,
    user: decodeURIComponent(u.username || ''),
    password: decodeURIComponent(u.password || ''),
    database,
    source: sourceName,
    ...(ssl !== undefined ? { ssl } : {}),
  };
}

/**
 * Validates the database configuration from environment variables.
 * Precedence:
 * 1. Dedicated cPanel / External DB URL (CPANEL_DATABASE_URL or EXTERNAL_DATABASE_URL)
 * 2. Dedicated cPanel discrete variables (CPANEL_DB_HOST, CPANEL_DB_NAME, CPANEL_DB_USER, CPANEL_DB_PASSWORD)
 * 3. User-supplied DATABASE_URL pointing to an external non-Airo host (overrides Airo default DB)
 * 4. GoDaddy Airo native DB_* variables (DB_HOST, DB_NAME, DB_USER, DB_PASSWORD)
 * 5. Fallback to DATABASE_URL (for local dev)
 */
export function validateDatabaseConfig(): ValidatedDatabaseConfig {
  // 1. GoDaddy Airo native DB_* variables (Fast, internal managed DB at 10.204.137.66)
  const dbHost = process.env.DB_HOST?.trim();
  const dbPortStr = process.env.DB_PORT?.trim();
  const dbName = process.env.DB_NAME?.trim();
  const dbUser = process.env.DB_USER?.trim();
  const dbPassword = process.env.DB_PASSWORD;

  const hasGoDaddyConfig = Boolean(
    dbHost &&
    dbHost.length > 0 &&
    dbPortStr &&
    dbPortStr.length > 0 &&
    dbName &&
    dbName.length > 0 &&
    dbUser &&
    dbUser.length > 0 &&
    dbPassword !== undefined
  );

  if (hasGoDaddyConfig) {
    const port = parseInt(dbPortStr!, 10);
    if (isNaN(port) || port < 1 || port > 65535) {
      throw new Error(`FATAL: GoDaddy DB_PORT "${dbPortStr}" is invalid. Port must be an integer between 1 and 65535.`);
    }

    const ssl = parseTlsConfiguration(null);

    return {
      host: dbHost!,
      port,
      user: dbUser!,
      password: dbPassword,
      database: dbName!,
      source: 'GoDaddy native internal DB (DB_HOST, DB_NAME, DB_USER)',
      ...(ssl !== undefined ? { ssl } : {}),
    };
  }

  // 2. Dedicated cPanel / External secret (used for local scripts or VPS)
  const cpanelUrl = process.env.CPANEL_DATABASE_URL?.trim() || process.env.EXTERNAL_DATABASE_URL?.trim();
  if (cpanelUrl) {
    return parseDatabaseUrl(cpanelUrl, 'CPANEL_DATABASE_URL secret');
  }

  // 3. Fallback to DATABASE_URL (for local development)
  const dbUrl = process.env.DATABASE_URL?.trim();
  if (dbUrl) {
    return parseDatabaseUrl(dbUrl, 'DATABASE_URL environment variable');
  }

  throw new Error(
    'FATAL: No database configuration found. Please provide CPANEL_DATABASE_URL, DATABASE_URL, or DB_* variables.'
  );
}

function createDatabaseAdapter() {
  const config = validateDatabaseConfig();

  const pool = mariadb.createPool({
    host: config.host,
    port: config.port,
    user: config.user,
    password: config.password,
    database: config.database,
    connectionLimit: 10,
    connectTimeout: 10000, // 10 seconds for initial TCP / TLS socket handshake
    acquireTimeout: 10000, // 10 seconds for pool connection retrieval
    idleTimeout: 60, // Close idle pool connections after 60s to prevent stale socket EPIPE
    minDelayValidation: 500, // Validate connection health with ping if idle >500ms
    prepareCacheLength: 0, // Required for Prisma MariaDB adapter to prevent statement cache collisions
    allowPublicKeyRetrieval: true,
    ...(config.ssl !== undefined ? { ssl: config.ssl } : {}),
  });

  const adapter = new PrismaMariaDb(pool as any, {
    disposeExternalPool: true,
  });

  return { pool, adapter, config };
}

const { pool, adapter, config: dbConfig } = createDatabaseAdapter();

export { pool, dbConfig };

const basePrisma = new PrismaClient({
  adapter,
  log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
});

function formatPrismaErrorDetail(err: any): { dbErrorCode: string; detailMessage: string } {
  const code = String(
    err?.code || err?.cause?.code || err?.cause?.errno || err?.name || 'DB_ERROR'
  );
  const rawMessage = String(err?.message || 'Database operation failed');
  const condensed = rawMessage.replace(/\s+/g, ' ').trim();
  const metaPart = err?.meta ? ` | meta: ${JSON.stringify(err.meta)}` : '';
  return {
    dbErrorCode: code.slice(0, 80),
    detailMessage: `${condensed}${metaPart}`.slice(0, 3500),
  };
}

export const prisma = basePrisma.$extends({
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        try {
          return await query(args);
        } catch (err: any) {
          if (model !== 'SystemErrorLog') {
            const { dbErrorCode, detailMessage } = formatPrismaErrorDetail(err);
            const store = requestMonitorStorage.getStore();
            if (store) {
              store.lastDbError = {
                tableName: model,
                operation,
                dbErrorCode,
                detailMessage,
                stackTrace: err?.stack || null,
              };
            } else {
              // Background / non-HTTP DB error (e.g., QueueRunner, StartupSync, Cron)
              const errCode = `ERR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
              void basePrisma.systemErrorLog
                .create({
                  data: {
                    errorCode: errCode,
                    source: 'DATABASE',
                    severity: 'CRITICAL',
                    tableName: model,
                    operation,
                    dbErrorCode,
                    errorMessage: detailMessage,
                    stackTrace: err?.stack ? String(err.stack).slice(0, 8000) : null,
                  },
                })
                .catch(() => {});
            }
          }
          throw err;
        }
      },
    },
  },
});

export interface DatabaseProbeResult {
  activeDb: string;
  activeUser: string;
  tableCount: number;
}

/**
 * Executes a real connectivity probe using direct pool connection and queries connection identity.
 * Logs active database name, authenticated user, host:port, table count, and configuration source.
 * Fails if either the underlying socket connection or the Prisma query pipeline fails.
 */
export async function probeDatabaseConnectivity(): Promise<DatabaseProbeResult> {
  // Step 1: Probe direct socket connection from the pool to capture underlying driver/socket errors
  let rawConn: PoolConnection | null = null;
  try {
    rawConn = await pool.getConnection();
  } catch (err: any) {
    const socketCode = err.cause?.code || err.cause?.errno || err.code || 'UNKNOWN';
    const socketMsg = err.cause?.message || err.message || 'Connection failed';
    const sanitizedHost = dbConfig.host;
    const sanitizedPort = dbConfig.port;
    console.error(
      `[Database] Connection probe failed: unable to acquire socket connection to ${sanitizedHost}:${sanitizedPort} (socketErrorCode: ${socketCode}, detail: ${socketMsg})`
    );
    throw new Error(
      `Database connectivity probe failed (socketErrorCode: ${socketCode}): ${socketMsg}`
    );
  } finally {
    if (rawConn) {
      await rawConn.release();
    }
  }

  // Step 2: Probe through Prisma query engine pipeline and retrieve active DB diagnostics
  try {
    const results = await prisma.$queryRawUnsafe<any[]>(
      'SELECT DATABASE() AS activeDb, CURRENT_USER() AS activeUser, (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE()) AS tableCount'
    );
    const row = Array.isArray(results) && results[0] ? results[0] : null;
    return {
      activeDb: row?.activeDb || dbConfig.database,
      activeUser: row?.activeUser || dbConfig.user,
      tableCount: Number(row?.tableCount ?? 0),
    };
  } catch (err: any) {
    const errCode = (err as any).code || 'UNKNOWN';
    console.error(`[Database] Query probe failed via Prisma engine (code: ${errCode}): ${err.message}`);
    throw err;
  }
}

let schemaSyncPromise: Promise<void> | null = null;

/**
 * Auto-ensures newer schema columns and tables exist for zero-downtime, self-healing deployments
 * (especially on managed cloud hosts like GoDaddy Airo where interactive prisma migrations are not executed on container boot).
 */
export function syncDatabaseSchema(): Promise<void> {
  if (schemaSyncPromise) {
    return schemaSyncPromise;
  }

  schemaSyncPromise = (async () => {
    const safeExecute = async (sql: string, desc: string) => {
      try {
        await pool.query(sql);
        console.log(`[Database Schema Sync] Applied: ${desc}`);
      } catch (err: any) {
        // Common safe-to-ignore MySQL error codes:
        // 1060 / ER_DUP_FIELDNAME: Duplicate column name
        // 1050 / ER_TABLE_EXISTS_ERROR: Table already exists
        // 1061 / ER_DUP_KEYNAME: Duplicate key name
        // 1022: Can't write; duplicate key in table
        // 1826: Duplicate foreign key constraint
        const code = String(err.cause?.code || err.code || err.errno || '');
        const msg = String(err.cause?.message || err.message || '');
        if (
          code === '1060' ||
          code === '1050' ||
          code === '1061' ||
          code === '1022' ||
          code === '1826' ||
          code === 'ER_DUP_FIELDNAME' ||
          code === 'ER_TABLE_EXISTS_ERROR' ||
          msg.includes('Duplicate column name') ||
          msg.includes('already exists') ||
          msg.includes('Duplicate key name') ||
          msg.includes('Duplicate foreign key')
        ) {
          // Normal idempotent skip
          return;
        }
        console.warn(`[Database Schema Sync] Notice on ${desc}: ${msg} (code: ${code})`);
      }
    };

    // 1. Patient.alternatePhone
    await safeExecute(
      'ALTER TABLE `Patient` ADD COLUMN `alternatePhone` VARCHAR(191) NULL',
      'Patient.alternatePhone column'
    );

    // 2. TreatmentPlanItem.toothNumbers
    await safeExecute(
      'ALTER TABLE `TreatmentPlanItem` ADD COLUMN `toothNumbers` VARCHAR(191) NULL',
      'TreatmentPlanItem.toothNumbers column'
    );

    // 3. TreatmentSession.doctorId
    await safeExecute(
      'ALTER TABLE `TreatmentSession` ADD COLUMN `doctorId` VARCHAR(191) NULL',
      'TreatmentSession.doctorId column'
    );

    // 4. Visit.auditAmount
    await safeExecute(
      'ALTER TABLE `Visit` ADD COLUMN `auditAmount` DOUBLE NULL',
      'Visit.auditAmount column'
    );

    // 4b. Payment.collectedDuringVisitId (links carried-forward pending payments to the checkout visit)
    await safeExecute(
      'ALTER TABLE `Payment` ADD COLUMN `collectedDuringVisitId` VARCHAR(191) NULL',
      'Payment.collectedDuringVisitId column'
    );
    await safeExecute(
      'CREATE INDEX `Payment_collectedDuringVisitId_idx` ON `Payment`(`collectedDuringVisitId`)',
      'Payment.collectedDuringVisitId index'
    );

    // 5. Create DentalLab table if not exists
    await safeExecute(
      `CREATE TABLE IF NOT EXISTS \`DentalLab\` (
        \`id\` VARCHAR(191) NOT NULL,
        \`name\` VARCHAR(191) NOT NULL,
        \`contactPerson\` VARCHAR(191) NULL,
        \`phone\` VARCHAR(191) NULL,
        \`email\` VARCHAR(191) NULL,
        \`address\` TEXT NULL,
        \`color\` VARCHAR(191) NOT NULL DEFAULT '#0D9488',
        \`notes\` TEXT NULL,
        \`isActive\` TINYINT(1) NOT NULL DEFAULT 1,
        \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`updatedAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`id\`)
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
      'DentalLab table'
    );

    // 6. Create LabRequest table if not exists
    await safeExecute(
      `CREATE TABLE IF NOT EXISTS \`LabRequest\` (
        \`id\` VARCHAR(191) NOT NULL,
        \`labId\` VARCHAR(191) NOT NULL,
        \`patientId\` VARCHAR(191) NOT NULL,
        \`treatmentPlanItemId\` VARCHAR(191) NULL,
        \`visitId\` VARCHAR(191) NULL,
        \`doctorId\` VARCHAR(191) NULL,
        \`workType\` VARCHAR(191) NOT NULL,
        \`toothNumbers\` VARCHAR(191) NULL,
        \`shade\` VARCHAR(191) NULL,
        \`sentDate\` DATETIME(3) NULL,
        \`expectedDeliveryDate\` DATETIME(3) NULL,
        \`receivedDate\` DATETIME(3) NULL,
        \`status\` VARCHAR(191) NOT NULL DEFAULT 'Order to Send',
        \`instructions\` TEXT NULL,
        \`cost\` DOUBLE NULL DEFAULT 0,
        \`receivedNotes\` TEXT NULL,
        \`sentBy\` VARCHAR(191) NULL,
        \`labTechnicianName\` VARCHAR(191) NULL,
        \`labTechnicianPhone\` VARCHAR(191) NULL,
        \`receivedBy\` VARCHAR(191) NULL,
        \`deliveredBy\` VARCHAR(191) NULL,
        \`deliveryPhone\` VARCHAR(191) NULL,
        \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`updatedAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        INDEX \`LabRequest_labId_idx\`(\`labId\`),
        INDEX \`LabRequest_patientId_idx\`(\`patientId\`),
        INDEX \`LabRequest_treatmentPlanItemId_idx\`(\`treatmentPlanItemId\`),
        INDEX \`LabRequest_status_idx\`(\`status\`),
        PRIMARY KEY (\`id\`)
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
      'LabRequest table'
    );

    // 7. Ensure LabRequest columns and nullable types (if table was created under an earlier draft)
    await safeExecute('ALTER TABLE `LabRequest` ADD COLUMN `sentBy` VARCHAR(191) NULL', 'LabRequest.sentBy');
    await safeExecute('ALTER TABLE `LabRequest` ADD COLUMN `labTechnicianName` VARCHAR(191) NULL', 'LabRequest.labTechnicianName');
    await safeExecute('ALTER TABLE `LabRequest` ADD COLUMN `labTechnicianPhone` VARCHAR(191) NULL', 'LabRequest.labTechnicianPhone');
    await safeExecute('ALTER TABLE `LabRequest` ADD COLUMN `receivedBy` VARCHAR(191) NULL', 'LabRequest.receivedBy');
    await safeExecute('ALTER TABLE `LabRequest` ADD COLUMN `deliveredBy` VARCHAR(191) NULL', 'LabRequest.deliveredBy');
    await safeExecute('ALTER TABLE `LabRequest` ADD COLUMN `deliveryPhone` VARCHAR(191) NULL', 'LabRequest.deliveryPhone');
    await safeExecute('ALTER TABLE `LabRequest` MODIFY COLUMN `sentDate` DATETIME(3) NULL', 'LabRequest.sentDate nullable');

    // 7b. Create SystemErrorLog table for 100% in-house error & failed-API monitoring
    await safeExecute(
      `CREATE TABLE IF NOT EXISTS \`SystemErrorLog\` (
        \`id\` VARCHAR(191) NOT NULL,
        \`errorCode\` VARCHAR(191) NOT NULL,
        \`source\` VARCHAR(191) NOT NULL DEFAULT 'BACKEND',
        \`severity\` VARCHAR(191) NOT NULL DEFAULT 'ERROR',
        \`method\` VARCHAR(191) NULL,
        \`path\` VARCHAR(191) NULL,
        \`statusCode\` INTEGER NULL,
        \`tableName\` VARCHAR(191) NULL,
        \`operation\` VARCHAR(191) NULL,
        \`dbErrorCode\` VARCHAR(191) NULL,
        \`userId\` VARCHAR(191) NULL,
        \`username\` VARCHAR(191) NULL,
        \`userRole\` VARCHAR(191) NULL,
        \`ipAddress\` VARCHAR(191) NULL,
        \`country\` VARCHAR(191) NULL,
        \`city\` VARCHAR(191) NULL,
        \`isp\` VARCHAR(191) NULL,
        \`userAgent\` VARCHAR(512) NULL,
        \`errorMessage\` TEXT NOT NULL,
        \`stackTrace\` TEXT NULL,
        \`requestSummary\` TEXT NULL,
        \`resolved\` TINYINT(1) NOT NULL DEFAULT 0,
        \`resolvedAt\` DATETIME(3) NULL,
        \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        INDEX \`SystemErrorLog_createdAt_idx\`(\`createdAt\`),
        INDEX \`SystemErrorLog_severity_idx\`(\`severity\`),
        INDEX \`SystemErrorLog_resolved_idx\`(\`resolved\`),
        INDEX \`SystemErrorLog_errorCode_idx\`(\`errorCode\`),
        INDEX \`SystemErrorLog_tableName_idx\`(\`tableName\`),
        INDEX \`SystemErrorLog_ipAddress_idx\`(\`ipAddress\`),
        INDEX \`SystemErrorLog_country_idx\`(\`country\`),
        PRIMARY KEY (\`id\`)
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
      'SystemErrorLog table'
    );
    await safeExecute('ALTER TABLE `SystemErrorLog` ADD COLUMN `tableName` VARCHAR(191) NULL', 'SystemErrorLog.tableName');
    await safeExecute('ALTER TABLE `SystemErrorLog` ADD COLUMN `operation` VARCHAR(191) NULL', 'SystemErrorLog.operation');
    await safeExecute('ALTER TABLE `SystemErrorLog` ADD COLUMN `dbErrorCode` VARCHAR(191) NULL', 'SystemErrorLog.dbErrorCode');
    await safeExecute('ALTER TABLE `SystemErrorLog` ADD COLUMN `ipAddress` VARCHAR(191) NULL', 'SystemErrorLog.ipAddress');
    await safeExecute('ALTER TABLE `SystemErrorLog` ADD COLUMN `country` VARCHAR(191) NULL', 'SystemErrorLog.country');
    await safeExecute('ALTER TABLE `SystemErrorLog` ADD COLUMN `city` VARCHAR(191) NULL', 'SystemErrorLog.city');
    await safeExecute('ALTER TABLE `SystemErrorLog` ADD COLUMN `isp` VARCHAR(191) NULL', 'SystemErrorLog.isp');
    await safeExecute('ALTER TABLE `SystemErrorLog` ADD COLUMN `userAgent` VARCHAR(512) NULL', 'SystemErrorLog.userAgent');

    // 7c. Create ClinicSettings table so Clinic Profile persists across deploys/restarts in MySQL
    await safeExecute(
      `CREATE TABLE IF NOT EXISTS \`ClinicSettings\` (
        \`id\` VARCHAR(191) NOT NULL DEFAULT 'default',
        \`name\` VARCHAR(191) NOT NULL,
        \`address\` TEXT NULL,
        \`city\` VARCHAR(191) NULL,
        \`pin\` VARCHAR(64) NULL,
        \`phone\` VARCHAR(191) NULL,
        \`email\` VARCHAR(191) NULL,
        \`language\` VARCHAR(64) NULL DEFAULT 'English',
        \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        \`updatedAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
        PRIMARY KEY (\`id\`)
      ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
      'ClinicSettings table'
    );

    // 7b. Optional StoredFile table only created when MySQL BLOB backup is explicitly enabled
    if (process.env.ENABLE_DB_FILE_BACKUP === 'true') {
      await safeExecute(
        `CREATE TABLE IF NOT EXISTS \`StoredFile\` (
          \`urlPath\` VARCHAR(255) NOT NULL,
          \`mimeType\` VARCHAR(64) NOT NULL,
          \`fileSize\` INTEGER NOT NULL DEFAULT 0,
          \`data\` LONGBLOB NOT NULL,
          \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
          PRIMARY KEY (\`urlPath\`)
        ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
        'StoredFile table'
      );
    }

    // 8. Ensure master treatment procedures (POST & CORE + RCT, etc.) exist in TreatmentCatalog
    try {
      const defaultCatalogs = (await import('./constants/masterCatalogs.json')).default;
      for (const trt of defaultCatalogs.treatments) {
        await prisma.treatmentCatalog.upsert({
          where: { id: trt.id },
          update: {
            category: trt.category,
            name: trt.name,
            variant: trt.variant || null,
            isActive: trt.isActive === undefined ? true : Boolean(trt.isActive),
          },
          create: {
            id: trt.id,
            category: trt.category,
            name: trt.name,
            variant: trt.variant || null,
            isActive: trt.isActive === undefined ? true : Boolean(trt.isActive),
          },
        });
      }
    } catch (err: any) {
      console.warn('[Database Schema Sync] Treatment catalog ensure notice:', err.message);
    }

    // 9. Reconcile any zero-balance visits left in READY_FOR_RECEPTION when nothing remains to dispense
    await safeExecute(
      `UPDATE \`Visit\` v
       LEFT JOIN \`Prescription\` p ON p.\`visitId\` = v.\`id\`
       LEFT JOIN \`Dispensing\` d ON d.\`visitId\` = v.\`id\`
       SET v.\`status\` = 'COMPLETED'
       WHERE v.\`status\` = 'READY_FOR_RECEPTION'
         AND COALESCE(v.\`amountDue\`, 0) <= 0
         AND (
           d.\`id\` IS NOT NULL
           OR p.\`id\` IS NULL
           OR NOT EXISTS (
             SELECT 1 FROM \`PrescriptionItem\` pi WHERE pi.\`prescriptionId\` = p.\`id\`
           )
         )`,
      'Reconcile zero-due READY_FOR_RECEPTION visits'
    );
    await safeExecute(
      `UPDATE \`QueueEntry\` q
       INNER JOIN \`Visit\` v ON q.\`visitId\` = v.\`id\`
       SET q.\`status\` = 'Completed'
       WHERE v.\`status\` = 'COMPLETED'
         AND q.\`status\` = 'Ready at Reception'`,
      'Sync QueueEntry Completed for zero-due visits'
    );

    // 10. Reconcile partially-paid visits with no pending medicines so Reception Desk shows Completed
    await safeExecute(
      `UPDATE \`Visit\` v
       LEFT JOIN \`Prescription\` p ON p.\`visitId\` = v.\`id\`
       LEFT JOIN \`Dispensing\` d ON d.\`visitId\` = v.\`id\`
       SET v.\`status\` = 'READY_FOR_PAYMENT'
       WHERE v.\`status\` = 'READY_FOR_RECEPTION'
         AND COALESCE(v.\`amountDue\`, 0) > 0
         AND EXISTS (
           SELECT 1 FROM \`Payment\` pay
           WHERE pay.\`visitId\` = v.\`id\` AND pay.\`status\` IN ('Paid', 'Completed') AND pay.\`amount\` > 0
         )
         AND (
           d.\`id\` IS NOT NULL
           OR p.\`id\` IS NULL
           OR NOT EXISTS (
             SELECT 1 FROM \`PrescriptionItem\` pi WHERE pi.\`prescriptionId\` = p.\`id\`
           )
         )`,
      'Reconcile partially-paid READY_FOR_RECEPTION visits'
    );
    await safeExecute(
      `UPDATE \`QueueEntry\` q
       INNER JOIN \`Visit\` v ON q.\`visitId\` = v.\`id\`
       SET q.\`status\` = 'Completed'
       WHERE v.\`status\` = 'READY_FOR_PAYMENT'
         AND q.\`status\` = 'Ready at Reception'
         AND EXISTS (
           SELECT 1 FROM \`Payment\` pay
           WHERE pay.\`visitId\` = v.\`id\` AND pay.\`status\` IN ('Paid', 'Completed') AND pay.\`amount\` > 0
         )`,
      'Sync QueueEntry Completed for partially-paid visits'
    );
  })();

  return schemaSyncPromise;
}

// Pre-warm and verify database connection on server boot
probeDatabaseConnectivity()
  .then(async (diag) => {
    if (process.env.NODE_ENV !== 'test') {
      console.log(`[Database] MySQL connection verified successfully via SELECT 1.`);
      console.log(
        `[Database] Active Database: "${diag.activeDb}" | Connected User: "${diag.activeUser}" | Host: "${dbConfig.host}:${dbConfig.port}" | Total Tables: ${diag.tableCount} (Source: ${dbConfig.source || 'env'})`
      );
    }
    // Auto-ensure schema synchronization on startup
    await syncDatabaseSchema();
  })
  .catch((err) => {
    // Sanitized diagnostic logging - never expose credentials
    if (process.env.NODE_ENV !== 'test') {
      console.warn('[Database] Initial DB connectivity probe failed:', err.message);
    }
  });
