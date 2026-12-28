import { prisma } from '../db';
import { parseDateRange, buildPrismaDateFilter, getDateArrayBetween } from '../utils/dateRangeHelper';
import { deriveVisitPaymentLabel } from '../utils/paymentStatusHelper';
import { formatDateDMY } from './pdf/clinicBranding';
import { isMaterialCategory } from '../constants/supplierCatalog';

const MATERIAL_FORMS_LOWER = new Set([
  'material',
  'dental material',
  'consumable',
  'instrument / tool',
  'disposable',
  'equipment',
  'other material'
]);

function isMaterialMedicineItem(med?: { form?: string | null; category?: { name?: string | null } | null } | null): boolean {
  if (!med) return false;
  const formLower = (med.form || '').trim().toLowerCase();
  if (
    MATERIAL_FORMS_LOWER.has(formLower) ||
    formLower.includes('material') ||
    formLower.includes('equipment') ||
    formLower.includes('consumable') ||
    formLower.includes('instrument') ||
    formLower.includes('disposable')
  ) {
    return true;
  }
  return isMaterialCategory(med.category?.name || undefined);
}

function matchesItemTypeFilter(
  itemType: string | undefined,
  items?: Array<{ medicine?: { form?: string | null; category?: { name?: string | null } | null } | null }>,
  supplierCategories?: Array<{ medicineCategory?: { name?: string | null } | null }>
): boolean {
  const typeNorm = (itemType || 'all').toLowerCase();
  if (typeNorm !== 'medicine' && typeNorm !== 'material') return true;
  if (items && items.length > 0) {
    return typeNorm === 'material'
      ? items.some(i => isMaterialMedicineItem(i.medicine))
      : items.some(i => !isMaterialMedicineItem(i.medicine));
  }
  if (supplierCategories && supplierCategories.length > 0) {
    return typeNorm === 'material'
      ? supplierCategories.some(c => isMaterialCategory(c.medicineCategory?.name || undefined))
      : supplierCategories.some(c => !isMaterialCategory(c.medicineCategory?.name || undefined));
  }
  return false;
}

/**
 * 1. OVERVIEW REPORT
 */
export interface OverviewFilterParams {
  startDate?: string;
  endDate?: string;
  doctorId?: string;
  visitType?: string; // 'Walk-in' | 'Appointment'
}

export async function getOverviewReportData(params: OverviewFilterParams) {
  const { startDate, endDate, hasFilter } = parseDateRange(params.startDate, params.endDate);
  const dateFilter = buildPrismaDateFilter(startDate, endDate);

  const where: any = {};
  if (dateFilter) where.createdAt = dateFilter;
  if (params.doctorId && params.doctorId !== 'all') where.doctorId = params.doctorId;
  if (params.visitType === 'Walk-in') where.appointmentId = null;
  if (params.visitType === 'Appointment') where.appointmentId = { not: null };

  // Fetch visits in window for KPI metrics
  const visits = await prisma.visit.findMany({
    where,
    select: {
      id: true,
      patientId: true,
      doctorId: true,
      appointmentId: true,
      status: true,
      amountDue: true,
      createdAt: true,
      payments: {
        where: { status: 'Completed' },
        select: { amount: true }
      }
    },
    orderBy: { createdAt: 'asc' }
  });

  const totalVisits = visits.length;
  const completedVisits = visits.filter(v => v.status === 'COMPLETED').length;
  const cancelledVisits = visits.filter(v => v.status === 'CANCELLED').length;
  const walkInVisits = visits.filter(v => v.appointmentId === null).length;
  const appointmentVisits = visits.filter(v => v.appointmentId !== null).length;

  // New vs Existing logic:
  // Patient is NEW if their earliest-ever clinic visit is in this date range.
  // Patient is EXISTING if they have at least one visit strictly before startDate.
  // We collect all unique patient IDs from this batch of visits.
  const patientIds = Array.from(new Set(visits.map(v => v.patientId)));

  let newPatientIds = new Set<string>();
  if (patientIds.length > 0) {
    // For each patient in this batch, find their very first visit timestamp
    const firstVisits = await prisma.visit.groupBy({
      by: ['patientId'],
      where: { patientId: { in: patientIds } },
      _min: { createdAt: true }
    });

    for (const fv of firstVisits) {
      const minDate = fv._min.createdAt;
      if (minDate) {
        if (!startDate && !endDate) {
          // All time: all unique patients are new in this window
          newPatientIds.add(fv.patientId);
        } else {
          const isAfterStart = !startDate || minDate >= startDate;
          const isBeforeEnd = !endDate || minDate <= endDate;
          if (isAfterStart && isBeforeEnd) {
            newPatientIds.add(fv.patientId);
          }
        }
      }
    }
  }

  // Count visits by new vs existing patients
  // Each visit whose patient first visited in this window is from a new patient
  // (Or new patients count can be unique new patients seen)
  const newPatients = newPatientIds.size;
  const existingPatientVisits = visits.filter(v => !newPatientIds.has(v.patientId)).length;

  // Financial aggregates:
  // Exclude cancelled visits from amountDue/receivables per audit rules
  const activeVisits = visits.filter(v => v.status !== 'CANCELLED');
  const totalAmountDue = activeVisits.reduce((sum, v) => sum + (v.amountDue || 0), 0);

  // Authoritative revenue collected:
  // Note: Payments within the date range are queried directly from Payment model to avoid join inaccuracies
  const paymentWhere: any = { status: 'Completed' };
  if (dateFilter) paymentWhere.createdAt = dateFilter;
  if (params.doctorId && params.doctorId !== 'all') paymentWhere.visit = { doctorId: params.doctorId };

  const paymentAgg = await prisma.payment.aggregate({
    where: paymentWhere,
    _sum: { amount: true }
  });
  const totalAmountCollected = paymentAgg._sum.amount || 0;

  // Outstanding per-visit (capped at 0 min) for visits in the period
  let outstandingAmount = 0;
  for (const v of activeVisits) {
    const paidForVisit = v.payments.reduce((sum, p) => sum + p.amount, 0);
    const bal = Math.max(0, (v.amountDue || 0) - paidForVisit);
    outstandingAmount += bal;
  }

  // Daily Trend calculation
  // Group visits and payments by date (YYYY-MM-DD)
  let trendDays: string[] = [];
  if (startDate && endDate) {
    // Generate full contiguous date range
    trendDays = getDateArrayBetween(startDate, endDate);
  } else {
    // Collect distinct local dates from visits
    const dateSet = new Set<string>();
    visits.forEach(v => dateSet.add(v.createdAt.toLocaleDateString('en-CA')));
    trendDays = Array.from(dateSet).sort();
  }

  const visitsByDay: Record<string, typeof visits> = {};
  for (const v of visits) {
    const day = v.createdAt.toLocaleDateString('en-CA');
    if (!visitsByDay[day]) visitsByDay[day] = [];
    visitsByDay[day].push(v);
  }

  // Query payments by day for trend
  const allPaymentsInPeriod = await prisma.payment.findMany({
    where: paymentWhere,
    select: { amount: true, createdAt: true }
  });
  const paymentsByDay: Record<string, number> = {};
  for (const p of allPaymentsInPeriod) {
    const day = p.createdAt.toLocaleDateString('en-CA');
    paymentsByDay[day] = (paymentsByDay[day] || 0) + p.amount;
  }

  const dailyTrend = trendDays.map(dateStr => {
    const dayVisits = visitsByDay[dateStr] || [];
    const vCount = dayVisits.length;
    const wCount = dayVisits.filter(v => v.appointmentId === null).length;
    const aCount = dayVisits.filter(v => v.appointmentId !== null).length;
    const cCount = dayVisits.filter(v => v.status === 'COMPLETED').length;
    const cancCount = dayVisits.filter(v => v.status === 'CANCELLED').length;
    const newCount = dayVisits.filter(v => newPatientIds.has(v.patientId)).length;
    const existCount = vCount - newCount;

    const dayActive = dayVisits.filter(v => v.status !== 'CANCELLED');
    const dayDue = dayActive.reduce((sum, v) => sum + (v.amountDue || 0), 0);
    const dayCollected = paymentsByDay[dateStr] || 0;

    let dayOutstanding = 0;
    for (const v of dayActive) {
      const paid = v.payments.reduce((sum, p) => sum + p.amount, 0);
      dayOutstanding += Math.max(0, (v.amountDue || 0) - paid);
    }

    return {
      date: dateStr,
      visits: vCount,
      walkIns: wCount,
      appointments: aCount,
      newPatients: newCount,
      existingPatientVisits: existCount,
      completedVisits: cCount,
      cancelledVisits: cancCount,
      amountDue: Math.round(dayDue * 100) / 100,
      amountCollected: Math.round(dayCollected * 100) / 100,
      outstanding: Math.round(dayOutstanding * 100) / 100
    };
  });

  return {
    summary: {
      totalVisits,
      completedVisits,
      cancelledVisits,
      walkInVisits,
      appointmentVisits,
      newPatients,
      existingPatientVisits,
      totalAmountDue: Math.round(totalAmountDue * 100) / 100,
      totalAmountCollected: Math.round(totalAmountCollected * 100) / 100,
      outstandingAmount: Math.round(outstandingAmount * 100) / 100
    },
    trend: dailyTrend
  };
}

/**
 * 2. VISITS REPORT
 */
export interface VisitsFilterParams {
  startDate?: string;
  endDate?: string;
  doctorId?: string;
  status?: string;
  visitType?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export function buildVisitsWhereClause(params: VisitsFilterParams) {
  const { startDate, endDate } = parseDateRange(params.startDate, params.endDate);
  const dateFilter = buildPrismaDateFilter(startDate, endDate);

  const where: any = {};
  if (dateFilter) where.createdAt = dateFilter;
  if (params.doctorId && params.doctorId !== 'all') where.doctorId = params.doctorId;
  if (params.status && params.status !== 'all') where.status = params.status;
  if (params.visitType === 'Walk-in') where.appointmentId = null;
  if (params.visitType === 'Appointment') where.appointmentId = { not: null };

  if (params.search && params.search.trim()) {
    const s = params.search.trim();
    where.OR = [
      { id: { contains: s } },
      { reasonForVisit: { contains: s } },
      { patient: { name: { contains: s } } },
      { patient: { id: { contains: s } } }
    ];
  }

  return where;
}

export async function getVisitsReportData(params: VisitsFilterParams) {
  const page = Math.max(1, Number(params.page) || 1);
  const limit = Math.max(1, Math.min(10000, Number(params.limit) || 10));
  const skip = (page - 1) * limit;

  const where = buildVisitsWhereClause(params);

  // Summary counts for the filter criteria
  const { startDate, endDate } = parseDateRange(params.startDate, params.endDate);
  const summaryWhere: any = {};
  const dateFilter = buildPrismaDateFilter(startDate, endDate);
  if (dateFilter) summaryWhere.createdAt = dateFilter;
  if (params.doctorId && params.doctorId !== 'all') summaryWhere.doctorId = params.doctorId;

  const [totalVisits, completed, cancelled, walkIns, appointments] = await Promise.all([
    prisma.visit.count({ where: summaryWhere }),
    prisma.visit.count({ where: { ...summaryWhere, status: 'COMPLETED' } }),
    prisma.visit.count({ where: { ...summaryWhere, status: 'CANCELLED' } }),
    prisma.visit.count({ where: { ...summaryWhere, appointmentId: null } }),
    prisma.visit.count({ where: { ...summaryWhere, appointmentId: { not: null } } })
  ]);

  const [visits, totalRecords, summaryZeroDueVisits] = await Promise.all([
    prisma.visit.findMany({
      where,
      skip,
      take: limit,
      include: {
        patient: { select: { id: true, name: true } },
        payments: { where: { status: 'Completed' }, select: { amount: true } }
      },
      orderBy: { createdAt: 'desc' }
    }),
    prisma.visit.count({ where }),
    prisma.visit.findMany({
      where: {
        ...summaryWhere,
        status: { in: ['COMPLETED', 'READY_FOR_RECEPTION', 'READY_FOR_PAYMENT', 'PAID'] },
        amountDue: { lte: 0 },
        payments: { none: { status: 'Completed', amount: { gt: 0 } } }
      },
      select: { id: true, patientId: true, paymentOwner: true, createdAt: true }
    })
  ]);

  const visitPageIds = visits.map(v => v.id);
  const allRelevantPatientIds = Array.from(
    new Set([...visits.map(v => v.patientId), ...summaryZeroDueVisits.map(v => v.patientId)])
  );
  const allCheckVisitIds = Array.from(new Set([...visitPageIds, ...summaryZeroDueVisits.map(v => v.id)]));

  const [collectedViaVisits, openPrevVisitsForPatients] = await Promise.all([
    allCheckVisitIds.length > 0
      ? prisma.payment.findMany({
          where: {
            status: 'Completed',
            collectedDuringVisitId: { in: allCheckVisitIds }
          },
          select: { visitId: true, collectedDuringVisitId: true, amount: true }
        })
      : Promise.resolve([]),
    allRelevantPatientIds.length > 0
      ? prisma.visit.findMany({
          where: {
            patientId: { in: allRelevantPatientIds },
            status: { notIn: ['CANCELLED', 'COMPLETED'] },
            paymentOwner: { not: 'DOCTOR' }
          },
          select: {
            id: true,
            patientId: true,
            amountDue: true,
            createdAt: true,
            payments: { where: { status: 'Completed' }, select: { amount: true } }
          }
        })
      : Promise.resolve([])
  ]);

  const collectedMapByVisitId = new Map<string, number>();
  for (const cp of collectedViaVisits) {
    if (cp.collectedDuringVisitId && cp.visitId !== cp.collectedDuringVisitId) {
      collectedMapByVisitId.set(
        cp.collectedDuringVisitId,
        (collectedMapByVisitId.get(cp.collectedDuringVisitId) || 0) + (cp.amount || 0)
      );
    }
  }

  const hasOpenEarlierPendingForVisit = (patientId: string, visitId: string, visitCreatedAt: Date): boolean => {
    return openPrevVisitsForPatients.some(pv => {
      if (pv.patientId !== patientId || pv.id === visitId) return false;
      if (pv.createdAt > visitCreatedAt) return false;
      const pvPaid = pv.payments.reduce((s, p) => s + p.amount, 0);
      return Math.max(0, (pv.amountDue || 0) - pvPaid) >= 1;
    });
  };

  let nilPaid = 0;
  for (const zv of summaryZeroDueVisits) {
    const collectedElsewhere = collectedMapByVisitId.get(zv.id) || 0;
    const hasPending = zv.paymentOwner !== 'DOCTOR' && hasOpenEarlierPendingForVisit(zv.patientId, zv.id, zv.createdAt);
    if (collectedElsewhere <= 0 && !hasPending) {
      nilPaid++;
    }
  }

  // Doctor names lookup
  const staffMembers = await prisma.staff.findMany({ select: { id: true, name: true } });
  const staffMap = new Map(staffMembers.map(s => [s.id, s.name]));

  const rows = visits.map(v => {
    const directPaid = (v.payments || []).reduce((sum, p) => sum + p.amount, 0);
    const crossPaid = collectedMapByVisitId.get(v.id) || 0;
    const totalPaid = directPaid + crossPaid;
    const amountDue = v.amountDue || 0;
    const hasPending = v.paymentOwner !== 'DOCTOR' && hasOpenEarlierPendingForVisit(v.patientId, v.id, v.createdAt);
    const balance = Math.max(0, amountDue - directPaid);
    let paymentStatus = deriveVisitPaymentLabel({
      amountDue,
      totalPaid,
      isDoctorHandled: v.paymentOwner === 'DOCTOR',
      isReadyOrCompleted: ['COMPLETED', 'READY_FOR_RECEPTION', 'READY_FOR_PAYMENT', 'PAID'].includes(v.status),
      isCancelled: v.status === 'CANCELLED'
    });
    if (v.paymentOwner !== 'DOCTOR' && hasPending && (paymentStatus === 'Nil Paid' || (paymentStatus === 'Paid' && amountDue <= 0))) {
      paymentStatus = 'Partial';
    }
    return {
      id: v.id,
      visitDateTime: v.createdAt.toISOString(),
      patientId: v.patient?.id || v.patientId,
      patientName: v.patient?.name || 'Unknown',
      visitType: v.appointmentId ? 'Appointment' : 'Walk-in',
      doctorName: v.doctorId ? (staffMap.get(v.doctorId) || '—') : '—',
      reasonForVisit: v.reasonForVisit || '—',
      status: v.status,
      paymentStatus,
      amountDue,
      auditAmount: v.auditAmount != null ? v.auditAmount : null,
      totalPaid,
      balance
    };
  });

  return {
    summary: {
      totalVisits,
      completed,
      cancelled,
      walkIns,
      appointments,
      nilPaid
    },
    data: rows,
    pagination: {
      currentPage: page,
      pageSize: limit,
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit)
    }
  };
}

