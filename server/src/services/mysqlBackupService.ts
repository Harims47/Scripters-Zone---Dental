import { pool } from '../db';

function escapeSqlValue(val: unknown): string {
  if (val === null || val === undefined) {
    return 'NULL';
  }
  if (typeof val === 'boolean') {
    return val ? '1' : '0';
  }
  if (typeof val === 'number') {
    return Number.isFinite(val) ? String(val) : 'NULL';
  }
  if (typeof val === 'bigint') {
    return val.toString();
  }
  if (val instanceof Date) {
    const pad = (n: number, len = 2) => String(n).padStart(len, '0');
    const formatted =
      `${val.getUTCFullYear()}-${pad(val.getUTCMonth() + 1)}-${pad(val.getUTCDate())} ` +
      `${pad(val.getUTCHours())}:${pad(val.getUTCMinutes())}:${pad(val.getUTCSeconds())}.${pad(val.getUTCMilliseconds(), 3)}`;
    return `'${formatted}'`;
  }
  if (Buffer.isBuffer(val)) {
    return `0x${val.toString('hex')}`;
  }
  const str = typeof val === 'object' ? JSON.stringify(val) : String(val);
  const escaped = str
    .replace(/\\/g, '\\\\')
    .replace(/\0/g, '\\0')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/'/g, "\\'")
    .replace(/"/g, '\\"')
    .replace(/\x1a/g, '\\Z');
  return `'${escaped}'`;
}

/**
 * Generates a self-contained MySQL dump (.sql) directly over the active MariaDB/MySQL pool.
 * Works across Windows, Linux, and GoDaddy containers without requiring mysqldump CLI.
 */
export async function generateMysqlBackupSql(): Promise<{ sql: string; tableCount: number; rowCount: number }> {
  const lines: string[] = [
    '-- DentalCore MySQL Backup',
    `-- Generated at: ${new Date().toISOString()}`,
    'SET NAMES utf8mb4;',
    'SET FOREIGN_KEY_CHECKS = 0;',
    '',
  ];

  const tableRows = await pool.query(
    `SELECT TABLE_NAME AS tableName
     FROM information_schema.tables
     WHERE table_schema = DATABASE() AND TABLE_TYPE = 'BASE TABLE'
     ORDER BY TABLE_NAME ASC`
  );

  const tables: string[] = Array.isArray(tableRows)
    ? tableRows.map((r: any) => String(r.tableName))
    : [];

  let totalRows = 0;

  for (const tableName of tables) {
    const createRows = await pool.query(`SHOW CREATE TABLE \`${tableName}\``);
    const createSql = createRows?.[0]?.['Create Table'];
    if (!createSql) continue;

    lines.push(`-- ------------------------------------------------------`);
    lines.push(`-- Table structure for \`${tableName}\``);
    lines.push(`-- ------------------------------------------------------`);
    lines.push(`DROP TABLE IF EXISTS \`${tableName}\`;`);
    lines.push(`${createSql};`);
    lines.push('');

    const rows = await pool.query(`SELECT * FROM \`${tableName}\``);
    if (Array.isArray(rows) && rows.length > 0) {
      totalRows += rows.length;
      const columns = Object.keys(rows[0]);
      const colList = columns.map((c) => `\`${c}\``).join(', ');
      const batchSize = 100;

      for (let i = 0; i < rows.length; i += batchSize) {
        const batch = rows.slice(i, i + batchSize);
        const valueTuples = batch.map((row) => {
          const vals = columns.map((col) => escapeSqlValue(row[col])).join(', ');
          return `(${vals})`;
        });
        lines.push(`INSERT INTO \`${tableName}\` (${colList}) VALUES`);
        lines.push(`${valueTuples.join(',\n')};`);
      }
      lines.push('');
    }
  }

  lines.push('SET FOREIGN_KEY_CHECKS = 1;');
  lines.push('-- Backup Complete');

  return {
    sql: lines.join('\n'),
    tableCount: tables.length,
    rowCount: totalRows,
  };
}
