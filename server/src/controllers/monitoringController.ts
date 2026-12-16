import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { prisma, probeDatabaseConnectivity, dbConfig } from '../db';
import { JWT_SECRET } from '../config/authConfig';
import { recordSystemError, generateErrorCode, extractClientContext } from '../services/monitoringService';
import {
  listDatabaseTables,
  previewDatabaseTable,
  executeReadOnlyQuery,
  runDatabaseDiagnostics,
  isDbExplorerEnabled,
} from '../services/dbMonitorService';
import { generateMysqlBackupSql } from '../services/mysqlBackupService';

export const reportClientError = async (req: Request, res: Response) => {
  try {
    const { errorMessage, stackTrace, path, severity, componentStack } = req.body || {};
    if (!errorMessage || typeof errorMessage !== 'string') {
      return res.status(400).json({ error: 'errorMessage is required' });
    }

    let userId: string | null = null;
    let username: string | null = null;
    let userRole: string | null = null;

    const bearerHeader = req.headers.authorization;
    const bearerToken = bearerHeader && bearerHeader.startsWith('Bearer ') ? bearerHeader.slice(7) : null;
    const token = req.cookies?.token || bearerToken;

    if (token) {
      try {
        const decoded = jwt.verify(token, JWT_SECRET) as any;
        if (decoded?.id) {
          const user = await prisma.user.findUnique({
            where: { id: decoded.id },
            include: { staff: { select: { name: true } } },
          });
          if (user) {
            userId = user.id;
            username = user.staff?.name || user.username;
            userRole = user.role;
          }
        }
      } catch {
        // Ignore invalid token on crash reporting
      }
    }

    const clientCtx = extractClientContext(req);
    const combinedStack = [stackTrace, componentStack].filter(Boolean).join('\n\n--- Component Stack ---\n');
    const errorCode = await recordSystemError({
      source: 'FRONTEND',
      severity: severity === 'WARNING' ? 'WARNING' : 'CRITICAL',
      method: 'CLIENT',
      path: typeof path === 'string' ? path : null,
      statusCode: null,
      userId,
      username,
      userRole,
      ipAddress: clientCtx.ipAddress,
      proxyCountry: clientCtx.proxyCountry,
      userAgent: clientCtx.userAgent,
      errorMessage,
      stackTrace: combinedStack || null,
    });

    return res.status(201).json({ success: true, errorCode });
  } catch (err: any) {
    console.error('[Monitoring] Failed to record client error:', err?.message || err);
    return res.status(500).json({ error: 'Failed to log client error' });
  }
};

export const getMonitoringOverview = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const now = new Date();
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const last24h = new Date(now.getTime() - 24 * 60 * 60 * 1000);

    const [dbDiag, unresolvedCount, critical24hCount, todayCount, failedNotificationsCount] = await Promise.all([
      probeDatabaseConnectivity().catch((e: any) => ({
        error: e?.message || 'Database unreachable',
        activeDb: dbConfig.database,
        activeUser: dbConfig.user,
        tableCount: 0,
      })),
      prisma.systemErrorLog.count({ where: { resolved: false } }),
      prisma.systemErrorLog.count({ where: { severity: 'CRITICAL', createdAt: { gte: last24h } } }),
      prisma.systemErrorLog.count({ where: { createdAt: { gte: startOfToday } } }),
      prisma.notification.count({ where: { status: 'FAILED' } }).catch(() => 0),
    ]);

    const mem = process.memoryUsage();
    return res.json({
      server: {
        status: 'ok',
        nodeVersion: process.version,
        environment: process.env.NODE_ENV || 'development',
        uptimeSeconds: Math.floor(process.uptime()),
        memoryRssMb: Math.round(mem.rss / 1024 / 1024),
        heapUsedMb: Math.round(mem.heapUsed / 1024 / 1024),
        dbExplorerEnabled: isDbExplorerEnabled(),
      },
      database: {
        connected: !('error' in dbDiag),
        activeDb: dbDiag.activeDb,
        activeUser: dbDiag.activeUser,
        host: `${dbConfig.host}:${dbConfig.port}`,
        tableCount: dbDiag.tableCount,
        error: 'error' in dbDiag ? dbDiag.error : null,
      },
      counts: {
        unresolvedErrors: unresolvedCount,
        criticalLast24h: critical24hCount,
        totalErrorsToday: todayCount,
        failedNotifications: failedNotificationsCount,
      },
    });
  } catch (error) {
    next(error);
  }
};

function buildSystemErrorWhere(params: {
  severity?: unknown;
  source?: unknown;
  status?: unknown;
  search?: unknown;
  date?: unknown;
}): Record<string, any> {
  const severity = String(params.severity || 'ALL').toUpperCase();
  const source = String(params.source || 'ALL').toUpperCase();
  const status = String(params.status || 'unresolved').toLowerCase();
  const search = String(params.search || '').trim();
  const date = String(params.date || '').trim();

  const where: any = {};

  if (severity !== 'ALL') {
    where.severity = severity;
  }
  if (source !== 'ALL') {
    where.source = source;
  }
  if (status === 'unresolved') {
    where.resolved = false;
  } else if (status === 'resolved') {
    where.resolved = true;
  }
  if (date) {
    const start = new Date(`${date}T00:00:00.000Z`);
    const end = new Date(`${date}T23:59:59.999Z`);
    if (!isNaN(start.getTime()) && !isNaN(end.getTime())) {
      // Widen slightly around local TZ boundaries
      where.createdAt = {
        gte: new Date(start.getTime() - 12 * 3600 * 1000),
        lte: new Date(end.getTime() + 12 * 3600 * 1000),
      };
    }
  }
  if (search) {
    where.OR = [
      { errorCode: { contains: search } },
      { path: { contains: search } },
      { tableName: { contains: search } },
      { operation: { contains: search } },
      { dbErrorCode: { contains: search } },
      { errorMessage: { contains: search } },
      { username: { contains: search } },
      { ipAddress: { contains: search } },
      { country: { contains: search } },
      { city: { contains: search } },
      { isp: { contains: search } },
    ];
  }

  return where;
}