export async function getVisitsExportData(params: VisitsFilterParams) {
  const where = buildVisitsWhereClause(params);

  const visits = await prisma.visit.findMany({
    where,
    include: {
      patient: { select: { id: true, name: true } },
      payments: { where: { status: 'Completed' }, select: { amount: true } }
    },
    orderBy: { createdAt: 'desc' }
  });

  const staffMembers = await prisma.staff.findMany({ select: { id: true, name: true } });
  const staffMap = new Map(staffMembers.map(s => [s.id, s.name]));

  return visits.map(v => {
    const totalPaid = (v.payments || []).reduce((sum, p) => sum + p.amount, 0);
    const amountDue = v.amountDue || 0;
    const balance = Math.max(0, amountDue - totalPaid);
    const paymentStatus = deriveVisitPaymentLabel({
      amountDue,
      totalPaid,
      isReadyOrCompleted: ['COMPLETED', 'READY_FOR_RECEPTION', 'READY_FOR_PAYMENT', 'PAID'].includes(v.status),
      isCancelled: v.status === 'CANCELLED'
    });
    return {
      visitDateTime: formatDateDMY(v.createdAt),
      patientName: v.patient?.name || 'Unknown',
      patientId: v.patient?.id || v.patientId,
      visitType: v.appointmentId ? 'Appointment' : 'Walk-in',
      doctorName: v.doctorId ? (staffMap.get(v.doctorId) || '—') : '—',
      reasonForVisit: v.reasonForVisit || '—',
      status: v.status,
      paymentStatus,
      amountDue: `₹${amountDue}`,
      totalPaid: `₹${totalPaid}`,
      balance: `₹${balance}`
    };
  });
}

/**
 * 3. REVENUE / PAYMENTS REPORT
 */
export interface RevenueFilterParams {
  startDate?: string;
  endDate?: string;
  doctorId?: string;
  method?: string;
  status?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export function buildRevenueWhereClause(params: RevenueFilterParams) {
  const { startDate, endDate } = parseDateRange(params.startDate, params.endDate);
  const dateFilter = buildPrismaDateFilter(startDate, endDate);

  const where: any = {};
  if (dateFilter) where.createdAt = dateFilter;
  if (params.method && params.method !== 'all') where.method = params.method;
  if (params.status && params.status !== 'all') where.status = params.status;
  if (params.doctorId && params.doctorId !== 'all') {
    where.visit = { doctorId: params.doctorId };
  }

  if (params.search && params.search.trim()) {
    const s = params.search.trim();
    where.OR = [
      { id: { contains: s } },
      { visitId: { contains: s } },
      { notes: { contains: s } },
      { patient: { name: { contains: s } } },
      { patient: { id: { contains: s } } }
    ];
  }

  return where;
}

export async function getRevenueReportData(params: RevenueFilterParams) {
  const page = Math.max(1, Number(params.page) || 1);
  const limit = Math.max(1, Math.min(10000, Number(params.limit) || 10));
  const skip = (page - 1) * limit;

  const where = buildRevenueWhereClause(params);

  const { startDate, endDate } = parseDateRange(params.startDate, params.endDate);
  const dateFilter = buildPrismaDateFilter(startDate, endDate);

  // Financial summary:
  // 1. Total Amount Due across non-cancelled visits in period
  const visitFilter: any = { status: { not: 'CANCELLED' } };
  if (dateFilter) visitFilter.createdAt = dateFilter;
  if (params.doctorId && params.doctorId !== 'all') visitFilter.doctorId = params.doctorId;

  const activeVisits = await prisma.visit.findMany({
    where: visitFilter,
    select: {
      id: true,
      patientId: true,
      paymentOwner: true,
      status: true,
      amountDue: true,
      consultationFee: true,
      treatmentFee: true,
      medicineCost: true,
      discount: true,
      createdAt: true,
      payments: {
        where: { status: 'Completed' },
        select: { amount: true }
      },
      completedTreatmentItems: {
        select: {
          catalogItem: { select: { name: true, category: true } }
        }
      },
      treatmentSessions: {
        select: {
          fee: true,
          treatmentPlanItem: {
            select: {
              catalogItem: { select: { name: true, category: true } }
            }
          }
        }
      }
    }
  });

  const activeVisitIdsList = activeVisits.map(v => v.id);
  const activePatientIdsList = Array.from(new Set(activeVisits.map(v => v.patientId)));

  const [crossCollectedForActive, openEarlierVisitsForActive] = await Promise.all([
    activeVisitIdsList.length > 0
      ? prisma.payment.findMany({
          where: {
            status: 'Completed',
            collectedDuringVisitId: { in: activeVisitIdsList }
          },
          select: { visitId: true, collectedDuringVisitId: true, amount: true }
        })
      : Promise.resolve([]),
    activePatientIdsList.length > 0
      ? prisma.visit.findMany({
          where: {
            patientId: { in: activePatientIdsList },
            status: { notIn: ['CANCELLED', 'COMPLETED'] },
            paymentOwner: { not: 'DOCTOR' }
          },
          select: {
            id: true,
            patientId: true,
            amountDue: true,
            createdAt: true,
            payments: { where: { status: 'Completed' }, select: { amount: true } }
          }
        })
      : Promise.resolve([])
  ]);

  const crossPaidByVisit = new Map<string, number>();
  for (const cp of crossCollectedForActive) {
    if (cp.collectedDuringVisitId && cp.visitId !== cp.collectedDuringVisitId) {
      crossPaidByVisit.set(
        cp.collectedDuringVisitId,
        (crossPaidByVisit.get(cp.collectedDuringVisitId) || 0) + (cp.amount || 0)
      );
    }
  }

  const totalAmountDue = activeVisits.reduce((sum, v) => sum + (v.amountDue || 0), 0);
  const totalDiscounts = activeVisits.reduce((sum, v) => sum + (v.discount || 0), 0);
  const discountedVisitsCount = activeVisits.filter(v => (v.discount || 0) > 0).length;
  const grossRevenue = totalAmountDue + totalDiscounts;

  // Revenue by treatment / service aggregation
  const treatmentRevMap = new Map<string, { treatmentName: string; category: string; count: number; revenue: number }>();
  const addTreatmentRev = (name: string, category: string, rev: number, countInc = 1) => {
    if (rev <= 0) return;
    const curr = treatmentRevMap.get(name) || { treatmentName: name, category, count: 0, revenue: 0 };
    curr.revenue = Math.round((curr.revenue + rev) * 100) / 100;
    curr.count += countInc;
    treatmentRevMap.set(name, curr);
  };

  for (const v of activeVisits) {
    const pricedSessions = (v.treatmentSessions || []).filter(s => (s.fee || 0) > 0);
    if (pricedSessions.length > 0) {
      for (const s of pricedSessions) {
        const name = s.treatmentPlanItem?.catalogItem?.name || 'Clinical Procedure';
        const cat = s.treatmentPlanItem?.catalogItem?.category || 'Treatment';
        addTreatmentRev(name, cat, s.fee || 0, 1);
      }
    } else if ((v.treatmentFee || 0) > 0) {
      const items = v.completedTreatmentItems || [];
      if (items.length > 0) {
        const perItem = (v.treatmentFee || 0) / items.length;
        for (const item of items) {
          addTreatmentRev(
            item.catalogItem?.name || 'Clinical Procedure',
            item.catalogItem?.category || 'Treatment',
            perItem,
            1
          );
        }
      } else {
        addTreatmentRev('General Dental Treatment', 'Treatment', v.treatmentFee || 0, 1);
      }
    }
    if ((v.consultationFee || 0) > 0) {
      addTreatmentRev('Consultation & Examination', 'Consultation', v.consultationFee || 0, 1);
    }
    if ((v.medicineCost || 0) > 0) {
      addTreatmentRev('Pharmacy / Medicines', 'Pharmacy', v.medicineCost || 0, 1);
    }
  }

  const revenueByTreatment = Array.from(treatmentRevMap.values())
    .sort((a, b) => b.revenue - a.revenue);

  let outstandingAmount = 0;
  let paidVisits = 0;
  let nilPaidVisits = 0;
  let partialPaymentVisits = 0;
  let unpaidVisits = 0;

  for (const v of activeVisits) {
    const directPaid = v.payments.reduce((sum, p) => sum + p.amount, 0);
    const crossPaid = crossPaidByVisit.get(v.id) || 0;
    const due = v.amountDue || 0;
    const bal = Math.max(0, due - directPaid);
    outstandingAmount += bal;

    const hasPendingElsewhere =
      v.paymentOwner !== 'DOCTOR' &&
      openEarlierVisitsForActive.some(pv => {
        if (pv.patientId !== v.patientId || pv.id === v.id || pv.createdAt > v.createdAt) return false;
        const pvPaid = pv.payments.reduce((s, p) => s + p.amount, 0);
        return Math.max(0, (pv.amountDue || 0) - pvPaid) >= 1;
      });

    if (due > 0) {
      if (bal === 0 && !hasPendingElsewhere) paidVisits++;
      else if (bal === 0 && hasPendingElsewhere) partialPaymentVisits++;
      else if (directPaid > 0 && bal > 0) partialPaymentVisits++;
      else unpaidVisits++;
    } else if (directPaid > 0 || crossPaid > 0) {
      if (hasPendingElsewhere) partialPaymentVisits++;
      else paidVisits++;
    } else if (hasPendingElsewhere && ['COMPLETED', 'READY_FOR_RECEPTION', 'READY_FOR_PAYMENT', 'PAID'].includes(v.status)) {
      partialPaymentVisits++;
    } else if (['COMPLETED', 'READY_FOR_RECEPTION', 'READY_FOR_PAYMENT', 'PAID'].includes(v.status)) {
      nilPaidVisits++;
    }
  }

  // Authoritative Total Collected directly from Payment (split into current-period visits vs earlier-visit pending settlements)
  const paymentScopeWhere: any = { status: 'Completed' };
  if (dateFilter) paymentScopeWhere.createdAt = dateFilter;
  if (params.doctorId && params.doctorId !== 'all') paymentScopeWhere.visit = { doctorId: params.doctorId };

  const allPayments = await prisma.payment.findMany({
    where: paymentScopeWhere,
    select: {
      amount: true,
      method: true,
      createdAt: true,
      visitId: true,
      collectedDuringVisitId: true,
      visit: { select: { createdAt: true } }
    },
    orderBy: { createdAt: 'asc' }
  });

  let totalCollected = 0;
  let previousDuesCollected = 0;
  let currentVisitsCollected = 0;
  const revenueByDayMap: Record<string, number> = {};
  const revenueByMonthMap: Record<string, number> = {};
  const methodBreakdown: Record<string, { transactionCount: number; amount: number }> = {
    'Cash': { transactionCount: 0, amount: 0 },
    'GPay': { transactionCount: 0, amount: 0 },
    'Credit Card': { transactionCount: 0, amount: 0 },
    'Debit Card': { transactionCount: 0, amount: 0 }
  };

  for (const p of allPayments) {
    totalCollected += p.amount;
    const payDay = p.createdAt.toLocaleDateString('en-CA');
    const payMonth = payDay.slice(0, 7);
    const visitDay = p.visit?.createdAt ? p.visit.createdAt.toLocaleDateString('en-CA') : payDay;
    const isPrevDueSettlement = Boolean(
      (p.collectedDuringVisitId && p.collectedDuringVisitId !== p.visitId) ||
      visitDay < payDay
    );
    if (isPrevDueSettlement) {
      previousDuesCollected += p.amount;
    } else {
      currentVisitsCollected += p.amount;
    }

    revenueByDayMap[payDay] = (revenueByDayMap[payDay] || 0) + p.amount;
    revenueByMonthMap[payMonth] = (revenueByMonthMap[payMonth] || 0) + p.amount;
    if (!methodBreakdown[p.method]) {
      methodBreakdown[p.method] = { transactionCount: 0, amount: 0 };
    }
    methodBreakdown[p.method].transactionCount += 1;
    methodBreakdown[p.method].amount += p.amount;
  }

  let trendDates: string[] = [];
  if (startDate && endDate) {
    trendDates = getDateArrayBetween(startDate, endDate);
  } else {
    trendDates = Object.keys(revenueByDayMap).sort();
  }

  const revenueTrend = trendDates.map(dateStr => ({
    date: dateStr,
    amountCollected: Math.round((revenueByDayMap[dateStr] || 0) * 100) / 100
  }));

  const monthlyTrend = Object.keys(revenueByMonthMap)
    .sort()
    .map(monthKey => {
      const [yr, mo] = monthKey.split('-').map(Number);
      const label = !isNaN(yr) && !isNaN(mo)
        ? new Date(yr, mo - 1, 1).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })
        : monthKey;
      return {
        month: monthKey,
        label,
        amountCollected: Math.round(revenueByMonthMap[monthKey] * 100) / 100
      };
    });

  // Paginated detailed payment records
  const [payments, totalRecords] = await Promise.all([
    prisma.payment.findMany({
      where,
      skip,
      take: limit,
      include: {
        patient: { select: { id: true, name: true } },
        visit: { select: { id: true, doctorId: true, reasonForVisit: true, visitDate: true, createdAt: true } }
      },
      orderBy: { createdAt: 'desc' }
    }),
    prisma.payment.count({ where })
  ]);

  const staffMembers = await prisma.staff.findMany({ select: { id: true, name: true } });
  const staffMap = new Map(staffMembers.map(s => [s.id, s.name]));

  const rows = payments.map(p => {
    const docId = p.visit?.doctorId;
    const docName = docId ? (staffMap.get(docId) || '—') : '—';
    const payDay = p.createdAt.toLocaleDateString('en-CA');
    const visitDay = p.visit?.createdAt ? p.visit.createdAt.toLocaleDateString('en-CA') : payDay;
    const isPreviousDueSettlement = Boolean(
      (p.collectedDuringVisitId && p.collectedDuringVisitId !== p.visitId) ||
      visitDay < payDay
    );
    const visitDateStr = p.visit?.visitDate || p.visit?.createdAt;
    const visitReason = p.visit?.reasonForVisit || 'Visit';
    const appliedTo = isPreviousDueSettlement
      ? `Prev. Due (${visitDateStr ? formatDateDMY(visitDateStr) : 'Earlier'} • ${visitReason})`
      : `Current Visit (${visitReason})`;

    return {
      paymentId: p.id,
      paymentDate: p.createdAt.toISOString(),
      patientId: p.patient?.id || p.patientId,
      patientName: p.patient?.name || 'Unknown',
      visitId: p.visitId,
      doctorName: docName,
      paymentMethod: p.method,
      amount: p.amount,
      paymentStatus: p.amount <= 0 ? 'Nil Paid' : p.status,
      isPreviousDueSettlement,
      appliedTo,
      notes: p.notes || '—'
    };
  });

  return {
    summary: {
      totalAmountDue: Math.round(totalAmountDue * 100) / 100,
      grossRevenue: Math.round(grossRevenue * 100) / 100,
      totalDiscounts: Math.round(totalDiscounts * 100) / 100,
      discountedVisitsCount,
      totalCollected: Math.round(totalCollected * 100) / 100,
      currentVisitsCollected: Math.round(currentVisitsCollected * 100) / 100,
      previousDuesCollected: Math.round(previousDuesCollected * 100) / 100,
      outstandingAmount: Math.round(outstandingAmount * 100) / 100,
      paidVisits,
      nilPaidVisits,
      partialPaymentVisits,
      unpaidVisits
    },
    methodBreakdown,
    trend: revenueTrend,
    monthlyTrend,
    revenueByTreatment,
    data: rows,
    pagination: {
      currentPage: page,
      pageSize: limit,
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit)
    }
  };
}

