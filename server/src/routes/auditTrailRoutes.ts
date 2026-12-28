import express from 'express';
import {
  getAuditTrailPatients,
  getAuditTrailPatientDetail,
  updateVisitAuditAmount,
  updatePatientAuditTotal,
  downloadPatientAuditPDF
} from '../controllers/auditTrailController';
import { requireAuth, requireRole } from '../middleware/authMiddleware';

const router = express.Router();

// Strictly Head Doctor only
router.use(requireAuth, requireRole('Head Doctor'));

router.get('/patients', getAuditTrailPatients);
router.get('/patients/:patientId', getAuditTrailPatientDetail);
router.get('/patients/:patientId/pdf', downloadPatientAuditPDF);
router.patch('/patients/:patientId/audit-total', updatePatientAuditTotal);
router.patch('/visits/:visitId', updateVisitAuditAmount);

export default router;
