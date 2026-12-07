import type { PoolConnection } from 'mariadb';
import { pool } from '../db';

const FORBIDDEN_SQL_REGEX =
  /\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|REPLACE|RENAME|GRANT|REVOKE|SET|CALL|EXECUTE|PREPARE|DEALLOCATE|LOCK|UNLOCK|LOAD|LOAD_FILE|OUTFILE|DUMPFILE|HANDLER|SHUTDOWN|KILL|SLEEP|BENCHMARK|INFORMATION_SCHEMA|PERFORMANCE_SCHEMA|MYSQL\.USER|PASSWORDHASH|FOR\s+UPDATE|LOCK\s+IN\s+SHARE\s+MODE)\b/i;

const FORBIDDEN_SHOW_REGEX = /^\s*SHOW\s+(VARIABLES|PROCESSLIST|GRANTS|MASTER|SLAVE|BINARY|BINLOG|ENGINE)/i;
const FORBIDDEN_USER_TABLE_REGEX = /(?:^|[\s,`."])User(?:$|[\s,`."])/i;

const ALLOWED_START_REGEX = /^\s*(SELECT|SHOW|DESCRIBE|DESC|EXPLAIN)\b/i;

const MASKED_COLUMN_REGEX = /^(passwordHash|password|secret|jwtSecret|token)$/i;

export function isDbExplorerEnabled(): boolean {
  const flag = (process.env.ENABLE_DB_EXPLORER || '').trim().toLowerCase();
  if (flag === 'true') return true;
  if (flag === 'false') return false;
  return process.env.NODE_ENV !== 'production';
}

function serializeValue(colName: string, val: unknown): unknown {
  if (MASKED_COLUMN_REGEX.test(colName)) {
    return '[MASKED]';
  }
  if (typeof val === 'bigint') {
    return val <= BigInt(Number.MAX_SAFE_INTEGER) && val >= BigInt(Number.MIN_SAFE_INTEGER)
      ? Number(val)
      : val.toString();
  }
  if (val instanceof Date) {
    return val.toISOString();
  }
  if (Buffer.isBuffer(val)) {
    return `[Buffer:${val.length} bytes]`;
  }
  if (typeof val === 'string' && val.startsWith('data:image/') && val.length > 120) {
    return `[Image:${val.length} chars]`;
  }
  return val;
}

function sanitizeRows(rows: any[]): { columns: string[]; rows: Record<string, unknown>[] } {
  if (!Array.isArray(rows) || rows.length === 0) {
    return { columns: [], rows: [] };
  }
  const columns = Object.keys(rows[0]);
  const cleanRows = rows.map((row) => {
    const clean: Record<string, unknown> = {};
    for (const col of columns) {
      clean[col] = serializeValue(col, row[col]);
    }
    return clean;
  });
  return { columns, rows: cleanRows };
}

function stripSqlLiteralsAndComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\r\n]*/g, ' ')
    .replace(/'(?:\\.|''|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|""|[^"\\])*"/g, '""');
}

export function validateReadOnlySql(rawSql: string): string {
  const trimmed = (rawSql || '').trim().replace(/;+\s*$/, '');
  if (!trimmed) {
    throw new Error('SQL query cannot be empty.');
  }
  if (trimmed.length > 5000) {
    throw new Error('SQL query is too long (max 5000 characters).');
  }

  const stripped = stripSqlLiteralsAndComments(trimmed);

  // Reject multi-statement stacked queries
  if (stripped.includes(';')) {
    throw new Error('Multiple SQL statements (semicolons) are not allowed.');
  }

  if (!ALLOWED_START_REGEX.test(stripped)) {
    throw new Error('Only read-only queries (SELECT, SHOW, DESCRIBE, EXPLAIN) are allowed.');
  }

  if (FORBIDDEN_SQL_REGEX.test(stripped) || FORBIDDEN_SHOW_REGEX.test(stripped)) {
    throw new Error('Write, DDL, system-inspection, or sensitive SQL keywords are strictly blocked in Monitor mode.');
  }

  if (FORBIDDEN_USER_TABLE_REGEX.test(stripped)) {
    throw new Error('Direct queries on the User credentials table are blocked for security.');
  }

  return trimmed;
}

export async function listDatabaseTables() {
  const rows = await pool.query(
    `SELECT 
      TABLE_NAME AS tableName,
      TABLE_ROWS AS estimatedRows,
      ROUND((DATA_LENGTH + INDEX_LENGTH) / 1024, 1) AS sizeKb,
      ENGINE AS engine,
      UPDATE_TIME AS updateTime
    FROM information_schema.tables
    WHERE table_schema = DATABASE() AND TABLE_NAME <> 'User'
    ORDER BY TABLE_NAME ASC`
  );

  return sanitizeRows(Array.isArray(rows) ? rows : []).rows;
}