export async function getRevenueExportData(params: RevenueFilterParams) {
  const where = buildRevenueWhereClause(params);

  const payments = await prisma.payment.findMany({
    where,
    include: {
      patient: { select: { id: true, name: true } },
      visit: { select: { id: true, doctorId: true, reasonForVisit: true, visitDate: true, createdAt: true } }
    },
    orderBy: { createdAt: 'desc' }
  });

  const staffMembers = await prisma.staff.findMany({ select: { id: true, name: true } });
  const staffMap = new Map(staffMembers.map(s => [s.id, s.name]));

  return payments.map(p => {
    const docId = p.visit?.doctorId;
    const docName = docId ? (staffMap.get(docId) || '—') : '—';
    const payDay = p.createdAt.toLocaleDateString('en-CA');
    const visitDay = p.visit?.createdAt ? p.visit.createdAt.toLocaleDateString('en-CA') : payDay;
    const isPreviousDueSettlement = Boolean(
      (p.collectedDuringVisitId && p.collectedDuringVisitId !== p.visitId) ||
      visitDay < payDay
    );
    const visitDateStr = p.visit?.visitDate || p.visit?.createdAt;
    const visitReason = p.visit?.reasonForVisit || 'Visit';
    const appliedTo = isPreviousDueSettlement
      ? `Prev. Due (${visitDateStr ? formatDateDMY(visitDateStr) : 'Earlier'} - ${visitReason})`
      : `Current Visit (${visitReason})`;
    return {
      paymentId: p.id,
      paymentDate: formatDateDMY(p.createdAt),
      patientName: p.patient?.name || 'Unknown',
      patientId: p.patient?.id || p.patientId,
      visitId: p.visitId,
      doctorName: docName,
      paymentMethod: p.method,
      appliedTo,
      amount: `₹${p.amount}`,
      paymentStatus: p.amount <= 0 ? 'Nil Paid' : p.status,
      notes: p.notes || '—'
    };
  });
}

/**
 * 4. PATIENTS REPORT
 */
export interface PatientsFilterParams {
  startDate?: string;
  endDate?: string;
  doctorId?: string;
  patientStatus?: string; // 'all' | 'Active' | 'Inactive'
  patientType?: string; // 'all' | 'New' | 'Returning'
  search?: string;
  page?: number;
  limit?: number;
}

export async function getPatientsReportData(params: PatientsFilterParams) {
  const page = Math.max(1, Number(params.page) || 1);
  const limit = Math.max(1, Math.min(10000, Number(params.limit) || 10));
  const skip = (page - 1) * limit;

  const { startDate, endDate } = parseDateRange(params.startDate, params.endDate);
  const dateFilter = buildPrismaDateFilter(startDate, endDate);

  const visitWhere: any = { status: { not: 'CANCELLED' } };
  if (dateFilter) visitWhere.createdAt = dateFilter;
  if (params.doctorId && params.doctorId !== 'all') visitWhere.doctorId = params.doctorId;

  const [
    visitsInPeriod,
    totalRegisteredPatients,
    newlyRegisteredInPeriod,
    activePatients,
    inactivePatients,
    allVisitCounts
  ] = await Promise.all([
    prisma.visit.findMany({
      where: visitWhere,
      select: { patientId: true, createdAt: true }
    }),
    prisma.patient.count(),
    prisma.patient.count({ where: dateFilter ? { createdAt: dateFilter } : {} }),
    prisma.patient.count({ where: { status: 'Active' } }),
    prisma.patient.count({ where: { status: { not: 'Active' } } }),
    prisma.visit.groupBy({
      by: ['patientId'],
      where: { status: { not: 'CANCELLED' } },
      _count: { id: true }
    })
  ]);

  const activePatientIds = Array.from(new Set(visitsInPeriod.map(v => v.patientId)));

  const periodFirstVisits = activePatientIds.length > 0
    ? await prisma.visit.groupBy({
        by: ['patientId'],
        where: { patientId: { in: activePatientIds }, status: { not: 'CANCELLED' } },
        _min: { createdAt: true },
        _count: { id: true }
      })
    : [];

  const isPatientNewInPeriod = (minDate: Date | null | undefined, totalVisitsAllTime: number) => {
    if (totalVisitsAllTime > 1) return false;
    if (!minDate) return false;
    if (!startDate && !endDate) return true;
    const afterStart = !startDate || minDate >= startDate;
    const beforeEnd = !endDate || minDate <= endDate;
    return afterStart && beforeEnd;
  };

  const newPatientIdSet = new Set<string>();
  periodFirstVisits.forEach(fv => {
    if (isPatientNewInPeriod(fv._min.createdAt, fv._count.id)) {
      newPatientIdSet.add(fv.patientId);
    }
  });

  const visitedInPeriod = activePatientIds.length;
  const newPatientsCount = newPatientIdSet.size;
  const returningPatientsCount = Math.max(0, visitedInPeriod - newPatientsCount);
  const retentionRate = visitedInPeriod > 0
    ? Math.round((returningPatientsCount / visitedInPeriod) * 1000) / 10
    : 0;
  const multiVisitPatients = allVisitCounts.filter(v => v._count.id >= 2).length;
  const allTimeMultiVisitRate = allVisitCounts.length > 0
    ? Math.round((multiVisitPatients / allVisitCounts.length) * 1000) / 10
    : 0;

  const dayPatients = new Map<string, { newSet: Set<string>; retSet: Set<string> }>();
  for (const v of visitsInPeriod) {
    const day = v.createdAt.toLocaleDateString('en-CA');
    const bucket = dayPatients.get(day) || { newSet: new Set<string>(), retSet: new Set<string>() };
    if (newPatientIdSet.has(v.patientId)) bucket.newSet.add(v.patientId);
    else bucket.retSet.add(v.patientId);
    dayPatients.set(day, bucket);
  }
  const trendDates = startDate && endDate
    ? getDateArrayBetween(startDate, endDate)
    : Array.from(dayPatients.keys()).sort();
  const acquisitionTrend = trendDates.map(date => {
    const b = dayPatients.get(date);
    return {
      date,
      newPatients: b?.newSet.size || 0,
      returningPatients: b?.retSet.size || 0
    };
  });

  let targetIds = activePatientIds;
  if (params.patientType === 'New') {
    targetIds = activePatientIds.filter(id => newPatientIdSet.has(id));
  } else if (params.patientType === 'Returning') {
    targetIds = activePatientIds.filter(id => !newPatientIdSet.has(id));
  }

  const patientWhere: any = {};
  if (params.patientStatus === 'Inactive') {
    patientWhere.status = { not: 'Active' };
  } else {
    patientWhere.id = { in: targetIds };
    if (params.patientStatus === 'Active') {
      patientWhere.status = 'Active';
    }
  }

  if (params.search && params.search.trim()) {
    const s = params.search.trim();
    patientWhere.OR = [
      { name: { contains: s } },
      { phone: { contains: s } },
      { id: { contains: s } }
    ];
  }

  const [patients, totalRecords] = await Promise.all([
    prisma.patient.findMany({
      where: patientWhere,
      skip,
      take: limit,
      include: {
        visits: {
          select: { id: true, createdAt: true },
          orderBy: { createdAt: 'desc' }
        }
      },
      orderBy: { createdAt: 'desc' }
    }),
    prisma.patient.count({ where: patientWhere })
  ]);

  const targetPatientIds = patients.map(p => p.id);
  const firstVisits = targetPatientIds.length > 0
    ? await prisma.visit.groupBy({
        by: ['patientId'],
        where: { patientId: { in: targetPatientIds }, status: { not: 'CANCELLED' } },
        _min: { createdAt: true },
        _count: { id: true }
      })
    : [];
  const firstVisitMap = new Map(firstVisits.map(fv => [fv.patientId, { minDate: fv._min.createdAt, count: fv._count.id }]));

  const rows = patients.map(p => {
    const stats = firstVisitMap.get(p.id);
    const totalVisits = stats?.count ?? p.visits.length;
    const patientType: 'New' | 'Returning' = isPatientNewInPeriod(stats?.minDate, totalVisits) ? 'New' : 'Returning';
    const lastVisit = p.visits[0]?.createdAt ? p.visits[0].createdAt.toISOString() : '—';

    return {
      patientId: p.id,
      patientName: p.name,
      phone: p.phone || '—',
      age: p.age || 0,
      gender: p.gender || '—',
      status: p.status,
      patientType,
      totalVisitsAllTime: totalVisits,
      lastVisitDate: lastVisit,
      registeredDate: p.createdAt.toISOString()
    };
  });

  return {
    summary: {
      totalRegisteredPatients,
      newlyRegisteredInPeriod,
      activePatients,
      inactivePatients,
      visitedInPeriod,
      newPatients: newPatientsCount,
      returningPatients: returningPatientsCount,
      retentionRate,
      allTimeMultiVisitRate
    },
    acquisitionTrend,
    data: rows,
    pagination: {
      currentPage: page,
      pageSize: limit,
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit) || 1
    }
  };
}

