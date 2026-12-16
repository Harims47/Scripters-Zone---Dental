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
  ipAddress?: string | null;
  country?: string | null;
  city?: string | null;
  isp?: string | null;
  userAgent?: string | null;
  proxyCountry?: string | null;
  errorMessage: string;
  stackTrace?: string | null;
  requestSummary?: string | null;
}

interface GeoInfo {
  country: string | null;
  city: string | null;
  isp: string | null;
}

const GEO_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_GEO_CACHE_SIZE = 500;
const geoCache = new Map<string, { data: GeoInfo; expiresAt: number }>();

const regionDisplayNames = (() => {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' });
  } catch {
    return null;
  }
})();

function normalizeIp(raw: string): string {
  let ip = raw.trim();
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  if (/^\d{1,3}(\.\d{1,3}){3}:\d+$/.test(ip)) {
    ip = ip.split(':')[0];
  }
  return ip;
}

export function isPrivateOrLocalIp(ip: string): boolean {
  const clean = normalizeIp(ip).toLowerCase();
  if (!clean || clean === '::1' || clean === 'localhost') return true;
  if (clean.startsWith('127.') || clean.startsWith('10.') || clean.startsWith('192.168.')) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(clean)) return true;
  if (clean.startsWith('fc') || clean.startsWith('fd') || clean.startsWith('fe80:')) return true;
  return false;
}

function formatCountryCodeOrName(codeOrName?: string | null): string | null {
  if (!codeOrName) return null;
  const trimmed = codeOrName.trim();
  if (!trimmed || trimmed === 'XX' || trimmed === 'T1') return null;
  if (/^[A-Za-z]{2}$/.test(trimmed)) {
    const upper = trimmed.toUpperCase();
    const resolved = regionDisplayNames?.of(upper);
    return resolved && resolved !== upper ? `${resolved} (${upper})` : upper;
  }
  return trimmed;
}

export function extractClientContext(req: Request): {
  ipAddress: string | null;
  proxyCountry: string | null;
  userAgent: string | null;
} {
  const headerVal = (name: string): string | null => {
    const v = req.headers[name];
    if (Array.isArray(v)) return v[0]?.trim() || null;
    return typeof v === 'string' ? v.trim() || null : null;
  };

  const forwarded = headerVal('x-forwarded-for');
  const firstForwarded = forwarded ? forwarded.split(',')[0]?.trim() || null : null;

  const rawIp =
    headerVal('cf-connecting-ip') ||
    headerVal('true-client-ip') ||
    headerVal('x-real-ip') ||
    firstForwarded ||
    req.ip ||
    req.socket?.remoteAddress ||
    null;

  const ipAddress = rawIp ? normalizeIp(rawIp).slice(0, 100) : null;

  const proxyCountry = formatCountryCodeOrName(
    headerVal('cf-ipcountry') ||
      headerVal('x-vercel-ip-country') ||
      headerVal('cloudfront-viewer-country') ||
      headerVal('x-country-code')
  );

  const rawUa = headerVal('user-agent');
  const userAgent = rawUa ? rawUa.slice(0, 480) : null;

  return { ipAddress, proxyCountry, userAgent };
}

export async function resolveIpLocation(
  ipAddress?: string | null,
  proxyCountry?: string | null
): Promise<GeoInfo> {
  if (!ipAddress) {
    return { country: proxyCountry || null, city: null, isp: null };
  }
  const cleanIp = normalizeIp(ipAddress);
  if (isPrivateOrLocalIp(cleanIp)) {
    return { country: 'Local Network', city: 'Localhost / LAN', isp: null };
  }

  const now = Date.now();
  const cached = geoCache.get(cleanIp);
  if (cached && cached.expiresAt > now) {
    return {
      country: cached.data.country || proxyCountry || null,
      city: cached.data.city,
      isp: cached.data.isp,
    };
  }

  let geo: GeoInfo = { country: proxyCountry || null, city: null, isp: null };
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    const resp = await fetch(`https://ipwho.is/${encodeURIComponent(cleanIp)}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    }).finally(() => clearTimeout(timer));

    if (resp.ok) {
      const json: any = await resp.json();
      if (json && json.success !== false) {
        const countryName = json.country
          ? json.country_code
            ? `${json.country} (${json.country_code})`
            : String(json.country)
          : proxyCountry || null;
        const cityParts = [json.city, json.region].filter(
          (v) => typeof v === 'string' && v.trim().length > 0
        );
        const cityStr = cityParts.length > 0 ? Array.from(new Set(cityParts)).join(', ') : null;
        const ispStr = json.connection?.isp || json.connection?.org || null;

        geo = {
          country: countryName ? countryName.slice(0, 180) : null,
          city: cityStr ? cityStr.slice(0, 180) : null,
          isp: ispStr ? String(ispStr).slice(0, 180) : null,
        };
      }
    }
  } catch {
    // Non-fatal fallback to proxyCountry if external lookup times out or fails
  }

  if (geoCache.size >= MAX_GEO_CACHE_SIZE) {
    const firstKey = geoCache.keys().next().value;
    if (firstKey) geoCache.delete(firstKey);
  }
  geoCache.set(cleanIp, { data: geo, expiresAt: now + GEO_CACHE_TTL_MS });
  return geo;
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

    let country = input.country ?? null;
    let city = input.city ?? null;
    let isp = input.isp ?? null;
    if (input.ipAddress && (!country || !city)) {
      const geo = await resolveIpLocation(input.ipAddress, input.proxyCountry);
      country = country || geo.country;
      city = city || geo.city;
      isp = isp || geo.isp;
    }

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
        ipAddress: input.ipAddress ? input.ipAddress.slice(0, 180) : null,
        country: country ? country.slice(0, 180) : null,
        city: city ? city.slice(0, 180) : null,
        isp: isp ? isp.slice(0, 180) : null,
        userAgent: input.userAgent ? input.userAgent.slice(0, 500) : null,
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
  // Ignore unauthenticated 404 scanner/bot probes and 429 rate-limit blocks so floods don't fill SystemErrorLog
  if (statusCode === 404 && !(req as any).user) return true;
  if (statusCode === 429) return true;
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
        const clientCtx = extractClientContext(req);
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
          ipAddress: clientCtx.ipAddress,
          proxyCountry: clientCtx.proxyCountry,
          userAgent: clientCtx.userAgent,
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
        const clientCtx = extractClientContext(req);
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
          ipAddress: clientCtx.ipAddress,
          proxyCountry: clientCtx.proxyCountry,
          userAgent: clientCtx.userAgent,
          errorMessage: dbErr?.detailMessage || capturedErr?.message || res.statusMessage || `HTTP ${res.statusCode}`,
          stackTrace: dbErr?.stackTrace || capturedErr?.stack || null,
          requestSummary: buildRequestSummary(req),
        });
      }
    });

    next();
  });
}