async function resolveValidTableName(requestedName: string): Promise<string> {
  if (requestedName.toLowerCase() === 'user') {
    throw new Error('Direct preview of the User credentials table is blocked for security.');
  }
  const tables = await pool.query(
    `SELECT TABLE_NAME AS tableName
     FROM information_schema.tables
     WHERE table_schema = DATABASE() AND TABLE_NAME = ?`,
    [requestedName]
  );
  if (!Array.isArray(tables) || tables.length === 0) {
    throw new Error(`Table "${requestedName}" does not exist in active database.`);
  }
  return String(tables[0].tableName);
}

export async function previewDatabaseTable(tableNameInput: string, page = 1, limit = 25) {
  const safeTable = await resolveValidTableName(tableNameInput);
  const safeLimit = Math.min(100, Math.max(5, limit));
  const safePage = Math.max(1, page);
  const offset = (safePage - 1) * safeLimit;

  const colRows = await pool.query(`SHOW COLUMNS FROM \`${safeTable}\``);
  const colList = Array.isArray(colRows) ? colRows : [];
  const colNames = colList.map((c: any) => String(c.Field));

  const countRows = await pool.query(`SELECT COUNT(*) AS total FROM \`${safeTable}\``);
  const total = Number(countRows?.[0]?.total ?? 0);

  let orderClause = '';
  if (colNames.includes('createdAt')) {
    orderClause = 'ORDER BY `createdAt` DESC';
  } else if (colNames.includes('id')) {
    orderClause = 'ORDER BY `id` DESC';
  }

  const dataRows = await pool.query(
    `SELECT * FROM \`${safeTable}\` ${orderClause} LIMIT ? OFFSET ?`,
    [safeLimit, offset]
  );

  const sanitized = sanitizeRows(Array.isArray(dataRows) ? dataRows : []);
  return {
    tableName: safeTable,
    total,
    page: safePage,
    limit: safeLimit,
    totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    schemaColumns: colList.map((c: any) => ({
      name: String(c.Field),
      type: String(c.Type),
      nullable: c.Null === 'YES',
      key: String(c.Key || ''),
    })),
    columns: sanitized.columns.length > 0 ? sanitized.columns : colNames,
    rows: sanitized.rows,
  };
}

export async function executeReadOnlyQuery(rawSql: string) {
  const sql = validateReadOnlySql(rawSql);
  const maxRows = 200;
  const start = Date.now();

  let conn: PoolConnection | null = null;
  let timedOut = false;
  try {
    conn = await pool.getConnection();
    const isSelect = /^\s*(SELECT|EXPLAIN)\b/i.test(stripSqlLiteralsAndComments(sql));

    if (isSelect) {
      await conn.query('START TRANSACTION READ ONLY');
    }

    let timer: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        try {
          conn?.destroy();
        } catch {
          // Ignore destroy errors
        }
        reject(new Error('Query exceeded the 5-second read-only execution timeout.'));
      }, 5000);
    });

    const result = await Promise.race([conn.query(sql), timeoutPromise]).finally(() => {
      if (timer) clearTimeout(timer);
    });

    if (isSelect) {
      await conn.query('ROLLBACK');
    }

    const rawArray = Array.isArray(result) ? result : [];
    const truncated = rawArray.length > maxRows;
    const sliced = truncated ? rawArray.slice(0, maxRows) : rawArray;
    const { columns, rows } = sanitizeRows(sliced);

    return {
      columns,
      rows,
      rowCount: rows.length,
      truncated,
      durationMs: Date.now() - start,
    };
  } catch (err: any) {
    try {
      if (conn && !timedOut) await conn.query('ROLLBACK');
    } catch {
      // Ignore rollback cleanup errors
    }
    const errMsg = err?.sqlMessage || err?.message || 'Query execution failed';
    const errCode = err?.code || err?.errno || null;
    const enhanced = new Error(errCode ? `[${errCode}] ${errMsg}` : errMsg);
    (enhanced as any).status = 400;
    throw enhanced;
  } finally {
    if (conn && !timedOut) {
      try {
        await conn.release();
      } catch {
        // Ignore release errors on closed sockets
      }
    }
  }
}