export async function getPatientsExportData(params: PatientsFilterParams) {
  const { startDate, endDate } = parseDateRange(params.startDate, params.endDate);
  const dateFilter = buildPrismaDateFilter(startDate, endDate);

  const visitWhere: any = { status: { not: 'CANCELLED' } };
  if (dateFilter) visitWhere.createdAt = dateFilter;
  if (params.doctorId && params.doctorId !== 'all') visitWhere.doctorId = params.doctorId;

  const visitsInPeriod = await prisma.visit.findMany({
    where: visitWhere,
    select: { patientId: true }
  });
  const activePatientIds = Array.from(new Set(visitsInPeriod.map(v => v.patientId)));

  const patientWhere: any = params.patientStatus === 'Inactive'
    ? { status: { not: 'Active' } }
    : {
        id: { in: activePatientIds },
        ...(params.patientStatus === 'Active' ? { status: 'Active' } : {})
      };

  if (params.search && params.search.trim()) {
    const s = params.search.trim();
    patientWhere.OR = [
      { name: { contains: s } },
      { phone: { contains: s } },
      { id: { contains: s } }
    ];
  }

  const patients = await prisma.patient.findMany({
    where: patientWhere,
    include: {
      visits: {
        select: { id: true, createdAt: true },
        orderBy: { createdAt: 'desc' }
      }
    },
    orderBy: { createdAt: 'desc' }
  });

  const firstVisits = patients.length > 0
    ? await prisma.visit.groupBy({
        by: ['patientId'],
        where: { patientId: { in: patients.map(p => p.id) }, status: { not: 'CANCELLED' } },
        _min: { createdAt: true },
        _count: { id: true }
      })
    : [];
  const firstVisitMap = new Map(firstVisits.map(fv => [fv.patientId, { minDate: fv._min.createdAt, count: fv._count.id }]));

  return patients
    .map(p => {
      const stats = firstVisitMap.get(p.id);
      const totalVisits = stats?.count ?? p.visits.length;
      const minDate = stats?.minDate;
      let patientType = 'Returning';
      if (totalVisits <= 1 && minDate) {
        if (!startDate && !endDate) patientType = 'New';
        else {
          const afterStart = !startDate || minDate >= startDate;
          const beforeEnd = !endDate || minDate <= endDate;
          if (afterStart && beforeEnd) patientType = 'New';
        }
      }
      const lastVisit = p.visits[0]?.createdAt ? formatDateDMY(p.visits[0].createdAt) : '—';

      return {
        patientId: p.id,
        patientName: p.name,
        phone: p.phone || '—',
        age: p.age || 0,
        gender: p.gender || '—',
        status: p.status,
        patientType,
        totalVisitsAllTime: totalVisits,
        lastVisitDate: lastVisit,
        registeredDate: formatDateDMY(p.createdAt)
      };
    })
    .filter(r => !params.patientType || params.patientType === 'all' || r.patientType === params.patientType);
}

/**
 * 5. TREATMENTS REPORT (Category Cards + Patient-Wise Financials + Procedure Summary)
 */
export interface TreatmentsFilterParams {
  startDate?: string;
  endDate?: string;
  category?: string;
  procedure?: string;
  services?: string; // JSON array of "Category::ProcedureName" strings
  status?: string; // 'Planned' | 'In Progress' | 'Completed' | 'all'
  paymentStatus?: string; // 'all' | 'Paid' | 'Partial' | 'Unpaid'
  search?: string;
  page?: number;
  limit?: number;
  section?: string;
}

const CORE_TREATMENT_CATEGORIES = ['Endodontics', 'Orthodontics', 'Surgery', 'Prosthodontics'];

async function computeTreatmentsReportAll(params: TreatmentsFilterParams) {
  const { startDate, endDate } = parseDateRange(params.startDate, params.endDate);
  const dateFilter = buildPrismaDateFilter(startDate, endDate);

  const [allCatalogs, staffMembers, allPlanItems, directTreatmentVisits] = await Promise.all([
    prisma.treatmentCatalog.findMany({
      where: { isActive: true },
      orderBy: [{ category: 'asc' }, { name: 'asc' }]
    }),
    prisma.staff.findMany({ select: { id: true, name: true } }),
    prisma.treatmentPlanItem.findMany({
      where: dateFilter
        ? {
            OR: [
              { status: 'Completed', completedAt: dateFilter },
              { status: 'Completed', completedAt: null, updatedAt: dateFilter },
              { status: 'In Progress', OR: [{ updatedAt: dateFilter }, { createdAt: dateFilter }] },
              { status: 'Planned', createdAt: dateFilter }
            ]
          }
        : {},
      include: {
        catalogItem: true,
        treatmentPlan: {
          include: {
            patient: { select: { id: true, name: true, phone: true } }
          }
        },
        completedVisit: {
          include: {
            payments: { where: { status: 'Completed' }, select: { amount: true, method: true } },
            completedTreatmentItems: { select: { id: true } },
            treatmentSessions: { select: { id: true, fee: true } }
          }
        },
        sessions: {
          include: {
            doctor: { select: { id: true, name: true } },
            visit: {
              include: {
                payments: { where: { status: 'Completed' }, select: { amount: true, method: true } },
                completedTreatmentItems: { select: { id: true } }
              }
            }
          },
          orderBy: { sittingNumber: 'asc' }
        }
      }
    }),
    prisma.visit.findMany({
      where: {
        status: { not: 'CANCELLED' },
        treatmentFee: { gt: 0 },
        completedTreatmentItems: { none: {} },
        treatmentSessions: { none: {} },
        ...(dateFilter ? { createdAt: dateFilter } : {})
      },
      include: {
        patient: { select: { id: true, name: true, phone: true } },
        payments: { where: { status: 'Completed' }, select: { amount: true, method: true } }
      }
    })
  ]);

  const staffMap = new Map(staffMembers.map(s => [s.id, s.name]));
  const catalogByLowerName = new Map<string, (typeof allCatalogs)[number]>();
  allCatalogs.forEach(c => catalogByLowerName.set(c.name.trim().toLowerCase(), c));

  interface DetailedRecord {
    id: string;
    catalogId: string | null;
    date: string;
    patientId: string;
    patientName: string;
    patientPhone: string;
    category: string;
    treatmentName: string;
    toothNumbers: string | null;
    doctorName: string;
    status: string;
    billedAmount: number;
    paidAmount: number;
    cashPaid: number;
    upiPaid: number;
    otherPaid: number;
    balance: number;
    paymentStatus: 'Paid' | 'Partial' | 'Unpaid' | 'No Charge';
  }

  const accumulateVisitModeSplit = (
    payments: Array<{ amount: number; method?: string | null }> | undefined,
    visitPaidContribution: number,
    acc: { cash: number; upi: number; other: number }
  ) => {
    if (visitPaidContribution <= 0 || !payments || payments.length === 0) return;
    const totalVisitPayments = payments.reduce((sum, p) => sum + (p.amount || 0), 0);
    if (totalVisitPayments <= 0) return;
    for (const p of payments) {
      const share = visitPaidContribution * ((p.amount || 0) / totalVisitPayments);
      const m = (p.method || '').trim().toLowerCase();
      if (m === 'cash') acc.cash += share;
      else if (m === 'gpay' || m === 'upi' || m.includes('upi') || m.includes('gpay')) acc.upi += share;
      else acc.other += share;
    }
  };

  const finalizeModeSplit = (
    paidRounded: number,
    acc: { cash: number; upi: number; other: number }
  ) => {
    if (paidRounded <= 0) return { cashPaid: 0, upiPaid: 0, otherPaid: 0 };
    const rawTotal = acc.cash + acc.upi + acc.other;
    if (rawTotal <= 0) return { cashPaid: 0, upiPaid: 0, otherPaid: paidRounded };
    const scale = paidRounded / rawTotal;
    const cashPaid = Math.round(acc.cash * scale * 100) / 100;
    const upiPaid = Math.round(acc.upi * scale * 100) / 100;
    const otherPaid = Math.max(0, Math.round((paidRounded - cashPaid - upiPaid) * 100) / 100);
    return { cashPaid, upiPaid, otherPaid };
  };

  const allRecords: DetailedRecord[] = [];

  for (const item of allPlanItems) {
    const pt = item.treatmentPlan?.patient;
    if (!pt) continue;

    // Collect linked non-cancelled visits & compute treatment billed/paid
    const visitMap = new Map<string, any>();
    if (item.completedVisit && item.completedVisit.status !== 'CANCELLED') {
      visitMap.set(item.completedVisit.id, item.completedVisit);
    }
    for (const s of item.sessions || []) {
      if (s.visit && s.visit.status !== 'CANCELLED') {
        visitMap.set(s.visit.id, s.visit);
      }
    }

    const sessionTotal = (item.sessions || []).reduce((sum, s) => sum + (s.fee || 0), 0);
    let billed = 0;
    let paid = 0;
    const modeAcc = { cash: 0, upi: 0, other: 0 };

    if (sessionTotal > 0) {
      billed = sessionTotal;
      for (const s of item.sessions || []) {
        const fee = s.fee || 0;
        if (fee <= 0) continue;
        const v = s.visit;
        if (v && v.status !== 'CANCELLED') {
          const vPaid = (v.payments || []).reduce((acc: number, p: any) => acc + p.amount, 0);
          const vRatio = v.amountDue > 0 ? Math.min(1, vPaid / v.amountDue) : (vPaid > 0 ? 1 : 0);
          const partPaid = fee * vRatio;
          paid += partPaid;
          accumulateVisitModeSplit(v.payments, partPaid, modeAcc);
        }
      }
    } else if (item.completedVisit && item.completedVisit.status !== 'CANCELLED' && (item.completedVisit.treatmentFee || 0) > 0) {
      const cv = item.completedVisit;
      const itemCount = Math.max(1, cv.completedTreatmentItems?.length || 1);
      billed = (cv.treatmentFee || 0) / itemCount;
      const vPaid = (cv.payments || []).reduce((acc: number, p: any) => acc + p.amount, 0);
      const vRatio = cv.amountDue > 0 ? Math.min(1, vPaid / cv.amountDue) : (vPaid > 0 ? 1 : 0);
      paid = billed * vRatio;
      accumulateVisitModeSplit(cv.payments, paid, modeAcc);
    } else {
      for (const v of visitMap.values()) {
        if ((v.treatmentFee || 0) > 0) {
          const share = (v.treatmentFee || 0) / Math.max(1, v.completedTreatmentItems?.length || 1);
          const vPaid = (v.payments || []).reduce((acc: number, p: any) => acc + p.amount, 0);
          const vRatio = v.amountDue > 0 ? Math.min(1, vPaid / v.amountDue) : (vPaid > 0 ? 1 : 0);
          const partPaid = share * vRatio;
          billed += share;
          paid += partPaid;
          accumulateVisitModeSplit(v.payments, partPaid, modeAcc);
        }
      }
    }

    const billedRounded = Math.round(billed * 100) / 100;
    const paidRounded = Math.min(billedRounded, Math.round(paid * 100) / 100);
    const balanceRounded = Math.max(0, Math.round((billedRounded - paidRounded) * 100) / 100);
    const modeSplit = finalizeModeSplit(paidRounded, modeAcc);

    let payStatus: DetailedRecord['paymentStatus'] = 'No Charge';
    if (billedRounded > 0) {
      if (balanceRounded < 1) payStatus = 'Paid';
      else if (paidRounded > 0) payStatus = 'Partial';
      else payStatus = 'Unpaid';
    }

    const docId =
      item.completedVisit?.doctorId ||
      item.sessions?.find(s => s.doctorId)?.doctorId ||
      item.sessions?.find(s => s.visit?.doctorId)?.visit?.doctorId ||
      null;
    const doctorName =
      item.sessions?.find(s => s.doctor?.name)?.doctor?.name ||
      (docId ? staffMap.get(docId) : undefined) ||
      '—';

    const refDate =
      item.completedAt ||
      item.sessions?.find(s => s.actualDate)?.actualDate ||
      item.completedVisit?.visitDate ||
      item.completedVisit?.createdAt ||
      item.updatedAt ||
      item.createdAt;

    allRecords.push({
      id: item.id,
      catalogId: item.treatmentCatalogId,
      date: new Date(refDate).toISOString(),
      patientId: pt.id,
      patientName: pt.name || 'Unknown',
      patientPhone: pt.phone || '—',
      category: item.catalogItem?.category || 'General',
      treatmentName: item.catalogItem?.name || 'Treatment',
      toothNumbers: item.toothNumbers || (item.toothNumber ? String(item.toothNumber) : null),
      doctorName,
      status: item.status,
      billedAmount: billedRounded,
      paidAmount: paidRounded,
      cashPaid: modeSplit.cashPaid,
      upiPaid: modeSplit.upiPaid,
      otherPaid: modeSplit.otherPaid,
      balance: balanceRounded,
      paymentStatus: payStatus
    });
  }

  // Include standalone visits with treatmentFee > 0 and no TreatmentPlanItem
  for (const v of directTreatmentVisits) {
    const rawReason = (v.reasonForVisit || 'General Treatment').trim();
    const matchedCatalog = catalogByLowerName.get(rawReason.toLowerCase());
    const billedRounded = Math.round((v.treatmentFee || 0) * 100) / 100;
    const vPaid = (v.payments || []).reduce((acc, p) => acc + p.amount, 0);
    const vRatio = v.amountDue > 0 ? Math.min(1, vPaid / v.amountDue) : (vPaid > 0 ? 1 : 0);
    const paidRounded = Math.min(billedRounded, Math.round(billedRounded * vRatio * 100) / 100);
    const balanceRounded = Math.max(0, Math.round((billedRounded - paidRounded) * 100) / 100);
    const directAcc = { cash: 0, upi: 0, other: 0 };
    accumulateVisitModeSplit(v.payments, paidRounded, directAcc);
    const modeSplit = finalizeModeSplit(paidRounded, directAcc);

    let payStatus: DetailedRecord['paymentStatus'] = 'No Charge';
    if (billedRounded > 0) {
      if (balanceRounded < 1) payStatus = 'Paid';
      else if (paidRounded > 0) payStatus = 'Partial';
      else payStatus = 'Unpaid';
    }

    const vStatus = v.status === 'COMPLETED' ? 'Completed' : 'In Progress';

    allRecords.push({
      id: `visit-${v.id}`,
      catalogId: matchedCatalog?.id || null,
      date: new Date(v.visitDate || v.createdAt).toISOString(),
      patientId: v.patientId,
      patientName: v.patient?.name || 'Unknown',
      patientPhone: v.patient?.phone || '—',
      category: matchedCatalog?.category || 'General',
      treatmentName: matchedCatalog?.name || rawReason,
      toothNumbers: null,
      doctorName: v.doctorId ? (staffMap.get(v.doctorId) || '—') : '—',
      status: vStatus,
      billedAmount: billedRounded,
      paidAmount: paidRounded,
      cashPaid: modeSplit.cashPaid,
      upiPaid: modeSplit.upiPaid,
      otherPaid: modeSplit.otherPaid,
      balance: balanceRounded,
      paymentStatus: payStatus
    });
  }

  // Build AppointmentsPage-inspired Category Cards (seed 4 core categories + dynamic categories)
  const catCardMap = new Map<string, {
    category: string;
    patientIds: Set<string>;
    treatmentCount: number;
    billedAmount: number;
    paidAmount: number;
    balance: number;
    procMap: Map<string, { name: string; count: number; billedAmount: number; paidAmount: number; balance: number }>;
  }>();

  const ensureCat = (catName: string) => {
    if (!catCardMap.has(catName)) {
      catCardMap.set(catName, {
        category: catName,
        patientIds: new Set(),
        treatmentCount: 0,
        billedAmount: 0,
        paidAmount: 0,
        balance: 0,
        procMap: new Map()
      });
    }
    return catCardMap.get(catName)!;
  };

  CORE_TREATMENT_CATEGORIES.forEach(c => ensureCat(c));
  allCatalogs.forEach(c => {
    if (CORE_TREATMENT_CATEGORIES.includes(c.category)) {
      const card = ensureCat(c.category);
      if (!card.procMap.has(c.name)) {
        card.procMap.set(c.name, { name: c.name, count: 0, billedAmount: 0, paidAmount: 0, balance: 0 });
      }
    }
  });

  for (const r of allRecords) {
    const card = ensureCat(r.category);
    card.patientIds.add(r.patientId);
    card.treatmentCount += 1;
    card.billedAmount = Math.round((card.billedAmount + r.billedAmount) * 100) / 100;
    card.paidAmount = Math.round((card.paidAmount + r.paidAmount) * 100) / 100;
    card.balance = Math.round((card.balance + r.balance) * 100) / 100;

    const pEntry = card.procMap.get(r.treatmentName) || { name: r.treatmentName, count: 0, billedAmount: 0, paidAmount: 0, balance: 0 };
    pEntry.count += 1;
    pEntry.billedAmount = Math.round((pEntry.billedAmount + r.billedAmount) * 100) / 100;
    pEntry.paidAmount = Math.round((pEntry.paidAmount + r.paidAmount) * 100) / 100;
    pEntry.balance = Math.round((pEntry.balance + r.balance) * 100) / 100;
    card.procMap.set(r.treatmentName, pEntry);
  }

  const categoryCards = Array.from(catCardMap.values())
    .filter(c => CORE_TREATMENT_CATEGORIES.includes(c.category) || c.treatmentCount > 0)
    .sort((a, b) => {
      const ia = CORE_TREATMENT_CATEGORIES.indexOf(a.category);
      const ib = CORE_TREATMENT_CATEGORIES.indexOf(b.category);
      if (ia !== -1 && ib !== -1) return ia - ib;
      if (ia !== -1) return -1;
      if (ib !== -1) return 1;
      return b.treatmentCount - a.treatmentCount;
    })
    .map(c => ({
      category: c.category,
      patientCount: c.patientIds.size,
      treatmentCount: c.treatmentCount,
      billedAmount: c.billedAmount,
      paidAmount: c.paidAmount,
      balance: c.balance,
      procedures: Array.from(c.procMap.values()).sort((x, y) => y.count - x.count || x.name.localeCompare(y.name))
    }));

  // Aggregate Procedure Summary across catalog + standalone records
  const procSummaryMap = new Map<string, {
    id: string;
    category: string;
    treatmentName: string;
    variant: string;
    plannedCount: number;
    ongoingCount: number;
    completedCount: number;
    patients: Set<string>;
    revenue: number;
    paidAmount: number;
    balance: number;
  }>();

  for (const c of allCatalogs) {
    procSummaryMap.set(`${c.category}::${c.name}`, {
      id: c.id,
      category: c.category,
      treatmentName: c.name,
      variant: c.variant || '—',
      plannedCount: 0,
      ongoingCount: 0,
      completedCount: 0,
      patients: new Set(),
      revenue: 0,
      paidAmount: 0,
      balance: 0
    });
  }

  for (const r of allRecords) {
    const key = `${r.category}::${r.treatmentName}`;
    const curr = procSummaryMap.get(key) || {
      id: r.catalogId || key,
      category: r.category,
      treatmentName: r.treatmentName,
      variant: '—',
      plannedCount: 0,
      ongoingCount: 0,
      completedCount: 0,
      patients: new Set<string>(),
      revenue: 0,
      paidAmount: 0,
      balance: 0
    };
    if (r.status === 'Completed') curr.completedCount += 1;
    else if (r.status === 'In Progress') curr.ongoingCount += 1;
    else curr.plannedCount += 1;
    curr.patients.add(r.patientId);
    curr.revenue = Math.round((curr.revenue + r.billedAmount) * 100) / 100;
    curr.paidAmount = Math.round((curr.paidAmount + r.paidAmount) * 100) / 100;
    curr.balance = Math.round((curr.balance + r.balance) * 100) / 100;
    procSummaryMap.set(key, curr);
  }

  const allSummaryRows = Array.from(procSummaryMap.values()).map(p => {
    const total = p.plannedCount + p.ongoingCount + p.completedCount;
    return {
      id: p.id,
      category: p.category,
      treatmentName: p.treatmentName,
      variant: p.variant,
      plannedCount: p.plannedCount,
      ongoingCount: p.ongoingCount,
      completedCount: p.completedCount,
      uniquePatients: p.patients.size,
      revenue: p.revenue,
      paidAmount: p.paidAmount,
      balance: p.balance,
      completionRate: total > 0 ? Math.round((p.completedCount / total) * 1000) / 10 : 0
    };
  });

  // Apply Filters to both Records & Summary
  const searchLower = params.search?.trim().toLowerCase() || '';
  const procLower = params.procedure?.trim().toLowerCase() || '';

  const selectedServiceSet = new Set<string>();
  if (params.services) {
    try {
      const parsed = JSON.parse(params.services);
      if (Array.isArray(parsed)) {
        parsed.forEach(entry => {
          if (typeof entry === 'string' && entry.includes('::')) {
            const idx = entry.indexOf('::');
            const cat = entry.slice(0, idx).trim().toLowerCase();
            const proc = entry.slice(idx + 2).trim().toLowerCase();
            if (cat && proc) selectedServiceSet.add(`${cat}::${proc}`);
          }
        });
      }
    } catch {
      // Fallback: ignore malformed JSON
    }
  }

  const matchesScopeSelection = (category: string, treatmentName: string) => {
    if (selectedServiceSet.size > 0) {
      return selectedServiceSet.has(`${category.trim().toLowerCase()}::${treatmentName.trim().toLowerCase()}`);
    }
    if (params.category && params.category !== 'all' && category !== params.category) return false;
    if (procLower && procLower !== 'all' && treatmentName.trim().toLowerCase() !== procLower) return false;
    return true;
  };

  const scopeRecords = allRecords.filter(r => matchesScopeSelection(r.category, r.treatmentName));

  const filteredRecords = scopeRecords
    .filter(r => {
      if (params.status && params.status !== 'all' && r.status !== params.status) return false;
      if (params.paymentStatus && params.paymentStatus !== 'all' && r.paymentStatus !== params.paymentStatus) return false;
      if (searchLower) {
        return (
          r.patientName.toLowerCase().includes(searchLower) ||
          r.patientPhone.toLowerCase().includes(searchLower) ||
          r.treatmentName.toLowerCase().includes(searchLower) ||
          r.category.toLowerCase().includes(searchLower) ||
          r.doctorName.toLowerCase().includes(searchLower)
        );
      }
      return true;
    })
    .sort((a, b) => b.date.localeCompare(a.date));

  const filteredSummaryRows = allSummaryRows
    .filter(r => {
      if (!matchesScopeSelection(r.category, r.treatmentName)) return false;
      if (params.status === 'Completed' && r.completedCount === 0) return false;
      if (params.status === 'In Progress' && r.ongoingCount === 0) return false;
      if (params.status === 'Planned' && r.plannedCount === 0) return false;
      if (searchLower) {
        return (
          r.treatmentName.toLowerCase().includes(searchLower) ||
          r.category.toLowerCase().includes(searchLower)
        );
      }
      return true;
    })
    .sort((a, b) => {
      if (b.revenue !== a.revenue) return b.revenue - a.revenue;
      if (b.completedCount !== a.completedCount) return b.completedCount - a.completedCount;
      return (b.ongoingCount + b.plannedCount) - (a.ongoingCount + a.plannedCount);
    });

  const totalCompleted = scopeRecords.filter(r => r.status === 'Completed').length;
  const totalOngoing = scopeRecords.filter(r => r.status === 'In Progress').length;
  const totalPlanned = scopeRecords.filter(r => r.status === 'Planned').length;
  const totalAll = totalCompleted + totalOngoing + totalPlanned;
  const totalTreatmentRevenue = Math.round(scopeRecords.reduce((s, r) => s + r.billedAmount, 0) * 100) / 100;
  const totalTreatmentPaid = Math.round(scopeRecords.reduce((s, r) => s + r.paidAmount, 0) * 100) / 100;
  const totalCashPaid = Math.round(scopeRecords.reduce((s, r) => s + r.cashPaid, 0) * 100) / 100;
  const totalUpiPaid = Math.round(scopeRecords.reduce((s, r) => s + r.upiPaid, 0) * 100) / 100;
  const totalOtherPaid = Math.round(scopeRecords.reduce((s, r) => s + r.otherPaid, 0) * 100) / 100;
  const totalTreatmentBalance = Math.round(scopeRecords.reduce((s, r) => s + r.balance, 0) * 100) / 100;
  const totalUniquePatients = new Set(scopeRecords.map(r => r.patientId)).size;
  const overallCompletionRate = totalAll > 0 ? Math.round((totalCompleted / totalAll) * 1000) / 10 : 0;

  return {
    summary: {
      totalPlanned,
      totalOngoing,
      totalCompleted,
      totalTreatmentRevenue,
      totalTreatmentPaid,
      totalCashPaid,
      totalUpiPaid,
      totalOtherPaid,
      totalTreatmentBalance,
      totalUniquePatients,
      overallCompletionRate
    },
    categoryCards,
    filteredRecords: filteredRecords.map(({ catalogId: _cid, cashPaid: _cp, upiPaid: _up, otherPaid: _op, ...rest }) => rest),
    filteredSummaryRows
  };
}

