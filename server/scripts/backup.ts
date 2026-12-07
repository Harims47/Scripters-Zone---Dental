import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config({ path: path.resolve(process.cwd(), '.env') });

import { dbConfig, pool, syncDatabaseSchema } from '../src/db';
import { generateMysqlBackupSql } from '../src/services/mysqlBackupService';

async function runBackup() {
  const backupDir = path.resolve(__dirname, '../backups');
  if (!fs.existsSync(backupDir)) {
    fs.mkdirSync(backupDir, { recursive: true });
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupFilename = `dentalcore_mysql_backup_${timestamp}.sql`;
  const backupFilePath = path.join(backupDir, backupFilename);

  console.log(`Starting MySQL backup for database "${dbConfig.database}" (${dbConfig.host}:${dbConfig.port})...`);
  console.log(`Destination: ${backupFilePath}`);

  try {
    await syncDatabaseSchema().catch(() => {});
    const { sql, tableCount, rowCount } = await generateMysqlBackupSql();
    fs.writeFileSync(backupFilePath, sql, 'utf8');
    const stats = fs.statSync(backupFilePath);
    console.log(
      `SUCCESS: MySQL backup completed! Exported ${tableCount} tables (${rowCount} rows), size: ${(stats.size / 1024).toFixed(2)} KB`
    );
  } catch (err: any) {
    console.error('ERROR: MySQL backup failed:', err.message || err);
    process.exit(1);
  } finally {
    await pool.end().catch(() => {});
  }
}

runBackup();
