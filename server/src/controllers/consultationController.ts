import { Request, Response, NextFunction } from 'express';
import { prisma } from '../db';
import { getPatientPreviousPendingBalance, hasPaymentCollectedDuringVisit } from '../utils/paymentStatusHelper';
import { getEffectiveVisitTimestamp } from '../utils/visitDateHelper';

export const getConsultationByVisitId = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const visitId = req.params.visitId as string;
    const consultation = await prisma.consultation.findUnique({
      where: { visitId }
    });
    if (!consultation) return res.status(404).json({ error: 'Consultation not found for this visit' });
    return res.json(consultation);
  } catch (error) {
    next(error);
  }
};

export const createConsultation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { visitId, reasonForVisit, clinicalNotes, consultationFee, treatmentFee, consultationWaiverReason, treatmentWaiverReason } = req.body;
    const doctorId = (req as any).user.staffId;

    if (!doctorId) {
      return res.status(403).json({ error: 'Authenticated user is not linked to a staff record' });
    }

    const visit = await prisma.visit.findUnique({ where: { id: visitId } });
    if (!visit) return res.status(404).json({ error: 'Visit not found' });

    if (visit.status !== 'WITH_DOCTOR') {
      if (['WAITING', 'CALLED', 'ARRIVED'].includes(visit.status)) {
        await prisma.visit.update({
          where: { id: visitId },
          data: { status: 'WITH_DOCTOR', doctorId: doctorId || visit.doctorId }
        });
        await prisma.queueEntry.updateMany({
          where: { visitId },
          data: { status: 'In Progress', assignedDoctorId: doctorId || visit.doctorId }
        });
      } else {
        return res.status(409).json({ error: 'Visit is not in WITH_DOCTOR state' });
      }
    }

    if (consultationFee !== undefined && consultationFee < 0) {
      return res.status(400).json({ error: 'Consultation fee cannot be negative' });
    }
    if (treatmentFee !== undefined && treatmentFee < 0) {
      return res.status(400).json({ error: 'Treatment fee cannot be negative' });
    }

    // Check for duplicate consultation
    const existing = await prisma.consultation.findUnique({ where: { visitId } });
    if (existing) {
      return res.status(409).json({ error: 'Consultation already exists for this visit' });
    }

    const result = await prisma.$transaction(async (tx) => {
      const finalTreatmentFee = (treatmentFee !== undefined && treatmentFee !== null && treatmentFee > 0)
        ? treatmentFee
        : (visit.treatmentFee || 0);

      const backdateTs = getEffectiveVisitTimestamp(visit);
      const consultation = await tx.consultation.create({
        data: {
          visitId,
          doctorId,
          reasonForVisit,
          clinicalNotes,
          consultationFee: consultationFee || 0,
          treatmentFee: finalTreatmentFee,
          consultationWaiverReason: consultationWaiverReason || null,
          treatmentWaiverReason: treatmentWaiverReason || null,
          status: 'In Progress',
          ...(backdateTs ? { createdAt: backdateTs } : {})
        }
      });

      // Link to Visit
      await tx.visit.update({
        where: { id: visitId },
        data: { 
          ...(reasonForVisit ? { reasonForVisit } : {}),
          consultationFee: consultationFee || 0,
          treatmentFee: finalTreatmentFee,
          amountDue: Math.round((consultationFee || 0) + finalTreatmentFee + (visit.medicineCost || 0))
        }
      });

      return consultation;
    });

    return res.status(201).json(result);
  } catch (error) {
    next(error);
  }
};

