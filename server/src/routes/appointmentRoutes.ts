import { Router } from 'express';
import { requireAuth, requireRole } from '../middleware/authMiddleware';
import { validateRequest } from '../middleware/validateRequest';
import { createAppointmentSchema, updateAppointmentSchema } from '../schemas/appointmentSchema';
import {
  getAppointments,
  getTodaySpecialtyAppointmentAlerts,
  getAppointmentById,
  createAppointment,
  updateAppointment,
  exportAppointments
} from '../controllers/appointmentController';

const router = Router();

router.use(requireAuth);

// Enabled for Head Doctor, Duty Doctor, and Receptionist
router.get('/export', requireRole('Head Doctor', 'Duty Doctor', 'Receptionist'), exportAppointments);
router.get('/today-specialty-alerts', requireRole('Head Doctor', 'Duty Doctor', 'Receptionist'), getTodaySpecialtyAppointmentAlerts);
router.get('/', requireRole('Head Doctor', 'Duty Doctor', 'Receptionist'), getAppointments);
router.get('/:id', requireRole('Head Doctor', 'Duty Doctor', 'Receptionist'), getAppointmentById);
router.post('/', requireRole('Head Doctor', 'Duty Doctor', 'Receptionist'), validateRequest(createAppointmentSchema), createAppointment);
router.patch('/:id', requireRole('Head Doctor', 'Duty Doctor', 'Receptionist'), validateRequest(updateAppointmentSchema), updateAppointment);

export default router;