export async function runDatabaseDiagnostics() {
  const todayStr = new Date().toLocaleDateString('en-CA');

  const [
    unconvertedAppts,
    stuckOldVisits,
    stockMismatches,
    failedNotifications,
    pendingLabOrders,
  ] = await Promise.all([
    pool.query(
      `SELECT a.id, p.name AS patientName, p.phone, a.date, a.time, a.type, a.status
       FROM \`Appointment\` a
       JOIN \`Patient\` p ON p.id = a.patientId
       LEFT JOIN \`Visit\` v ON v.appointmentId = a.id
       WHERE a.date = ? AND a.status = 'Scheduled' AND v.id IS NULL
       ORDER BY a.time ASC
       LIMIT 25`,
      [todayStr]
    ),
    pool.query(
      `SELECT v.id, p.name AS patientName, v.status, v.reasonForVisit, v.createdAt
       FROM \`Visit\` v
       JOIN \`Patient\` p ON p.id = v.patientId
       WHERE v.status IN ('WAITING', 'WITH_DOCTOR', 'READY_FOR_RECEPTION')
         AND DATE(v.createdAt) < ?
       ORDER BY v.createdAt DESC
       LIMIT 25`,
      [todayStr]
    ),
    pool.query(
      `SELECT m.id, m.name, m.currentStock, sm.balanceAfter AS ledgerStock, sm.createdAt AS lastMovementAt
       FROM \`Medicine\` m
       JOIN (
         SELECT s1.medicineId, s1.balanceAfter, s1.createdAt
         FROM \`StockMovement\` s1
         INNER JOIN (
           SELECT medicineId, MAX(createdAt) AS maxCreatedAt
           FROM \`StockMovement\`
           GROUP BY medicineId
         ) s2 ON s1.medicineId = s2.medicineId AND s1.createdAt = s2.maxCreatedAt
       ) sm ON sm.medicineId = m.id
       WHERE m.currentStock <> sm.balanceAfter
       LIMIT 25`
    ),
    pool.query(
      `SELECT id, type, channel, recipientName, recipientPhone, lastError, attempts, failedAt
       FROM \`Notification\`
       WHERE status = 'FAILED'
       ORDER BY createdAt DESC
       LIMIT 25`
    ),
    pool.query(
      `SELECT lr.id, p.name AS patientName, dl.name AS labName, lr.workType, lr.status, lr.createdAt
       FROM \`LabRequest\` lr
       JOIN \`Patient\` p ON p.id = lr.patientId
       JOIN \`DentalLab\` dl ON dl.id = lr.labId
       WHERE lr.status <> 'Received' AND lr.status <> 'Delivered' AND lr.status <> 'Cancelled'
       ORDER BY lr.createdAt DESC
       LIMIT 25`
    ),
  ]);

  const clean = (r: any) => sanitizeRows(Array.isArray(r) ? r : []);

  return {
    checkedAt: new Date().toISOString(),
    checks: [
      {
        key: 'unconverted_today_appointments',
        title: "Today's Scheduled Appointments (No Token Yet)",
        description: 'Appointments booked for today that have not been Checked In to a Visit/Token.',
        severity: 'info',
        count: Array.isArray(unconvertedAppts) ? unconvertedAppts.length : 0,
        ...clean(unconvertedAppts),
      },
      {
        key: 'stuck_old_visits',
        title: 'Unclosed Visits from Previous Days',
        description: 'Visits created before today still in WAITING, WITH_DOCTOR, or READY_FOR_RECEPTION.',
        severity: (Array.isArray(stuckOldVisits) ? stuckOldVisits.length : 0) > 0 ? 'warning' : 'ok',
        count: Array.isArray(stuckOldVisits) ? stuckOldVisits.length : 0,
        ...clean(stuckOldVisits),
      },
      {
        key: 'stock_ledger_mismatch',
        title: 'Medicine Stock vs. Ledger Mismatch',
        description: 'Medicines whose currentStock does not match the latest StockMovement balanceAfter.',
        severity: (Array.isArray(stockMismatches) ? stockMismatches.length : 0) > 0 ? 'critical' : 'ok',
        count: Array.isArray(stockMismatches) ? stockMismatches.length : 0,
        ...clean(stockMismatches),
      },
      {
        key: 'failed_notifications',
        title: 'Failed WhatsApp / SMS Notifications',
        description: 'Notifications marked FAILED after retries.',
        severity: (Array.isArray(failedNotifications) ? failedNotifications.length : 0) > 0 ? 'warning' : 'ok',
        count: Array.isArray(failedNotifications) ? failedNotifications.length : 0,
        ...clean(failedNotifications),
      },
      {
        key: 'active_lab_orders',
        title: 'Open / Pending Dental Lab Orders',
        description: 'Lab requests currently awaiting dispatch or delivery from lab.',
        severity: 'info',
        count: Array.isArray(pendingLabOrders) ? pendingLabOrders.length : 0,
        ...clean(pendingLabOrders),
      },
    ],
  };
}
