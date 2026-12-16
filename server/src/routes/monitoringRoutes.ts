import { Router } from 'express';
import {
  reportClientError,
  getMonitoringOverview,
  getSystemErrors,
  toggleResolveError,
  resolveAllErrors,
  clearResolvedErrors,
  triggerTestError,
  getDbTables,
  getDbTablePreview,
  runReadOnlyDbQuery,
  getDbDiagnostics,
  downloadDbBackup,
} from '../controllers/monitoringController';
import { requireAuth, requireRole } from '../middleware/authMiddleware';
import { clientErrorLimiter } from '../middleware/rateLimiters';

const router = Router();

// Frontend crash/unhandled error reporter
router.post('/client-error', clientErrorLimiter, reportClientError);

// Strictly Head Doctor only monitoring endpoints
router.get('/overview', requireAuth, requireRole('Head Doctor'), getMonitoringOverview);
router.get('/errors', requireAuth, requireRole('Head Doctor'), getSystemErrors);
router.patch('/errors/resolve-all', requireAuth, requireRole('Head Doctor'), resolveAllErrors);
router.patch('/errors/:id/resolve', requireAuth, requireRole('Head Doctor'), toggleResolveError);
router.delete('/errors/resolved', requireAuth, requireRole('Head Doctor'), clearResolvedErrors);
router.post('/test-error', requireAuth, requireRole('Head Doctor'), triggerTestError);

// Safe Read-Only Database Explorer & Diagnostics (Head Doctor only)
router.get('/db/tables', requireAuth, requireRole('Head Doctor'), getDbTables);
router.get('/db/tables/:tableName', requireAuth, requireRole('Head Doctor'), getDbTablePreview);
router.post('/db/query', requireAuth, requireRole('Head Doctor'), runReadOnlyDbQuery);
router.get('/db/diagnostics', requireAuth, requireRole('Head Doctor'), getDbDiagnostics);
router.get('/db/backup', requireAuth, requireRole('Head Doctor'), downloadDbBackup);

export default router;