export async function getTreatmentsReportData(params: TreatmentsFilterParams) {
  const page = Math.max(1, Number(params.page) || 1);
  const limit = Math.max(1, Math.min(10000, Number(params.limit) || 10));
  const skip = (page - 1) * limit;

  const { summary, categoryCards, filteredRecords, filteredSummaryRows } = await computeTreatmentsReportAll(params);

  return {
    summary,
    categoryCards,
    chartProcedures: filteredSummaryRows
      .filter(t => t.completedCount + (t.ongoingCount || 0) + t.plannedCount > 0)
      .slice(0, 7),
    records: filteredRecords.slice(skip, skip + limit),
    recordsPagination: {
      currentPage: page,
      pageSize: limit,
      totalRecords: filteredRecords.length,
      totalPages: Math.ceil(filteredRecords.length / limit) || 1
    },
    data: filteredSummaryRows.slice(skip, skip + limit),
    pagination: {
      currentPage: page,
      pageSize: limit,
      totalRecords: filteredSummaryRows.length,
      totalPages: Math.ceil(filteredSummaryRows.length / limit) || 1
    }
  };
}

export async function getTreatmentsExportData(params: TreatmentsFilterParams) {
  const { filteredRecords, filteredSummaryRows } = await computeTreatmentsReportAll(params);
  if (params.section === 'summary') {
    return filteredSummaryRows.map(r => ({
      category: r.category,
      treatmentName: r.treatmentName,
      completedCount: r.completedCount,
      ongoingCount: r.ongoingCount,
      pendingCount: r.plannedCount,
      uniquePatients: r.uniquePatients,
      revenue: `₹${r.revenue}`,
      paidAmount: `₹${r.paidAmount}`,
      balance: `₹${r.balance}`,
      completionRate: `${r.completionRate}%`
    }));
  }
  return filteredRecords.map(r => ({
    date: formatDateDMY(r.date),
    patientName: r.patientName,
    patientPhone: r.patientPhone,
    category: r.category,
    treatmentName: r.toothNumbers ? `${r.treatmentName} (#${r.toothNumbers})` : r.treatmentName,
    doctorName: r.doctorName,
    status: r.status,
    billedAmount: `₹${r.billedAmount}`,
    paidAmount: `₹${r.paidAmount}`,
    balance: `₹${r.balance}`,
    paymentStatus: r.paymentStatus
  }));
}

/**
 * 6. DOCTOR PERFORMANCE REPORT
 */