export const getSystemErrors = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const page = Math.max(1, parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(100, Math.max(5, parseInt(String(req.query.limit || '20'), 10) || 20));
    const where = buildSystemErrorWhere(req.query);

    const [total, items] = await Promise.all([
      prisma.systemErrorLog.count({ where }),
      prisma.systemErrorLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return res.json({
      data: items,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (error) {
    next(error);
  }
};

export const toggleResolveError = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const existing = await prisma.systemErrorLog.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ error: 'Error log entry not found' });
    }

    const nextResolved = req.body?.resolved !== undefined ? Boolean(req.body.resolved) : !existing.resolved;
    const updated = await prisma.systemErrorLog.update({
      where: { id },
      data: {
        resolved: nextResolved,
        resolvedAt: nextResolved ? new Date() : null,
      },
    });

    return res.json(updated);
  } catch (error) {
    next(error);
  }
};

export const resolveAllErrors = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const filterInput = {
      ...(req.query || {}),
      ...(req.body && typeof req.body === 'object' ? req.body : {}),
      status: 'unresolved',
    };
    const where = buildSystemErrorWhere(filterInput);
    const result = await prisma.systemErrorLog.updateMany({
      where,
      data: {
        resolved: true,
        resolvedAt: new Date(),
      },
    });
    return res.json({ success: true, resolved: result.count });
  } catch (error) {
    next(error);
  }
};

export const clearResolvedErrors = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await prisma.systemErrorLog.deleteMany({
      where: { resolved: true },
    });
    return res.json({ success: true, deleted: result.count });
  } catch (error) {
    next(error);
  }
};

export const triggerTestError = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const user = (req as any).user;
    const clientCtx = extractClientContext(req);
    const errorCode = await recordSystemError({
      errorCode: generateErrorCode(),
      source: 'BACKEND',
      severity: 'WARNING',
      method: 'POST',
      path: '/api/monitoring/test-error',
      statusCode: 500,
      userId: user?.id || null,
      username: user?.staff?.name || user?.username || 'Head Doctor',
      userRole: user?.role || 'Head Doctor',
      ipAddress: clientCtx.ipAddress,
      proxyCountry: clientCtx.proxyCountry,
      userAgent: clientCtx.userAgent,
      errorMessage: 'Manual diagnostic test log triggered from System Monitor.',
      stackTrace: new Error('Diagnostic verification test trace').stack || null,
      requestSummary: JSON.stringify({ trigger: 'manual_verification' }),
    });

    return res.status(201).json({ success: true, errorCode });
  } catch (error) {
    next(error);
  }
};

export const getDbTables = async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!isDbExplorerEnabled()) {
      return res.status(403).json({
        error: 'Database Explorer is disabled in production. Set ENABLE_DB_EXPLORER=true to enable temporarily.',
      });
    }
    const tables = await listDatabaseTables();
    return res.json({ data: tables });
  } catch (error) {
    next(error);
  }
};

export const getDbTablePreview = async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!isDbExplorerEnabled()) {
      return res.status(403).json({
        error: 'Database Explorer is disabled in production. Set ENABLE_DB_EXPLORER=true to enable temporarily.',
      });
    }
    const tableName = String(req.params.tableName || '').trim();
    const page = parseInt(String(req.query.page || '1'), 10) || 1;
    const limit = parseInt(String(req.query.limit || '25'), 10) || 25;
    const result = await previewDatabaseTable(tableName, page, limit);
    return res.json(result);
  } catch (error: any) {
    if (error?.message?.includes('does not exist')) {
      return res.status(404).json({ error: error.message });
    }
    if (error?.message?.includes('blocked')) {
      return res.status(403).json({ error: error.message });
    }
    next(error);
  }
};

export const runReadOnlyDbQuery = async (req: Request, res: Response, next: NextFunction) => {
  try {
    if (!isDbExplorerEnabled()) {
      return res.status(403).json({
        error: 'Database Explorer SQL Console is disabled in production. Set ENABLE_DB_EXPLORER=true to enable temporarily.',
      });
    }
    const sql = String(req.body?.sql || '');
    const result = await executeReadOnlyQuery(sql);
    return res.json(result);
  } catch (error: any) {
    if (error?.status === 400 || error?.message) {
      return res.status(400).json({ error: error.message });
    }
    next(error);
  }
};

export const getDbDiagnostics = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const result = await runDatabaseDiagnostics();
    return res.json(result);
  } catch (error) {
    next(error);
  }
};

export const downloadDbBackup = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { sql } = await generateMysqlBackupSql();
    const dateStamp = new Date().toISOString().split('T')[0];
    res.setHeader('Content-Type', 'application/sql; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="dentalcore_backup_${dateStamp}.sql"`);
    return res.send(sql);
  } catch (error) {
    next(error);
  }
};