export const updateConsultation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const { reasonForVisit, clinicalNotes, consultationFee, treatmentFee, consultationWaiverReason, treatmentWaiverReason } = req.body;
    const doctorId = (req as any).user.staffId;
    const userRole = (req as any).user?.role;

    const existing = await prisma.consultation.findUnique({ where: { id }, include: { visit: true } });
    if (!existing) return res.status(404).json({ error: 'Consultation not found' });

    const isHeadDoctor = userRole === 'Head Doctor';
    const isAssignedDoctor = existing.visit?.doctorId === doctorId;
    const isOwner = existing.doctorId === doctorId;

    if (!isOwner && !isHeadDoctor && !isAssignedDoctor) {
      return res.status(403).json({ error: 'You are not the owner of this consultation' });
    }

    if (existing.status === 'Completed' && existing.visit?.status !== 'WITH_DOCTOR') {
      return res.status(409).json({ error: 'Cannot edit a completed consultation' });
    }

    if (consultationFee !== undefined && consultationFee < 0) {
      return res.status(400).json({ error: 'Consultation fee cannot be negative' });
    }
    if (treatmentFee !== undefined && treatmentFee < 0) {
      return res.status(400).json({ error: 'Treatment fee cannot be negative' });
    }

    const result = await prisma.$transaction(async (tx) => {
      const consultation = await tx.consultation.update({
        where: { id },
        data: {
          ...(isAssignedDoctor && existing.doctorId !== doctorId ? { doctorId } : {}),
          ...(existing.status === 'Completed' && existing.visit?.status === 'WITH_DOCTOR' ? { status: 'In Progress' } : {}),
          reasonForVisit,
          clinicalNotes,
          consultationFee,
          treatmentFee,
          ...(consultationWaiverReason !== undefined && { consultationWaiverReason }),
          ...(treatmentWaiverReason !== undefined && { treatmentWaiverReason })
        }
      });

      const visitUpdates: any = {};
      if (reasonForVisit !== undefined && reasonForVisit.trim()) {
        visitUpdates.reasonForVisit = reasonForVisit.trim();
      }
      if (consultationFee !== undefined || treatmentFee !== undefined) {
        const finalConsultationFee = consultationFee !== undefined ? consultationFee : existing.consultationFee;
        const finalTreatmentFee = treatmentFee !== undefined ? treatmentFee : existing.treatmentFee;
        visitUpdates.consultationFee = finalConsultationFee;
        visitUpdates.treatmentFee = finalTreatmentFee;
        visitUpdates.amountDue = Math.round(finalConsultationFee + (finalTreatmentFee || 0) + (existing.visit.medicineCost || 0));
      }
      if (req.body.auditAmount !== undefined) {
        visitUpdates.auditAmount = req.body.auditAmount !== null && Number(req.body.auditAmount) > 0 ? Number(req.body.auditAmount) : null;
      }

      if (Object.keys(visitUpdates).length > 0) {
        await tx.visit.update({
          where: { id: existing.visitId },
          data: visitUpdates
        });
      }

      return consultation;
    });

    return res.json(result);
  } catch (error) {
    next(error);
  }
};