export async function getDoctorActivityReportData(startDateStr?: string, endDateStr?: string) {
  const { startDate, endDate } = parseDateRange(startDateStr, endDateStr);
  const dateFilter = buildPrismaDateFilter(startDate, endDate);

  const doctors = await prisma.staff.findMany({
    where: {
      role: { in: ['Head Doctor', 'Duty Doctor'] }
    },
    orderBy: { name: 'asc' }
  });

  const doctorIds = doctors.map(d => d.id);
  const visitWhere: any = { doctorId: { in: doctorIds } };
  if (dateFilter) visitWhere.createdAt = dateFilter;

  const [visits, completedAppts, completedSessions, completedPlanItems] = await Promise.all([
    prisma.visit.findMany({
      where: visitWhere,
      select: {
        id: true,
        doctorId: true,
        patientId: true,
        status: true,
        amountDue: true,
        treatmentFee: true,
        createdAt: true,
        payments: {
          where: { status: 'Completed' },
          select: { amount: true }
        }
      }
    }),
    prisma.appointment.findMany({
      where: {
        providerId: { in: doctorIds },
        status: 'Completed',
        ...(startDate || endDate
          ? {
              date: {
                ...(startDate ? { gte: startDate.toLocaleDateString('en-CA') } : {}),
                ...(endDate ? { lte: endDate.toLocaleDateString('en-CA') } : {})
              }
            }
          : {})
      },
      select: { id: true, providerId: true }
    }),
    prisma.treatmentSession.findMany({
      where: {
        doctorId: { in: doctorIds },
        status: 'Completed',
        ...(dateFilter ? { OR: [{ actualDate: dateFilter }, { createdAt: dateFilter }] } : {})
      },
      select: {
        id: true,
        doctorId: true,
        fee: true,
        treatmentPlanItem: { select: { catalogItem: { select: { name: true } } } }
      }
    }),
    prisma.treatmentPlanItem.findMany({
      where: {
        status: 'Completed',
        completedVisit: { doctorId: { in: doctorIds } },
        ...(dateFilter ? { completedAt: dateFilter } : {})
      },
      select: {
        id: true,
        catalogItem: { select: { name: true } },
        completedVisit: { select: { doctorId: true, treatmentFee: true } }
      }
    })
  ]);

  const patientIds = Array.from(new Set(visits.map(v => v.patientId)));
  const firstVisits = patientIds.length > 0
    ? await prisma.visit.groupBy({
        by: ['patientId'],
        where: { patientId: { in: patientIds } },
        _min: { createdAt: true }
      })
    : [];
  const firstVisitMap = new Map(firstVisits.map(fv => [fv.patientId, fv._min.createdAt]));

  const activeDaysSet = new Set(visits.map(v => v.createdAt.toLocaleDateString('en-CA')));
  let rangeDays = Math.max(1, activeDaysSet.size);
  if (startDate && endDate) {
    const diffMs = Math.max(0, endDate.getTime() - startDate.getTime());
    rangeDays = Math.max(1, Math.round(diffMs / (1000 * 60 * 60 * 24)));
  }

  const newPatientSetByDoc: Record<string, Set<string>> = {};
  const returningPatientSetByDoc: Record<string, Set<string>> = {};
  const uniquePatientSetByDoc: Record<string, Set<string>> = {};
  const completedByDoc: Record<string, number> = {};
  const cancelledByDoc: Record<string, number> = {};
  const totalByDoc: Record<string, number> = {};
  const revGenByDoc: Record<string, number> = {};
  const revCollByDoc: Record<string, number> = {};
  const apptsCompletedByDoc: Record<string, number> = {};
  const treatmentsPerformedByDoc: Record<string, number> = {};
  const treatmentDistByDoc: Record<string, Map<string, { treatmentName: string; count: number; revenue: number }>> = {};

  doctors.forEach(d => {
    newPatientSetByDoc[d.id] = new Set();
    returningPatientSetByDoc[d.id] = new Set();
    uniquePatientSetByDoc[d.id] = new Set();
    completedByDoc[d.id] = 0;
    cancelledByDoc[d.id] = 0;
    totalByDoc[d.id] = 0;
    revGenByDoc[d.id] = 0;
    revCollByDoc[d.id] = 0;
    apptsCompletedByDoc[d.id] = 0;
    treatmentsPerformedByDoc[d.id] = 0;
    treatmentDistByDoc[d.id] = new Map();
  });

  const addDocTreatment = (docId: string, name: string, rev: number, inc = 1) => {
    if (!treatmentDistByDoc[docId]) return;
    const curr = treatmentDistByDoc[docId].get(name) || { treatmentName: name, count: 0, revenue: 0 };
    curr.count += inc;
    curr.revenue = Math.round((curr.revenue + rev) * 100) / 100;
    treatmentDistByDoc[docId].set(name, curr);
  };

  visits.forEach(v => {
    if (!v.doctorId) return;
    totalByDoc[v.doctorId] = (totalByDoc[v.doctorId] || 0) + 1;
    if (v.status === 'COMPLETED') completedByDoc[v.doctorId] = (completedByDoc[v.doctorId] || 0) + 1;
    if (v.status === 'CANCELLED') {
      cancelledByDoc[v.doctorId] = (cancelledByDoc[v.doctorId] || 0) + 1;
      return;
    }

    uniquePatientSetByDoc[v.doctorId]?.add(v.patientId);
    revGenByDoc[v.doctorId] = (revGenByDoc[v.doctorId] || 0) + (v.amountDue || 0);
    revCollByDoc[v.doctorId] = (revCollByDoc[v.doctorId] || 0) + v.payments.reduce((s, p) => s + p.amount, 0);

    const minDate = firstVisitMap.get(v.patientId);
    let isNew = false;
    if (minDate) {
      if (!startDate && !endDate) isNew = true;
      else {
        const afterStart = !startDate || minDate >= startDate;
        const beforeEnd = !endDate || minDate <= endDate;
        if (afterStart && beforeEnd) isNew = true;
      }
    }

    if (isNew) newPatientSetByDoc[v.doctorId]?.add(v.patientId);
    else returningPatientSetByDoc[v.doctorId]?.add(v.patientId);
  });

  completedAppts.forEach(a => {
    if (a.providerId) apptsCompletedByDoc[a.providerId] = (apptsCompletedByDoc[a.providerId] || 0) + 1;
  });
  completedSessions.forEach(s => {
    if (!s.doctorId) return;
    apptsCompletedByDoc[s.doctorId] = (apptsCompletedByDoc[s.doctorId] || 0) + 1;
    const tName = s.treatmentPlanItem?.catalogItem?.name;
    if (tName) addDocTreatment(s.doctorId, tName, s.fee || 0, 1);
  });
  completedPlanItems.forEach(item => {
    const docId = item.completedVisit?.doctorId;
    if (!docId) return;
    treatmentsPerformedByDoc[docId] = (treatmentsPerformedByDoc[docId] || 0) + 1;
    const tName = item.catalogItem?.name;
    if (tName && !treatmentDistByDoc[docId]?.has(tName)) {
      addDocTreatment(docId, tName, item.completedVisit?.treatmentFee || 0, 1);
    }
  });

  return doctors.map(d => {
    const patientsHandled = uniquePatientSetByDoc[d.id]?.size || 0;
    const avgPatientsPerDay = Math.round((patientsHandled / rangeDays) * 10) / 10;
    const treatmentDistribution = Array.from(treatmentDistByDoc[d.id]?.values() || [])
      .sort((a, b) => b.count - a.count || b.revenue - a.revenue)
      .slice(0, 5);

    return {
      doctorId: d.id,
      doctorName: d.name,
      role: d.role,
      totalAssignedVisits: totalByDoc[d.id] || 0,
      patientsHandled,
      newPatientsSeen: newPatientSetByDoc[d.id]?.size || 0,
      returningPatientsSeen: returningPatientSetByDoc[d.id]?.size || 0,
      completedVisits: completedByDoc[d.id] || 0,
      appointmentsCompleted: Math.max(apptsCompletedByDoc[d.id] || 0, completedByDoc[d.id] || 0),
      cancelledVisits: cancelledByDoc[d.id] || 0,
      revenueGenerated: Math.round((revGenByDoc[d.id] || 0) * 100) / 100,
      revenueCollected: Math.round((revCollByDoc[d.id] || 0) * 100) / 100,
      treatmentsPerformed: treatmentsPerformedByDoc[d.id] || 0,
      avgPatientsPerDay,
      treatmentDistribution
    };
  });
}

/**
 * 7. MEDICINE DISPENSING REPORT
 */
export interface MedicineReportFilterParams {
  startDate?: string;
  endDate?: string;
  categoryId?: string;
  medicineId?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export async function getMedicinesReportData(params: MedicineReportFilterParams) {
  const page = Math.max(1, Number(params.page) || 1);
  const limit = Math.max(1, Math.min(10000, Number(params.limit) || 10));
  const skip = (page - 1) * limit;

  const { startDate, endDate } = parseDateRange(params.startDate, params.endDate);
  const dateFilter = buildPrismaDateFilter(startDate, endDate);

  const medWhere: any = {};
  if (params.categoryId && params.categoryId !== 'all') medWhere.categoryId = params.categoryId;
  if (params.medicineId && params.medicineId !== 'all') medWhere.id = params.medicineId;
  if (params.search && params.search.trim()) {
    const s = params.search.trim();
    medWhere.OR = [
      { name: { contains: s } },
      { genericName: { contains: s } }
    ];
  }

  const [medicines, totalRecords] = await Promise.all([
    prisma.medicine.findMany({
      where: medWhere,
      include: { category: true },
      orderBy: { name: 'asc' },
      skip,
      take: limit
    }),
    prisma.medicine.count({ where: medWhere })
  ]);

  const medicineIds = medicines.map(m => m.id);

  // Dispensing items in period (Dispensing.createdAt)
  const dispWhere: any = {
    medicineId: { in: medicineIds }
  };
  if (dateFilter) dispWhere.dispensing = { createdAt: dateFilter };

  const dispItems = await prisma.dispensingItem.findMany({
    where: dispWhere,
    select: {
      medicineId: true,
      prescribedQuantity: true,
      dispensedQuantity: true,
      dispensingId: true
    }
  });

  const dispensedQtyMap: Record<string, number> = {};
  const prescribedQtyMap: Record<string, number> = {};
  const txSets: Record<string, Set<string>> = {};

  dispItems.forEach(item => {
    dispensedQtyMap[item.medicineId] = (dispensedQtyMap[item.medicineId] || 0) + item.dispensedQuantity;
    prescribedQtyMap[item.medicineId] = (prescribedQtyMap[item.medicineId] || 0) + item.prescribedQuantity;
    if (!txSets[item.medicineId]) txSets[item.medicineId] = new Set();
    txSets[item.medicineId].add(item.dispensingId);
  });

  const rows = medicines.map(m => ({
    id: m.id,
    medicineName: m.name,
    genericName: m.genericName || '—',
    category: m.category?.name || '—',
    totalPrescribedQuantity: prescribedQtyMap[m.id] || 0,
    totalDispensedQuantity: dispensedQtyMap[m.id] || 0,
    dispensingTransactions: txSets[m.id]?.size || 0,
    currentStock: m.currentStock
  }));

  // Summary counts across all medicines in date range
  const allDispWhere: any = {};
  if (dateFilter) allDispWhere.dispensing = { createdAt: dateFilter };

  const totalDispensedAgg = await prisma.dispensingItem.aggregate({
    where: allDispWhere,
    _sum: { dispensedQuantity: true }
  });

  return {
    summary: {
      totalDispensedUnits: totalDispensedAgg._sum.dispensedQuantity || 0
    },
    data: rows,
    pagination: {
      currentPage: page,
      pageSize: limit,
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit)
    }
  };
}

export async function getMedicinesExportData(params: MedicineReportFilterParams) {
  const { startDate, endDate } = parseDateRange(params.startDate, params.endDate);
  const dateFilter = buildPrismaDateFilter(startDate, endDate);

  const medWhere: any = {};
  if (params.categoryId && params.categoryId !== 'all') medWhere.categoryId = params.categoryId;
  if (params.medicineId && params.medicineId !== 'all') medWhere.id = params.medicineId;
  if (params.search && params.search.trim()) {
    const s = params.search.trim();
    medWhere.OR = [
      { name: { contains: s } },
      { genericName: { contains: s } }
    ];
  }

  const medicines = await prisma.medicine.findMany({
    where: medWhere,
    include: { category: true },
    orderBy: { name: 'asc' }
  });

  const dispWhere: any = { medicineId: { in: medicines.map(m => m.id) } };
  if (dateFilter) dispWhere.dispensing = { createdAt: dateFilter };

  const dispItems = await prisma.dispensingItem.findMany({
    where: dispWhere,
    select: {
      medicineId: true,
      prescribedQuantity: true,
      dispensedQuantity: true,
      dispensingId: true
    }
  });

  const dispensedQtyMap: Record<string, number> = {};
  const prescribedQtyMap: Record<string, number> = {};
  const txSets: Record<string, Set<string>> = {};

  dispItems.forEach(item => {
    dispensedQtyMap[item.medicineId] = (dispensedQtyMap[item.medicineId] || 0) + item.dispensedQuantity;
    prescribedQtyMap[item.medicineId] = (prescribedQtyMap[item.medicineId] || 0) + item.prescribedQuantity;
    if (!txSets[item.medicineId]) txSets[item.medicineId] = new Set();
    txSets[item.medicineId].add(item.dispensingId);
  });

  return medicines.map(m => ({
    medicineName: m.name,
    genericName: m.genericName || '—',
    category: m.category?.name || '—',
    totalPrescribedQuantity: prescribedQtyMap[m.id] || 0,
    totalDispensedQuantity: dispensedQtyMap[m.id] || 0,
    dispensingTransactions: txSets[m.id]?.size || 0,
    currentStock: m.currentStock
  }));
}

/**
 * 8. INVENTORY MOVEMENTS REPORT
 */
export interface InventoryMovementsFilterParams {
  startDate?: string;
  endDate?: string;
  medicineId?: string;
  movementType?: string; // 'PURCHASE_RECEIPT' | 'DISPENSING' | 'ADJUSTMENT' | 'all'
  page?: number;
  limit?: number;
}

export function buildInventoryWhereClause(params: InventoryMovementsFilterParams) {
  const { startDate, endDate } = parseDateRange(params.startDate, params.endDate);
  const dateFilter = buildPrismaDateFilter(startDate, endDate);

  const where: any = {};
  if (dateFilter) where.createdAt = dateFilter;
  if (params.medicineId && params.medicineId !== 'all') where.medicineId = params.medicineId;
  if (params.movementType && params.movementType !== 'all') where.movementType = params.movementType;
  return where;
}

