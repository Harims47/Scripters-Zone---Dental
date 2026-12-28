import { Request, Response, NextFunction } from 'express';
import { prisma } from '../db';
import { parseDateRange, buildPrismaDateFilter } from '../utils/dateRangeHelper';
import { generatePatientAuditPDF } from '../services/documentService';
import { getClinicBranding } from '../services/pdf/clinicBranding';
import { resolveHeadDoctorDetails } from '../utils/headDoctorHelper';

function resolveProceduresForVisit(visit: any): Array<{ name: string; category: string; teeth?: string | null }> {
  const seen = new Set<string>();
  const list: Array<{ name: string; category: string; teeth?: string | null }> = [];

  const pushItem = (item: any) => {
    if (!item) return;
    const name = item.catalogItem?.name || item.name || 'Clinical Procedure';
    const category = item.catalogItem?.category || 'General';
    const teeth = item.toothNumbers || (item.toothNumber ? String(item.toothNumber) : null);
    const key = `${name}::${teeth || ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    list.push({ name, category, teeth });
  };

  (visit.completedTreatmentItems || []).forEach(pushItem);
  (visit.treatmentSessions || []).forEach((s: any) => {
    if (s.treatmentPlanItem) pushItem(s.treatmentPlanItem);
  });

  if (list.length === 0 && visit.reasonForVisit) {
    list.push({
      name: visit.reasonForVisit,
      category: 'Consultation',
      teeth: null
    });
  }

  return list;
}

export const getAuditTrailPatients = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const search = ((req.query.search as string) || '').trim();
    const startDateStr = req.query.startDate as string | undefined;
    const endDateStr = req.query.endDate as string | undefined;
    const page = Math.max(1, parseInt((req.query.page as string) || '1', 10) || 1);
    const limit = Math.max(1, Math.min(200, parseInt((req.query.limit as string) || '20', 10) || 20));
    const skip = (page - 1) * limit;

    const { startDate, endDate } = parseDateRange(startDateStr, endDateStr);
    const dateFilter = buildPrismaDateFilter(startDate, endDate);

    const visitWhere: any = { status: { not: 'CANCELLED' } };
    if (dateFilter) visitWhere.createdAt = dateFilter;

    const patientWhere: any = {
      visits: { some: visitWhere }
    };

    if (search) {
      patientWhere.OR = [
        { name: { contains: search } },
        { phone: { contains: search } },
        { id: { contains: search } }
      ];
    }

    const matchingPatients = await prisma.patient.findMany({
      where: patientWhere,
      include: {
        visits: {
          where: visitWhere,
          include: {
            payments: {
              where: { status: { in: ['Completed', 'Paid'] } },
              select: { id: true, amount: true, method: true }
            }
          },
          orderBy: { createdAt: 'desc' }
        }
      },
      orderBy: { updatedAt: 'desc' }
    });

    let totalVisitsSum = 0;
    let actualBilledTotal = 0;
    let actualPaidTotal = 0;
    let auditConfiguredVisits = 0;
    let auditTotalAmount = 0;

    const mapped = matchingPatients.map((p) => {
      const visitsList = p.visits || [];
      let pBilled = 0;
      let pPaid = 0;
      let pAuditTotal = 0;
      let pAuditConfigured = 0;

      for (const v of visitsList) {
        const due = v.amountDue || 0;
        const paid = (v.payments || []).reduce((s, pm) => s + (pm.amount || 0), 0);
        const hasAudit = v.auditAmount !== null && v.auditAmount !== undefined && v.auditAmount > 0;
        const effectiveAudit = hasAudit ? Number(v.auditAmount) : due;

        pBilled += due;
        pPaid += paid;
        pAuditTotal += effectiveAudit;
        if (hasAudit) pAuditConfigured += 1;
      }

      totalVisitsSum += visitsList.length;
      actualBilledTotal += pBilled;
      actualPaidTotal += pPaid;
      auditConfiguredVisits += pAuditConfigured;
      auditTotalAmount += pAuditTotal;

      const lastVisit = visitsList[0]?.visitDate || visitsList[0]?.createdAt || p.updatedAt;

      return {
        patientId: p.id,
        name: p.name,
        phone: p.phone || '—',
        age: p.age ?? null,
        gender: p.gender || '—',
        registeredDate: p.createdAt.toISOString(),
        lastVisitDate: new Date(lastVisit).toISOString(),
        totalVisits: visitsList.length,
        actualBilled: Math.round(pBilled * 100) / 100,
        actualPaid: Math.round(pPaid * 100) / 100,
        auditConfiguredCount: pAuditConfigured,
        auditTotal: Math.round(pAuditTotal * 100) / 100
      };
    });

    mapped.sort((a, b) => b.lastVisitDate.localeCompare(a.lastVisitDate));

    const totalRecords = mapped.length;
    const paginated = mapped.slice(skip, skip + limit);

    return res.json({
      summary: {
        totalPatients: totalRecords,
        totalVisits: totalVisitsSum,
        actualBilledTotal: Math.round(actualBilledTotal * 100) / 100,
        actualPaidTotal: Math.round(actualPaidTotal * 100) / 100,
        auditConfiguredVisits,
        auditTotalAmount: Math.round(auditTotalAmount * 100) / 100
      },
      data: paginated,
      pagination: {
        currentPage: page,
        pageSize: limit,
        totalRecords,
        totalPages: Math.ceil(totalRecords / limit) || 1
      }
    });
  } catch (error) {
    next(error);
  }
};

export const getAuditTrailPatientDetail = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const patientId = req.params.patientId as string;

    const patient = await prisma.patient.findUnique({
      where: { id: patientId }
    });

    if (!patient) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    const [visits, staffMembers] = await Promise.all([
      prisma.visit.findMany({
        where: {
          patientId,
          status: { not: 'CANCELLED' }
        },
        include: {
          consultation: true,
          payments: {
            orderBy: { createdAt: 'asc' }
          },
          completedTreatmentItems: {
            include: { catalogItem: true }
          },
          treatmentSessions: {
            include: {
              treatmentPlanItem: {
                include: { catalogItem: true }
              }
            }
          },
          dispensing: {
            include: {
              items: {
                include: { medicine: true }
              }
            }
          }
        },
        orderBy: { createdAt: 'desc' }
      }),
      prisma.staff.findMany({ select: { id: true, name: true } })
    ]);

    const staffMap = new Map(staffMembers.map(s => [s.id, s.name]));
    const totalCount = visits.length;

    const visitRows = visits.map((v, idx) => {
      const completedPayments = (v.payments || []).filter(
        (p) => !p.status || p.status === 'Completed' || p.status === 'Paid'
      );
      const totalPaidOnVisit = Math.round(
        completedPayments.reduce((sum, p) => sum + (p.amount || 0), 0) * 100
      ) / 100;
      const amountDue = Math.round((v.amountDue || 0) * 100) / 100;
      const balance = Math.max(0, Math.round((amountDue - totalPaidOnVisit) * 100) / 100);
      const hasAudit = v.auditAmount !== null && v.auditAmount !== undefined && v.auditAmount > 0;
      const effectiveAuditAmount = hasAudit ? Number(v.auditAmount) : amountDue;

      const medicineCost = v.medicineCost ?? (v.dispensing?.items || []).reduce(
        (sum, item) => sum + ((item.dispensedQuantity ?? item.prescribedQuantity ?? 0) * (item.medicine?.unitPrice || 0)),
        0
      );

      const medicines = (v.dispensing?.items || [])
        .map((item) => {
          const qty = item.dispensedQuantity ?? item.prescribedQuantity ?? 0;
          const unitPrice = item.medicine?.unitPrice || 0;
          return {
            name: item.medicine?.name || 'Medicine',
            quantity: qty,
            unitPrice,
            total: Math.round(qty * unitPrice * 100) / 100
          };
        })
        .filter((m) => m.quantity > 0);

      const visitDateIso = new Date(v.visitDate || v.createdAt).toISOString();

      return {
        id: v.id,
        visitNumber: totalCount - idx,
        visitDate: visitDateIso,
        status: v.status,
        visitType: v.appointmentId ? 'Appointment' : 'Walk-in',
        doctorName: v.doctorId ? (staffMap.get(v.doctorId) || 'Doctor') : '—',
        reasonForVisit: v.reasonForVisit || v.consultation?.reasonForVisit || '—',
        clinicalNotes: v.consultation?.clinicalNotes || '',
        consultationFee: v.consultationFee || 0,
        treatmentFee: v.treatmentFee || 0,
        medicineCost: Math.round(medicineCost * 100) / 100,
        discount: v.discount || 0,
        discountReason: v.discountReason || null,
        amountDue,
        totalPaid: totalPaidOnVisit,
        balance,
        auditAmount: v.auditAmount ?? null,
        effectiveAuditAmount: Math.round(effectiveAuditAmount * 100) / 100,
        treatments: resolveProceduresForVisit(v),
        medicines,
        payments: completedPayments.map((p) => ({
          id: p.id,
          receiptNo: `RCPT-${p.id.substring(0, 8).toUpperCase()}`,
          amount: p.amount,
          method: p.method || 'Cash',
          date: p.date || visitDateIso,
          notes: p.notes || null,
          isCrossVisitCollection: Boolean(p.collectedDuringVisitId && p.collectedDuringVisitId !== v.id)
        })),
        canDownloadReceipt: totalPaidOnVisit > 0 || hasAudit || amountDue === 0
      };
    });

    const actualBilledTotal = visitRows.reduce((s, r) => s + r.amountDue, 0);
    const actualPaidTotal = visitRows.reduce((s, r) => s + r.totalPaid, 0);
    const auditTotal = visitRows.reduce((s, r) => s + r.effectiveAuditAmount, 0);
    const hasCustomAudit = visitRows.some(r => r.auditAmount !== null && r.auditAmount > 0);

    return res.json({
      patient: {
        id: patient.id,
        name: patient.name,
        phone: patient.phone || '—',
        age: patient.age ?? null,
        gender: patient.gender || '—',
        address: patient.address || '—',
        registeredDate: patient.createdAt.toISOString(),
        totalVisits: visitRows.length,
        actualBilledTotal: Math.round(actualBilledTotal * 100) / 100,
        actualPaidTotal: Math.round(actualPaidTotal * 100) / 100,
        auditTotal: Math.round(auditTotal * 100) / 100,
        hasCustomAudit
      },
      visits: visitRows
    });
  } catch (error) {
    next(error);
  }
};

export const updateVisitAuditAmount = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const visitId = req.params.visitId as string;
    const { auditAmount } = req.body;

    let normalizedAudit: number | null = null;
    if (auditAmount !== null && auditAmount !== undefined && auditAmount !== '') {
      const parsed = Number(auditAmount);
      if (isNaN(parsed) || parsed < 0 || !isFinite(parsed)) {
        return res.status(400).json({ error: 'Audit amount must be a valid non-negative number.' });
      }
      normalizedAudit = parsed > 0 ? Math.round(parsed * 100) / 100 : null;
    }

    const existing = await prisma.visit.findUnique({ where: { id: visitId } });
    if (!existing) {
      return res.status(404).json({ error: 'Visit not found' });
    }

    const updated = await prisma.visit.update({
      where: { id: visitId },
      data: { auditAmount: normalizedAudit },
      select: { id: true, auditAmount: true, amountDue: true }
    });

    return res.json({
      success: true,
      visit: updated
    });
  } catch (error) {
    next(error);
  }
};

export const updatePatientAuditTotal = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const patientId = req.params.patientId as string;
    const { auditTotal } = req.body;

    let targetTotal: number | null = null;
    if (auditTotal !== null && auditTotal !== undefined && auditTotal !== '') {
      const parsed = Number(auditTotal);
      if (isNaN(parsed) || parsed < 0 || !isFinite(parsed)) {
        return res.status(400).json({ error: 'Overall audit total must be a valid non-negative number.' });
      }
      targetTotal = parsed > 0 ? Math.round(parsed * 100) / 100 : null;
    }

    const visits = await prisma.visit.findMany({
      where: {
        patientId,
        status: { not: 'CANCELLED' }
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true, amountDue: true }
    });

    if (visits.length === 0) {
      return res.status(404).json({ error: 'No active visits found for this patient.' });
    }

    await prisma.$transaction(async (tx) => {
      if (targetTotal === null) {
        await tx.visit.updateMany({
          where: { patientId, status: { not: 'CANCELLED' } },
          data: { auditAmount: null }
        });
        return;
      }

      const billableVisits = visits.filter(v => (v.amountDue || 0) > 0);
      const targets = billableVisits.length > 0 ? billableVisits : visits;
      const baseSum = targets.reduce((s, v) => s + (v.amountDue || 0), 0);

      let running = 0;
      const allocations = new Map<string, number>();
      targets.forEach((v, idx) => {
        const isLast = idx === targets.length - 1;
        let share: number;
        if (isLast) {
          share = Math.max(0, Math.round((targetTotal! - running) * 100) / 100);
        } else if (baseSum > 0) {
          share = Math.round(((v.amountDue || 0) / baseSum) * targetTotal!);
        } else {
          share = Math.round(targetTotal! / targets.length);
        }
        running += share;
        allocations.set(v.id, share);
      });

      for (const v of visits) {
        const alloc = allocations.get(v.id);
        await tx.visit.update({
          where: { id: v.id },
          data: { auditAmount: alloc !== undefined && alloc > 0 ? alloc : null }
        });
      }
    });

    return res.json({
      success: true,
      auditTotal: targetTotal
    });
  } catch (error) {
    next(error);
  }
};

export const downloadPatientAuditPDF = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const patientId = req.params.patientId as string;

    const patient = await prisma.patient.findUnique({ where: { id: patientId } });
    if (!patient) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    const [visits, staffMembers, branding, headDoctor] = await Promise.all([
      prisma.visit.findMany({
        where: { patientId, status: { not: 'CANCELLED' } },
        include: {
          consultation: true,
          payments: { orderBy: { createdAt: 'asc' } },
          completedTreatmentItems: { include: { catalogItem: true } },
          treatmentSessions: { include: { treatmentPlanItem: { include: { catalogItem: true } } } },
          dispensing: { include: { items: { include: { medicine: true } } } }
        },
        orderBy: { createdAt: 'asc' }
      }),
      prisma.staff.findMany({ select: { id: true, name: true } }),
      Promise.resolve(getClinicBranding()),
      resolveHeadDoctorDetails()
    ]);

    if (visits.length === 0) {
      return res.status(400).json({ error: 'No active visits recorded for this patient.' });
    }

    const staffMap = new Map(staffMembers.map(s => [s.id, s.name]));

    const visitPdfRows = visits.map((v, idx) => {
      const procedures = resolveProceduresForVisit(v)
        .map(p => `${p.name}${p.teeth ? ` (#${p.teeth})` : ''}`);
      const medicines = (v.dispensing?.items || [])
        .filter(item => (item.dispensedQuantity ?? item.prescribedQuantity ?? 0) > 0)
        .map(item => `${item.medicine?.name || 'Medicine'} × ${item.dispensedQuantity ?? item.prescribedQuantity}`);

      const parts: string[] = [];
      if ((v.consultationFee || 0) > 0) parts.push('Consultation & Examination');
      if (procedures.length > 0) parts.push(procedures.join(', '));
      if (medicines.length > 0) parts.push(`Medicines: ${medicines.join(', ')}`);
      const description = parts.length > 0 ? parts.join(' | ') : (v.reasonForVisit || 'Dental Consultation');

      const validPayments = (v.payments || []).filter(
        p => !p.status || p.status === 'Completed' || p.status === 'Paid'
      );
      const uniqueMethods = Array.from(new Set(validPayments.map(p => p.method).filter(Boolean)));
      const paymentMethod = uniqueMethods.length > 0 ? uniqueMethods.join(' + ') : 'Cash';

      const hasAudit = v.auditAmount !== null && v.auditAmount !== undefined && v.auditAmount > 0;
      const amount = Math.round((hasAudit ? Number(v.auditAmount) : (v.amountDue || 0)) * 100) / 100;

      return {
        visitNumber: idx + 1,
        visitDate: new Date(v.visitDate || v.createdAt).toISOString(),
        doctorName: v.doctorId ? (staffMap.get(v.doctorId) || 'Doctor') : 'Dr. N MOHAMED RAFI B D S',
        description,
        paymentMethod,
        amount
      };
    });

    const overallAuditTotal = Math.round(visitPdfRows.reduce((s, r) => s + r.amount, 0) * 100) / 100;
    const statementNumber = `AUD-${patient.id.substring(0, 8).toUpperCase()}`;
    const latestVisitDate = visitPdfRows[visitPdfRows.length - 1]?.visitDate || new Date().toISOString();

    const pdfBuffer = await generatePatientAuditPDF({
      clinicName: branding.name,
      clinicAddress: branding.address,
      clinicPhone: branding.phone,
      statementNumber,
      statementDate: latestVisitDate,
      patientName: patient.name,
      patientAge: patient.age ?? undefined,
      patientGender: patient.gender || undefined,
      patientPhone: patient.phone || undefined,
      registeredDate: patient.createdAt.toISOString(),
      headDoctor,
      totalVisits: visitPdfRows.length,
      overallAuditTotal,
      visits: visitPdfRows
    });

    const safeName = patient.name.replace(/\s+/g, '_');
    res.header('Content-Type', 'application/pdf');
    res.attachment(`${safeName}_overall_audit_${overallAuditTotal}.pdf`);
    return res.send(pdfBuffer);
  } catch (error) {
    next(error);
  }
};