export const completeConsultation = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const visitId = req.params.visitId as string;
    const doctorId = (req as any).user.staffId;

    const visit = await prisma.visit.findUnique({
      where: { id: visitId },
      include: { consultation: true, prescription: { include: { items: true } }, dispensing: true, payments: true, queueEntry: true }
    });

    if (!visit) return res.status(404).json({ error: 'Visit not found' });

    if (visit.status !== 'WITH_DOCTOR') {
      return res.status(409).json({ error: 'Visit is not in WITH_DOCTOR state' });
    }

    // Check doctor ownership if consultation exists (Head Doctor, original creator, or currently assigned transferred doctor)
    const isHeadDoctor = req.user?.role === 'Head Doctor';
    const isOwner = visit.consultation?.doctorId === doctorId;
    const isAssignedDoctor = visit.doctorId === doctorId || visit.queueEntry?.assignedDoctorId === doctorId;
    if (visit.consultation && !isHeadDoctor && !isOwner && !isAssignedDoctor) {
      return res.status(403).json({ error: 'You are not the doctor for this consultation' });
    }

    const rawPaymentOwner = req.body?.paymentOwner;
    if (rawPaymentOwner && rawPaymentOwner !== 'RECEPTION' && rawPaymentOwner !== 'DOCTOR') {
      return res.status(400).json({ error: 'paymentOwner must be either RECEPTION or DOCTOR' });
    }
    const paymentOwner = rawPaymentOwner === 'DOCTOR' ? 'DOCTOR' : 'RECEPTION';

    const rawAuditAmount = req.body?.auditAmount;
    const auditAmount = rawAuditAmount !== undefined && rawAuditAmount !== null && rawAuditAmount !== ''
      ? Number(rawAuditAmount)
      : undefined;

    const result = await prisma.$transaction(async (tx) => {
      // 1. Finalize Consultation if exists (ensure ownership reflects assigned/completing doctor)
      if (visit.consultation) {
        await tx.consultation.update({
          where: { id: visit.consultation.id },
          data: {
            status: 'Completed',
            ...(visit.doctorId ? { doctorId: visit.doctorId } : doctorId ? { doctorId } : {})
          }
        });
      }

      // 2. Finalize Prescription if exists
      if (visit.prescription) {
        await tx.prescription.update({
          where: { id: visit.prescription.id },
          data: {
            status: 'Finalized',
            ...(visit.doctorId ? { doctorId: visit.doctorId } : doctorId ? { doctorId } : {})
          }
        });
      }

      // 3. Compute accurate medicine cost from prescription items
      let medCost = visit.medicineCost || 0;
      if (visit.prescription?.items && visit.prescription.items.length > 0) {
        const medIds = visit.prescription.items.map((i: any) => i.medicineId);
        const meds = await tx.medicine.findMany({ where: { id: { in: medIds } } });
        medCost = visit.prescription.items.reduce((sum: number, item: any) => {
          const m = meds.find(med => med.id === item.medicineId);
          return sum + (item.quantity * (m?.unitPrice || 0));
        }, 0);
      }
      const discount = visit.discount || 0;
      const finalAmountDue = Math.max(0, Math.round((visit.consultationFee || 0) + (visit.treatmentFee || 0) + medCost - discount));
      const hasPendingPrescription = (visit.prescription?.items?.length ?? 0) > 0 && !visit.dispensing;
      const totalPaid = (visit.payments || []).reduce((sum: number, p: any) => sum + (p.amount || 0), 0);
      const hasOwnBalanceDue = finalAmountDue > totalPaid;
      let hasUncollectedPreviousBalance = false;
      if (paymentOwner !== 'DOCTOR' && !hasOwnBalanceDue && !hasPendingPrescription) {
        const [previousPendingBalance, paidDuringVisit] = await Promise.all([
          getPatientPreviousPendingBalance(tx, visit.patientId, visit.id),
          hasPaymentCollectedDuringVisit(tx, visit.id),
        ]);
        hasUncollectedPreviousBalance = previousPendingBalance > 0 && !paidDuringVisit;
      }
      const isAutoCompleted = !hasPendingPrescription && (paymentOwner === 'DOCTOR' || (!hasOwnBalanceDue && !hasUncollectedPreviousBalance));
      const nextVisitStatus = isAutoCompleted
        ? 'COMPLETED'
        : hasUncollectedPreviousBalance
          ? 'READY_FOR_PAYMENT'
          : 'READY_FOR_RECEPTION';
      const nextQueueStatus = isAutoCompleted ? 'Completed' : 'Ready at Reception';

      // 4. Transition Visit atomically with paymentOwner, medicineCost, and amountDue
      const updatedVisit = await tx.visit.update({
        where: { id: visitId },
        data: { 
          status: nextVisitStatus,
          paymentOwner,
          medicineCost: medCost,
          amountDue: finalAmountDue,
          ...(auditAmount !== undefined && { auditAmount: auditAmount > 0 ? auditAmount : null })
        }
      });

      // 4. Transition Queue
      if (visit.queueEntry) {
        await tx.queueEntry.update({
          where: { id: visit.queueEntry.id },
          data: { status: nextQueueStatus }
        });
      }

      return updatedVisit;
    });

    // Asynchronously queue digital prescription notification if prescription exists
    if (visit.prescription) {
      const { NotificationService } = await import('../services/communication/NotificationService');
      NotificationService.requestNotification({
        type: 'PRESCRIPTION',
        patientId: visit.patientId,
        entityType: 'VISIT',
        entityId: visit.id,
        variables: {
          doctorName: req.user?.username || 'Doctor',
          date: new Date().toLocaleDateString('en-IN'),
        },
      }).catch((err) => console.error('[Notification] Failed to queue prescription notification:', err.message));
    }

    return res.json({ message: 'Consultation completed successfully', visit: result });
  } catch (error) {
    next(error);
  }
};