export async function getInventoryMovementsReportData(params: InventoryMovementsFilterParams) {
  const page = Math.max(1, Number(params.page) || 1);
  const limit = Math.max(1, Math.min(10000, Number(params.limit) || 10));
  const skip = (page - 1) * limit;

  const where = buildInventoryWhereClause(params);

  const { startDate, endDate } = parseDateRange(params.startDate, params.endDate);
  const dateFilter = buildPrismaDateFilter(startDate, endDate);

  // Summary counts for movements in window
  const summaryWhere: any = {};
  if (dateFilter) summaryWhere.createdAt = dateFilter;
  if (params.medicineId && params.medicineId !== 'all') summaryWhere.medicineId = params.medicineId;

  const [receiptsAgg, dispensingAgg, adjustmentAgg, adjustmentCount] = await Promise.all([
    prisma.stockMovement.aggregate({
      where: { ...summaryWhere, movementType: 'PURCHASE_RECEIPT' },
      _sum: { quantity: true }
    }),
    prisma.stockMovement.aggregate({
      where: { ...summaryWhere, movementType: 'DISPENSING' },
      _sum: { quantity: true }
    }),
    prisma.stockMovement.aggregate({
      where: { ...summaryWhere, movementType: 'ADJUSTMENT' },
      _sum: { quantity: true }
    }),
    prisma.stockMovement.count({
      where: { ...summaryWhere, movementType: 'ADJUSTMENT' }
    })
  ]);

  const stockReceived = receiptsAgg._sum.quantity || 0;
  const stockDispensed = Math.abs(dispensingAgg._sum.quantity || 0);
  const netAdjustmentQuantity = adjustmentAgg._sum.quantity || 0;

  const [movements, totalRecords] = await Promise.all([
    prisma.stockMovement.findMany({
      where,
      skip,
      take: limit,
      include: { medicine: { select: { name: true } } },
      orderBy: { createdAt: 'desc' }
    }),
    prisma.stockMovement.count({ where })
  ]);

  const rows = movements.map(m => ({
    id: m.id,
    dateTime: m.createdAt.toISOString(),
    medicineName: m.medicine?.name || 'Unknown',
    movementType: m.movementType,
    quantity: m.quantity,
    balanceAfter: m.balanceAfter,
    referenceType: m.referenceType || '—',
    referenceId: m.referenceId || '—',
    performedBy: m.performedBy || 'Staff',
    reason: m.reason || '—'
  }));

  return {
    summary: {
      stockReceived,
      stockDispensed,
      adjustmentCount,
      netAdjustmentQuantity
    },
    data: rows,
    pagination: {
      currentPage: page,
      pageSize: limit,
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit)
    }
  };
}

export async function getInventoryMovementsExportData(params: InventoryMovementsFilterParams) {
  const where = buildInventoryWhereClause(params);

  const movements = await prisma.stockMovement.findMany({
    where,
    include: { medicine: { select: { name: true } } },
    orderBy: { createdAt: 'desc' }
  });

  return movements.map(m => ({
    dateTime: formatDateDMY(m.createdAt),
    medicineName: m.medicine?.name || 'Unknown',
    movementType:
      m.movementType === 'PURCHASE_RECEIPT'
        ? 'Stock Bill Receipt'
        : m.movementType === 'DISPENSING'
          ? 'Dispensing'
          : 'Adjustment',
    quantity: m.quantity > 0 ? `+${m.quantity}` : `${m.quantity}`,
    balanceAfter: m.balanceAfter,
    referenceType: m.referenceType || '—',
    referenceId: m.referenceId || '—',
    performedBy: m.performedBy || 'Staff',
    reason: m.reason || '—'
  }));
}

/**
 * 9. PROCUREMENT / PURCHASE ORDERS REPORT
 */
export interface ProcurementFilterParams {
  startDate?: string;
  endDate?: string;
  supplierId?: string;
  status?: string;
  itemType?: string; // 'all' | 'medicine' | 'material'
  search?: string;
  page?: number;
  limit?: number;
}

const DERIVED_PO_PAYMENT_STATUSES = new Set(['Paid', 'Partial Payment', 'Unpaid', 'Collected']);

function computePOStatusLabel(po: {
  status: string;
  items?: Array<{ orderedQuantity: number; unitCost: number }>;
  bills?: Array<{ amount: number; status?: string; payments?: Array<{ amount: number }> }>;
}): string {
  const activeBills = po.bills || [];
  if (activeBills.length > 0) {
    const billedAmount = activeBills.reduce((sum, b) => sum + b.amount, 0);
    const paidAmount = activeBills.reduce(
      (sum, b) => sum + (b.payments || []).reduce((pSum, p) => pSum + p.amount, 0),
      0
    );
    const balance = Math.max(0, Math.round((billedAmount - paidAmount) * 100) / 100);
    if (balance === 0 && billedAmount > 0) return 'Paid';
    if (paidAmount > 0 || activeBills.some(b => b.status === 'Partial')) return 'Partial Payment';
    return 'Unpaid';
  }
  if (po.status === 'Received') return 'Collected';
  if (po.status === 'Partially Received') return 'Partially Collected';
  if (po.status === 'Ordered') return 'Waiting for Receive';
  return po.status;
}

export function buildProcurementWhereClause(params: ProcurementFilterParams) {
  const { startDate, endDate } = parseDateRange(params.startDate, params.endDate);
  const dateFilter = buildPrismaDateFilter(startDate, endDate);

  const where: any = {};
  if (dateFilter) where.orderDate = dateFilter;
  if (params.supplierId && params.supplierId !== 'all') where.supplierId = params.supplierId;
  if (params.status && params.status !== 'all' && !DERIVED_PO_PAYMENT_STATUSES.has(params.status)) {
    where.status = params.status;
  }
  return where;
}

export async function getProcurementReportData(params: ProcurementFilterParams) {
  const page = Math.max(1, Number(params.page) || 1);
  const limit = Math.max(1, Math.min(10000, Number(params.limit) || 10));
  const skip = (page - 1) * limit;

  const where = buildProcurementWhereClause(params);

  const { startDate, endDate } = parseDateRange(params.startDate, params.endDate);
  const dateFilter = buildPrismaDateFilter(startDate, endDate);

  const summaryWhere: any = {};
  if (dateFilter) summaryWhere.orderDate = dateFilter;
  if (params.supplierId && params.supplierId !== 'all') summaryWhere.supplierId = params.supplierId;

  const searchLower = params.search?.trim().toLowerCase() || '';

  const [summaryPOsRaw, filteredPOsRaw] = await Promise.all([
    prisma.purchaseOrder.findMany({
      where: summaryWhere,
      include: {
        supplier: { include: { categories: { include: { medicineCategory: true } } } },
        items: { include: { medicine: { include: { category: true } } } }
      }
    }),
    prisma.purchaseOrder.findMany({
      where,
      include: {
        supplier: { include: { categories: { include: { medicineCategory: true } } } },
        items: { include: { medicine: { include: { category: true } } } },
        bills: {
          where: { status: { not: 'Cancelled' } },
          include: { payments: true },
          orderBy: { createdAt: 'desc' }
        }
      },
      orderBy: { orderDate: 'desc' }
    })
  ]);

  const summaryPOs = summaryPOsRaw.filter(po =>
    matchesItemTypeFilter(params.itemType, po.items, po.supplier?.categories)
  );
  const totalPOs = summaryPOs.length;
  const draftPOs = summaryPOs.filter(p => p.status === 'Draft').length;
  const orderedPOs = summaryPOs.filter(p => p.status === 'Ordered').length;
  const partiallyReceivedPOs = summaryPOs.filter(p => p.status === 'Partially Received').length;
  const receivedPOs = summaryPOs.filter(p => p.status === 'Received').length;
  const cancelledPOs = summaryPOs.filter(p => p.status === 'Cancelled').length;

  const matchingOrders = filteredPOsRaw.filter(po => {
    if (!matchesItemTypeFilter(params.itemType, po.items, po.supplier?.categories)) return false;
    if (params.status && DERIVED_PO_PAYMENT_STATUSES.has(params.status)) {
      if (computePOStatusLabel(po) !== params.status) return false;
    }
    if (searchLower) {
      const invNums = (po.bills || []).map(b => b.invoiceNumber || '').join(' ').toLowerCase();
      const supName = (po.supplier?.name || '').toLowerCase();
      const ordNum = (po.orderNumber || '').toLowerCase();
      const medNames = (po.items || []).map(i => i.medicine?.name || '').join(' ').toLowerCase();
      return (
        ordNum.includes(searchLower) ||
        invNums.includes(searchLower) ||
        supName.includes(searchLower) ||
        medNames.includes(searchLower)
      );
    }
    return true;
  });

  const totalRecords = matchingOrders.length;
  const orders = matchingOrders.slice(skip, skip + limit);

  const rows = orders.map(po => {
    const orderedQuantity = po.items.reduce((sum, item) => sum + item.orderedQuantity, 0);
    const receivedQuantity = po.items.reduce((sum, item) => sum + item.receivedQuantity, 0);
    const itemsCostValue = po.items.reduce((sum, item) => sum + (item.orderedQuantity * item.unitCost), 0);
    const activeBills = po.bills || [];
    const billedAmount = activeBills.length > 0
      ? activeBills.reduce((sum, b) => sum + b.amount, 0)
      : itemsCostValue;
    const paidAmount = activeBills.reduce(
      (sum, b) => sum + (b.payments || []).reduce((pSum, p) => pSum + p.amount, 0),
      0
    );
    const roundedBilled = Math.round(billedAmount * 100) / 100;
    const roundedPaid = Math.round(paidAmount * 100) / 100;
    const balance = Math.max(0, Math.round((roundedBilled - roundedPaid) * 100) / 100);
    const paymentStatus = activeBills.length > 0
      ? (balance === 0 ? 'Paid' : roundedPaid > 0 ? 'Partial Payment' : 'Unpaid')
      : po.status;
    const invoiceNumber = activeBills.length > 0
      ? activeBills.map(b => b.invoiceNumber).filter(Boolean).join(', ')
      : null;

    return {
      id: po.id,
      orderNumber: po.orderNumber,
      invoiceNumber,
      supplierName: po.supplier?.name || '—',
      orderDate: po.orderDate.toISOString(),
      lineItemsCount: po.items.length,
      orderedQuantity,
      receivedQuantity,
      totalCostValue: roundedBilled,
      billedAmount: roundedBilled,
      paidAmount: roundedPaid,
      balance,
      paymentStatus,
      status: po.status
    };
  });

  // Supplier bill & stock summary
  const suppliers = await prisma.supplier.findMany({
    where: params.supplierId && params.supplierId !== 'all' ? { id: params.supplierId } : {},
    include: {
      purchaseOrders: {
        where: dateFilter ? { orderDate: dateFilter } : {},
        include: {
          items: true,
          bills: {
            where: { status: { not: 'Cancelled' } },
            include: { payments: true }
          }
        },
        orderBy: { orderDate: 'desc' }
      }
    }
  });

  const supplierSummaries = suppliers.map(s => {
    const pos = s.purchaseOrders || [];
    let itemsOrdered = 0;
    let itemsReceived = 0;
    let purchaseValue = 0;

    pos.forEach(po => {
      let itemsVal = 0;
      po.items.forEach(item => {
        itemsOrdered += item.orderedQuantity;
        itemsReceived += item.receivedQuantity;
        itemsVal += (item.orderedQuantity * item.unitCost);
      });
      const activeBills = po.bills || [];
      purchaseValue += activeBills.length > 0
        ? activeBills.reduce((bSum, b) => bSum + b.amount, 0)
        : itemsVal;
    });

    const lastOrderDate = pos[0]?.orderDate ? pos[0].orderDate.toISOString() : null;

    return {
      supplierId: s.id,
      supplierName: s.name,
      contactPerson: s.contactPerson || '—',
      phone: s.phone || '—',
      totalPOs: pos.length,
      totalItemsOrdered: itemsOrdered,
      totalItemsReceived: itemsReceived,
      totalPurchaseValue: Math.round(purchaseValue * 100) / 100,
      lastOrderDate
    };
  });

  // Financial metrics for Supplier Bills & Payments respecting respective date fields (Corrections 4, 6, 11)
  const billDateFilter = buildPrismaDateFilter(startDate, endDate);
  const billWhere: any = {
    status: { not: 'Cancelled' }
  };
  if (billDateFilter) billWhere.invoiceDate = billDateFilter;
  if (params.supplierId && params.supplierId !== 'all') billWhere.supplierId = params.supplierId;

  const paymentDateFilter = buildPrismaDateFilter(startDate, endDate);
  const paymentWhere: any = {};
  if (paymentDateFilter) paymentWhere.date = paymentDateFilter;
  if (params.supplierId && params.supplierId !== 'all') paymentWhere.bill = { supplierId: params.supplierId };

  const [allBillsInPeriodRaw, allPaymentsInPeriodRaw, allUncancelledBillsRaw, labRequestsInPeriod] = await Promise.all([
    prisma.supplierBill.findMany({
      where: billWhere,
      include: {
        payments: true,
        supplier: { include: { categories: { include: { medicineCategory: true } } } },
        purchaseOrder: { include: { items: { include: { medicine: { include: { category: true } } } } } }
      }
    }),
    prisma.supplierPayment.findMany({
      where: paymentWhere,
      include: {
        bill: {
          include: {
            supplier: { include: { categories: { include: { medicineCategory: true } } } },
            purchaseOrder: { include: { items: { include: { medicine: { include: { category: true } } } } } }
          }
        }
      }
    }),
    // All uncancelled bills ever (for accurate global/supplier outstanding payable balance)
    prisma.supplierBill.findMany({
      where: {
        status: { not: 'Cancelled' },
        ...(params.supplierId && params.supplierId !== 'all' ? { supplierId: params.supplierId } : {})
      },
      include: {
        payments: true,
        supplier: { include: { categories: { include: { medicineCategory: true } } } },
        purchaseOrder: { include: { items: { include: { medicine: { include: { category: true } } } } } }
      }
    }),
    // Lab requests and fabrication expenses in the period
    prisma.labRequest.findMany({
      where: {
        treatmentPlanItemId: { not: null },
        ...(dateFilter ? { createdAt: dateFilter } : {})
      },
      include: {
        lab: true,
        patient: { select: { id: true, name: true, phone: true } },
        treatmentPlanItem: {
          include: { catalogItem: { select: { id: true, name: true, category: true } } }
        }
      },
      orderBy: { createdAt: 'desc' }
    })
  ]);

  const matchesBillSearch = (b: { invoiceNumber?: string | null; supplier?: { name?: string | null } | null }) => {
    if (!searchLower) return true;
    return (
      (b.invoiceNumber || '').toLowerCase().includes(searchLower) ||
      (b.supplier?.name || '').toLowerCase().includes(searchLower)
    );
  };

  const allBillsInPeriod = allBillsInPeriodRaw.filter(
    b =>
      matchesItemTypeFilter(params.itemType, b.purchaseOrder?.items, b.supplier?.categories) &&
      matchesBillSearch(b)
  );
  const allUncancelledBills = allUncancelledBillsRaw.filter(b =>
    matchesItemTypeFilter(params.itemType, b.purchaseOrder?.items, b.supplier?.categories)
  );
  const allPaymentsInPeriod = allPaymentsInPeriodRaw.filter(
    p =>
      matchesItemTypeFilter(params.itemType, p.bill?.purchaseOrder?.items, p.bill?.supplier?.categories) &&
      matchesBillSearch(p.bill)
  );

  const totalLabOrders = labRequestsInPeriod.length;
  const labOrdersGoing = labRequestsInPeriod.filter(r => ['Order to Send', 'Sent', 'In Progress'].includes(r.status)).length;
  const labOrdersCollected = labRequestsInPeriod.filter(r => ['Received', 'Delivered'].includes(r.status)).length;

  const totalBilledAmount = allBillsInPeriod.reduce((sum, b) => sum + b.amount, 0);
  const totalPaidAmount = allPaymentsInPeriod.reduce((sum, p) => sum + p.amount, 0);

  // Overall outstanding payable balance across active bills
  const totalEverBilled = allUncancelledBills.reduce((sum, b) => sum + b.amount, 0);
  const totalEverPaid = allUncancelledBills.reduce((sum, b) => sum + b.payments.reduce((pSum, p) => pSum + p.amount, 0), 0);
  const totalOutstandingBalance = Math.max(0, Math.round((totalEverBilled - totalEverPaid) * 100) / 100);

  // Status breakdown of bills in period (both count and ₹ amount)
  const billStatusCounts = {
    Unpaid: allBillsInPeriod.filter(b => b.status === 'Unpaid').length,
    Partial: allBillsInPeriod.filter(b => b.status === 'Partial').length,
    Paid: allBillsInPeriod.filter(b => b.status === 'Paid').length
  };
  const billStatusAmounts = {
    Unpaid: Math.round(allBillsInPeriod.filter(b => b.status === 'Unpaid').reduce((sum, b) => sum + b.amount, 0) * 100) / 100,
    Partial: Math.round(allBillsInPeriod.filter(b => b.status === 'Partial').reduce((sum, b) => sum + b.amount, 0) * 100) / 100,
    Paid: Math.round(allBillsInPeriod.filter(b => b.status === 'Paid').reduce((sum, b) => sum + b.amount, 0) * 100) / 100
  };

  // Payment methods breakdown in period
  const paymentMethodBreakdown: Record<string, number> = {};
  allPaymentsInPeriod.forEach(p => {
    paymentMethodBreakdown[p.method] = (paymentMethodBreakdown[p.method] || 0) + p.amount;
  });

  return {
    summary: {
      totalPOs,
      draftPOs,
      orderedPOs,
      partiallyReceivedPOs,
      receivedPOs,
      cancelledPOs,
      // Phase C financial metrics
      totalBillsCount: allBillsInPeriod.length,
      totalBilledAmount: Math.round(totalBilledAmount * 100) / 100,
      totalPaidAmount: Math.round(totalPaidAmount * 100) / 100,
      totalOutstandingBalance,
      billStatusCounts,
      billStatusAmounts,
      paymentMethodBreakdown,
      // Dental Lab Orders Tracking
      totalLabOrders,
      labOrdersGoing,
      labOrdersCollected
    },
    data: rows,
    bills: allBillsInPeriod.map(b => {
      const bPaid = b.payments.reduce((sum, p) => sum + p.amount, 0);
      return {
        id: b.id,
        invoiceNumber: b.invoiceNumber,
        invoiceDate: b.invoiceDate.toISOString(),
        supplierId: b.supplierId,
        amount: b.amount,
        totalPaid: Math.round(bPaid * 100) / 100,
        balance: Math.max(0, Math.round((b.amount - bPaid) * 100) / 100),
        status: b.status,
        purchaseOrderId: b.purchaseOrderId
      };
    }),
    payments: allPaymentsInPeriod.map(p => ({
      id: p.id,
      billId: p.supplierBillId,
      invoiceNumber: p.bill.invoiceNumber,
      supplierName: p.bill.supplier?.name || '—',
      amount: p.amount,
      method: p.method,
      date: p.date.toISOString(),
      notes: p.notes
    })),
    labOrders: labRequestsInPeriod.map(r => ({
      id: r.id,
      orderDate: r.createdAt.toISOString(),
      labId: r.labId,
      labName: r.lab?.name || 'Unknown Lab',
      patientId: r.patientId,
      patientName: r.patient?.name || 'Unknown',
      patientPhone: r.patient?.phone || '—',
      workType: r.workType,
      toothNumbers: r.toothNumbers ? `#${r.toothNumbers}` : 'General',
      shade: r.shade || undefined,
      cost: r.cost || 0,
      status: r.status,
      sentDate: r.sentDate ? r.sentDate.toISOString() : null,
      expectedDeliveryDate: r.expectedDeliveryDate ? r.expectedDeliveryDate.toISOString() : null,
      receivedDate: r.receivedDate ? r.receivedDate.toISOString() : null,
      instructions: r.instructions || null
    })),
    supplierSummary: supplierSummaries,
    pagination: {
      currentPage: page,
      pageSize: limit,
      totalRecords,
      totalPages: Math.ceil(totalRecords / limit)
    }
  };
}

