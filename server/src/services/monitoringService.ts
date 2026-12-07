import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../db';
import { requestMonitorStorage } from './requestContext';

export interface RecordSystemErrorInput {
  errorCode?: string;
  source?: 'BACKEND' | 'DATABASE' | 'FRONTEND';
  severity?: 'CRITICAL' | 'ERROR' | 'WARNING';
  method?: string | null;
  path?: string | null;
  statusCode?: number | null;
  tableName?: string | null;
  operation?: string | null;
  dbErrorCode?: string | null;
  userId?: string | null;
  username?: string | null;
  userRole?: string | null;
  errorMessage: string;
  stackTrace?: string | null;
  requestSummary?: string | null;
}

const SENSITIVE_KEY_PATTERN = /password|pass|token|secret|cookie|authorization|photourl|billimageurl|image|base64|filedata|apikey/i;

export function generateErrorCode(): string {
  return `ERR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function redactValue(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (depth > 4) return '[Nested]';
  if (typeof value === 'string') {
    if (value.startsWith('data:image/') || value.length > 500) {
      return `[String:${value.length} chars]`;
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 15).map((item) => redactValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redactValue(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export function buildRequestSummary(req: Request): string | null {
  try {
    const summary: Record<string, unknown> = {};
    if (req.query && Object.keys(req.query).length > 0) {
      summary.query = redactValue(req.query);
    }
    if (req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0) {
      summary.body = redactValue(req.body);
    }
    if (Object.keys(summary).length === 0) return null;
    const serialized = JSON.stringify(summary);
    return serialized.length > 1800 ? `${serialized.slice(0, 1800)}...(truncated)` : serialized;
  } catch {
    return null;
  }
}

export async function recordSystemError(input: RecordSystemErrorInput): Promise<string> {
  const errorCode = input.errorCode || generateErrorCode();
  try {
    const cleanMessage = (input.errorMessage || 'Unknown error').slice(0, 4000);
    const cleanStack = input.stackTrace ? input.stackTrace.slice(0, 8000) : null;

    await prisma.systemErrorLog.create({
      data: {
        errorCode,
        source: input.source || 'BACKEND',
        severity: input.severity || ((input.statusCode ?? 500) >= 500 ? 'CRITICAL' : 'ERROR'),
        method: input.method || null,
        path: input.path ? input.path.slice(0, 190) : null,
        statusCode: input.statusCode ?? null,
        tableName: input.tableName || null,
        operation: input.operation || null,
        dbErrorCode: input.dbErrorCode || null,
        userId: input.userId || null,
        username: input.username || null,
        userRole: input.userRole || null,
        errorMessage: cleanMessage,
        stackTrace: cleanStack,
        requestSummary: input.requestSummary || null,
      },
    });
    void pruneOldSystemErrors();
  } catch (logErr: any) {
    // Never throw from error logging; fallback to stdout so GoDaddy logs still capture it
    console.error('[Monitoring] Failed to persist SystemErrorLog:', logErr?.message || logErr);
  }
  return errorCode;
}

let lastPruneTimestamp = 0;
const PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000; // Run retention sweep at most once every 6 hours

/**
 * Prevents SystemErrorLog from growing indefinitely in production:
 * - Deletes resolved logs older than 30 days
 * - Deletes any logs older than 90 days
 */
export async function pruneOldSystemErrors(force = false): Promise<{ deletedResolved: number; deletedExpired: number }> {
  const now = Date.now();
  if (!force && now - lastPruneTimestamp < PRUNE_INTERVAL_MS) {
    return { deletedResolved: 0, deletedExpired: 0 };
  }
  lastPruneTimestamp = now;

  try {
    const resolvedCutoff = new Date(now - 30 * 24 * 60 * 60 * 1000);
    const hardCutoff = new Date(now - 90 * 24 * 60 * 60 * 1000);

    const [res1, res2] = await Promise.all([
      prisma.systemErrorLog.deleteMany({
        where: { resolved: true, createdAt: { lt: resolvedCutoff } },
      }),
      prisma.systemErrorLog.deleteMany({
        where: { createdAt: { lt: hardCutoff } },
      }),
    ]);

    return { deletedResolved: res1.count, deletedExpired: res2.count };
  } catch (err: any) {
    console.warn('[Monitoring] Error log retention cleanup skipped:', err?.message || err);
    return { deletedResolved: 0, deletedExpired: 0 };
  }
}

function shouldSkipCapture(req: Request, statusCode: number): boolean {
  const path = req.originalUrl || req.path || '';
  if (path.startsWith('/api/monitoring')) return true;
  if (statusCode === 401 && path.startsWith('/api/auth/me')) return true;
  if (statusCode < 400) return true;
  return false;
}

function inferTableFromPath(rawPath: string): string | null {
  const p = rawPath.toLowerCase();
  if (p.includes('/treatment-plan')) return 'TreatmentPlanItem';
  if (p.includes('/patients')) return 'Patient';
  if (p.includes('/appointments')) return 'Appointment';
  if (p.includes('/visits')) return 'Visit';
  if (p.includes('/queue')) return 'QueueEntry';
  if (p.includes('/consultations')) return 'Consultation';
  if (p.includes('/prescriptions')) return 'Prescription';
  if (p.includes('/dispensings')) return 'Dispensing';
  if (p.includes('/inventory')) return 'Medicine';
  if (p.includes('/purchase-orders')) return 'PurchaseOrder';
  if (p.includes('/supplier-bills')) return 'SupplierBill';
  if (p.includes('/suppliers')) return 'Supplier';
  if (p.includes('/payments')) return 'Payment';
  if (p.includes('/labs')) return 'LabRequest';
  if (p.includes('/staff')) return 'Staff';
  if (p.includes('/reimbursements')) return 'ReimbursementDocument';
  if (p.includes('/notifications')) return 'Notification';
  return null;
}

export function responseErrorCaptureMiddleware(req: Request, res: Response, next: NextFunction) {
  const reqContext = { errorCode: generateErrorCode(), lastDbError: null };

  requestMonitorStorage.run(reqContext, () => {
    let capturedInJson = false;
    const originalJson = res.json.bind(res);

    res.json = function patchedJson(body: any) {
      if (!shouldSkipCapture(req, res.statusCode) && !capturedInJson) {
        capturedInJson = true;
        const store = requestMonitorStorage.getStore();
        const dbErr = store?.lastDbError;
        const errorCode =
          (res.locals?.errorCode as string) ||
          (typeof body === 'object' && body?.errorCode) ||
          store?.errorCode ||
          generateErrorCode();
        const capturedErr = res.locals?.capturedError as { message?: string; stack?: string } | undefined;

        let bodyMessage =
          typeof body === 'object' && body !== null
            ? body.error || body.message || body.details || JSON.stringify(body)
            : String(body ?? res.statusMessage ?? 'HTTP Error');

        // Include exact field validation errors if present (e.g. Zod string-for-int failure)
        if (typeof body === 'object' && Array.isArray(body?.details) && body.details.length > 0) {
          const issues = body.details
            .map((d: any) => `${Array.isArray(d.path) ? d.path.join('.') : 'field'}: ${d.message}`)
            .join('; ');
          bodyMessage = `${bodyMessage} [${issues}]`;
        }

        const errorMessage = dbErr?.detailMessage
          ? `${bodyMessage} — DB: ${dbErr.detailMessage}`
          : capturedErr?.message
          ? `${bodyMessage} (${capturedErr.message})`
          : String(bodyMessage);

        const rawPath = req.originalUrl || req.path || '';
        const user = (req as any).user;
        void recordSystemError({
          errorCode,
          source: dbErr ? 'DATABASE' : 'BACKEND',
          severity: res.statusCode >= 500 || dbErr ? 'CRITICAL' : 'ERROR',
          method: req.method,
          path: rawPath,
          statusCode: res.statusCode,
          tableName: dbErr?.tableName || inferTableFromPath(rawPath),
          operation: dbErr?.operation || `${req.method} ${rawPath.split('?')[0]}`.slice(0, 100),
          dbErrorCode:
            dbErr?.dbErrorCode ||
            (typeof body === 'object' && Array.isArray(body?.details) ? 'VALIDATION' : null),
          userId: user?.id || null,
          username: user?.staff?.name || user?.username || null,
          userRole: user?.role || null,
          errorMessage,
          stackTrace: dbErr?.stackTrace || capturedErr?.stack || null,
          requestSummary: buildRequestSummary(req),
        });

        if (body && typeof body === 'object' && !Array.isArray(body) && !body.errorCode) {
          return originalJson({ ...body, errorCode });
        }
      }

      return originalJson(body);
    };

    res.on('finish', () => {
      if (!capturedInJson && !shouldSkipCapture(req, res.statusCode)) {
        const store = requestMonitorStorage.getStore();
        const dbErr = store?.lastDbError;
        const user = (req as any).user;
        const capturedErr = res.locals?.capturedError as { message?: string; stack?: string } | undefined;
        const rawPath = req.originalUrl || req.path || '';
        void recordSystemError({
          errorCode: (res.locals?.errorCode as string) || store?.errorCode || generateErrorCode(),
          source: dbErr ? 'DATABASE' : 'BACKEND',
          severity: res.statusCode >= 500 || dbErr ? 'CRITICAL' : 'ERROR',
          method: req.method,
          path: rawPath,
          statusCode: res.statusCode,
          tableName: dbErr?.tableName || inferTableFromPath(rawPath),
          operation: dbErr?.operation || `${req.method} ${rawPath.split('?')[0]}`.slice(0, 100),
          dbErrorCode: dbErr?.dbErrorCode || null,
          userId: user?.id || null,
          username: user?.staff?.name || user?.username || null,
          userRole: user?.role || null,
          errorMessage: dbErr?.detailMessage || capturedErr?.message || res.statusMessage || `HTTP ${res.statusCode}`,
          stackTrace: dbErr?.stackTrace || capturedErr?.stack || null,
          requestSummary: buildRequestSummary(req),
        });
      }
    });

    next();
  });
}