export async function getProcurementExportData(params: ProcurementFilterParams) {
  const where = buildProcurementWhereClause(params);
  const searchLower = params.search?.trim().toLowerCase() || '';

  const ordersRaw = await prisma.purchaseOrder.findMany({
    where,
    include: {
      supplier: { include: { categories: { include: { medicineCategory: true } } } },
      items: { include: { medicine: { include: { category: true } } } },
      bills: {
        where: { status: { not: 'Cancelled' } },
        include: { payments: true },
        orderBy: { createdAt: 'desc' }
      }
    },
    orderBy: { orderDate: 'desc' }
  });

  const orders = ordersRaw.filter(po => {
    if (!matchesItemTypeFilter(params.itemType, po.items, po.supplier?.categories)) return false;
    if (params.status && DERIVED_PO_PAYMENT_STATUSES.has(params.status)) {
      if (computePOStatusLabel(po) !== params.status) return false;
    }
    if (searchLower) {
      const invNums = (po.bills || []).map(b => b.invoiceNumber || '').join(' ').toLowerCase();
      const supName = (po.supplier?.name || '').toLowerCase();
      const ordNum = (po.orderNumber || '').toLowerCase();
      return ordNum.includes(searchLower) || invNums.includes(searchLower) || supName.includes(searchLower);
    }
    return true;
  });

  return orders.map(po => {
    const receivedQuantity = po.items.reduce((sum, item) => sum + item.receivedQuantity, 0);
    const itemsCostValue = po.items.reduce((sum, item) => sum + (item.orderedQuantity * item.unitCost), 0);
    const activeBills = po.bills || [];
    const billedAmount = activeBills.length > 0
      ? activeBills.reduce((sum, b) => sum + b.amount, 0)
      : itemsCostValue;
    const paidAmount = activeBills.reduce(
      (sum, b) => sum + (b.payments || []).reduce((pSum, p) => pSum + p.amount, 0),
      0
    );
    const balance = Math.max(0, Math.round((billedAmount - paidAmount) * 100) / 100);
    const paymentStatus = activeBills.length > 0
      ? (balance === 0 ? 'Paid' : paidAmount > 0 ? 'Partial Payment' : 'Unpaid')
      : po.status;
    const invoiceNumber = activeBills.length > 0
      ? activeBills.map(b => b.invoiceNumber).filter(Boolean).join(', ')
      : '—';

    return {
      orderNumber: po.orderNumber,
      invoiceNumber,
      supplierName: po.supplier?.name || '—',
      orderDate: formatDateDMY(po.orderDate),
      lineItemsCount: po.items.length,
      receivedQuantity,
      totalCostValue: `₹${Math.round(billedAmount * 100) / 100}`,
      paidAmount: `₹${Math.round(paidAmount * 100) / 100}`,
      balance: `₹${balance}`,
      status: paymentStatus
    };
  });
}

// ══════════════════════════════════════════════════════════════════════════════
// 10. LAB ORDERS & FABRICATION EXPENSES REPORT
// ══════════════════════════════════════════════════════════════════════════════

export interface LabReportFilterParams {
  startDate?: string;
  endDate?: string;
  labId?: string;
  status?: string;
  search?: string;
  page?: string;
  limit?: string;
}

export async function getLabReportData(params: LabReportFilterParams) {
  const { startDate, endDate } = parseDateRange(params.startDate, params.endDate);
  const dateFilter = buildPrismaDateFilter(startDate, endDate);

  const where: any = {
    treatmentPlanItemId: { not: null }
  };

  if (dateFilter) {
    where.createdAt = dateFilter;
  }

  if (params.labId && params.labId !== 'all') {
    where.labId = params.labId;
  }

  if (params.status && params.status !== 'all') {
    if (params.status === 'pending') {
      where.status = { not: 'Received' };
    } else {
      where.status = params.status;
    }
  }

  if (params.search && params.search.trim()) {
    const q = params.search.trim();
    where.OR = [
      { patient: { name: { contains: q } } },
      { patient: { phone: { contains: q } } },
      { workType: { contains: q } },
      { toothNumbers: { contains: q } },
      { shade: { contains: q } },
      { instructions: { contains: q } },
      { lab: { name: { contains: q } } }
    ];
  }

  const page = Math.max(1, parseInt(params.page || '1', 10));
  const limit = Math.min(10000, Math.max(1, parseInt(params.limit || '10', 10)));
  const skip = (page - 1) * limit;

  const allMatching = await prisma.labRequest.findMany({
    where,
    include: {
      lab: true
    }
  });

  const totalLabOrders = allMatching.length;
  const totalLabExpenses = Math.round(allMatching.reduce((sum, r) => sum + (r.cost || 0), 0) * 100) / 100;
  const pendingOrders = allMatching.filter(r => r.status !== 'Received').length;
  const receivedOrders = allMatching.filter(r => r.status === 'Received').length;

  const labMap = new Map<string, { labId: string; labName: string; totalOrders: number; totalCost: number }>();
  allMatching.forEach(r => {
    const lId = r.labId;
    const lName = r.lab?.name || 'Unknown Lab';
    const entry = labMap.get(lId) || { labId: lId, labName: lName, totalOrders: 0, totalCost: 0 };
    entry.totalOrders += 1;
    entry.totalCost += (r.cost || 0);
    labMap.set(lId, entry);
  });
  const partnerLabsSummary = Array.from(labMap.values()).map(l => ({
    ...l,
    totalCost: Math.round(l.totalCost * 100) / 100
  })).sort((a, b) => b.totalCost - a.totalCost);

  const totalRecords = totalLabOrders;
  const totalPages = Math.ceil(totalRecords / limit) || 1;

  const records = await prisma.labRequest.findMany({
    where,
    include: {
      lab: true,
      patient: { select: { id: true, name: true, phone: true, age: true, gender: true } },
      treatmentPlanItem: {
        include: { catalogItem: { select: { id: true, name: true, category: true } } }
      }
    },
    orderBy: { createdAt: 'desc' },
    skip,
    take: limit
  });

  const rows = records.map(r => ({
    id: r.id,
    orderDate: r.createdAt.toISOString(),
    labId: r.labId,
    labName: r.lab?.name || 'Unknown Lab',
    patientId: r.patientId,
    patientName: r.patient?.name || 'Unknown',
    patientPhone: r.patient?.phone || '—',
    workType: r.workType,
    toothNumbers: r.toothNumbers ? `#${r.toothNumbers}` : 'General',
    shade: r.shade || undefined,
    cost: r.cost || 0,
    status: r.status,
    sentDate: r.sentDate ? r.sentDate.toISOString() : null,
    expectedDeliveryDate: r.expectedDeliveryDate ? r.expectedDeliveryDate.toISOString() : null,
    receivedDate: r.receivedDate ? r.receivedDate.toISOString() : null,
    instructions: r.instructions || null
  }));

  return {
    summary: {
      totalLabOrders,
      totalLabExpenses,
      pendingOrders,
      receivedOrders,
      partnerLabsSummary
    },
    data: rows,
    pagination: {
      currentPage: page,
      pageSize: limit,
      totalRecords,
      totalPages
    }
  };
}

export async function getLabExportData(params: LabReportFilterParams) {
  const { startDate, endDate } = parseDateRange(params.startDate, params.endDate);
  const dateFilter = buildPrismaDateFilter(startDate, endDate);

  const where: any = {
    treatmentPlanItemId: { not: null }
  };
  if (dateFilter) where.createdAt = dateFilter;
  if (params.labId && params.labId !== 'all') where.labId = params.labId;
  if (params.status && params.status !== 'all') {
    if (params.status === 'pending') {
      where.status = { not: 'Received' };
    } else {
      where.status = params.status;
    }
  }

  const records = await prisma.labRequest.findMany({
    where,
    include: {
      lab: true,
      patient: { select: { name: true, phone: true } }
    },
    orderBy: { createdAt: 'desc' }
  });

  const formatDateStr = (d?: Date | null) => d ? new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—';

  return records.map(r => ({
    labName: r.lab?.name || 'Unknown Lab',
    patientName: r.patient?.name || 'Unknown',
    patientPhone: r.patient?.phone || '—',
    orderDate: formatDateStr(r.createdAt),
    workType: r.shade ? `${r.workType} (Shade: ${r.shade})` : r.workType,
    teeth: r.toothNumbers ? `#${r.toothNumbers}` : 'General',
    status: r.status,
    sentDate: formatDateStr(r.sentDate),
    deliveryExpected: formatDateStr(r.expectedDeliveryDate),
    receivedDate: formatDateStr(r.receivedDate)
  }));
}
