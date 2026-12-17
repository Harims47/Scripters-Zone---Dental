import { Request, Response, NextFunction } from 'express';
import { prisma } from '../db';
import { generateCSV, generateXLSX, generatePDF, ExportColumn } from '../services/exportService';
import { formatDateDMY } from '../services/pdf/clinicBranding';

export interface UnifiedAppointmentItem {
  id: string;
  source: 'DIRECT_BOOKING' | 'CLINICAL_SITTING';
  sourceLabel: string;
  patientId: string;
  patientName: string;
  patientPhone: string;
  patient?: any;
  doctorId: string | null;
  doctorName: string;
  providerId: string | null; // For backwards compatibility
  date: string;
  time: string;
  type: string;
  procedureName: string;
  procedureCategory?: string | null;
  sittingInfo: string | null;
  sittingNumber?: number;
  totalSittings?: number;
  status: string;
  notes: string;
  photoUrl?: string | null;
  createdAt?: any;
}

/**
 * Builds unified appointments feed from both:
 * 1. Registered Patient Appointments (prisma.appointment)
 * 2. Clinical Sittings marked during Doctor Consultations (prisma.treatmentSession)
 */
async function buildUnifiedAppointments(query: any): Promise<UnifiedAppointmentItem[]> {
  const search = (query.search as string || '').trim().toLowerCase();
  const status = query.status as string;
  const date = query.date as string;
  const startDate = (query.startDate as string || '').trim();
  const endDate = (query.endDate as string || '').trim();
  const doctor = query.doctor as string;
  const source = query.source as string;
  const procedure = (query.procedure as string || '').trim().toLowerCase();

  // 1. Fetch direct appointments
  const directAppts = await prisma.appointment.findMany({
    include: {
      visit: {
        include: {
          consultation: true,
          queueEntry: true
        }
      }
    },
    orderBy: [{ date: 'asc' }, { time: 'asc' }]
  });

  // 2. Fetch clinical consulting sittings
  const sittings = await prisma.treatmentSession.findMany({
    where: {
      OR: [
        { plannedDate: { not: null } },
        { nextSittingDate: { not: null } },
        { status: { in: ['Planned', 'In Progress', 'Completed'] } }
      ]
    },
    include: {
      doctor: true,
      visit: {
        include: {
          consultation: true,
          queueEntry: true
        }
      },
      treatmentPlanItem: {
        include: {
          catalogItem: true,
          completedVisit: {
            include: {
              consultation: true,
              queueEntry: true
            }
          },
          treatmentPlan: {
            include: {
              patient: {
                include: {
                  visits: {
                    include: {
                      consultation: true,
                      queueEntry: true
                    },
                    orderBy: { createdAt: 'desc' },
                    take: 5
                  }
                }
              }
            }
          }
        }
      }
    },
    orderBy: { createdAt: 'desc' }
  });

  // Collect patient IDs to batch load patient info for direct appointments
  const directPatientIds = Array.from(new Set(directAppts.map(a => a.patientId).filter(Boolean)));

  const [patients, staffList, userList] = await Promise.all([
    prisma.patient.findMany({
      where: { id: { in: directPatientIds } },
      include: {
        visits: {
          include: {
            consultation: true,
            queueEntry: true
          },
          orderBy: { createdAt: 'desc' }
        }
      }
    }),
    prisma.staff.findMany(), // Load all staff members to resolve doctors accurately
    prisma.user.findMany({ include: { staff: true } }) // Load users to resolve doctor ID from user ID
  ]);

  const patientMap = new Map<string, any>(patients.map(p => [p.id, p]));
  const staffMap = new Map<string, any>();
  staffList.forEach(s => staffMap.set(s.id, s));
  userList.forEach(u => {
    if (u.staff) {
      staffMap.set(u.id, u.staff);
    } else {
      staffMap.set(u.id, { id: u.id, name: u.username, role: u.role });
    }
  });

  const unified: UnifiedAppointmentItem[] = [];

  // Map Direct Appointments
  for (const a of directAppts) {
    const pt = patientMap.get(a.patientId);
    const linkedVisit = (a as any).visit;
    // Fallback: match visit on same date if not directly linked by appointmentId
    const sameDateVisit = pt?.visits?.find((v: any) => {
      const vDateStr = v.visitDate
        ? new Date(v.visitDate).toISOString().split('T')[0]
        : (v.createdAt ? new Date(v.createdAt).toISOString().split('T')[0] : '');
      const vDateLocal = v.createdAt ? new Date(v.createdAt).toLocaleDateString('en-CA') : '';
      return vDateStr === a.date || vDateLocal === a.date;
    });

    const completedVisitWithDoctor = pt?.visits?.find((v: any) =>
      v.status === 'COMPLETED' && (v.doctorId || v.consultation?.doctorId || v.queueEntry?.assignedDoctorId)
    );

    const activeVisit = linkedVisit || sameDateVisit || null;

    const resolvedDoctorId =
      a.providerId ||
      activeVisit?.doctorId ||
      activeVisit?.consultation?.doctorId ||
      activeVisit?.queueEntry?.assignedDoctorId ||
      null;

    const doc = resolvedDoctorId ? staffMap.get(resolvedDoctorId) : null;
    const dateStr = (a.date || '').split('T')[0].split(' ')[0];
    if (a.status === 'Cancelled' || linkedVisit?.status === 'CANCELLED') {
      continue;
    }

    const isVisitCompleted =
      activeVisit?.status === 'COMPLETED' ||
      a.status === 'Completed';
    const computedStatus = isVisitCompleted
      ? 'Completed'
      : (dateStr ? 'Scheduled' : 'Planned');

    let doctorName = doc?.name;
    if (!doctorName && resolvedDoctorId) {
      const matched = staffList.find(s => s.id === resolvedDoctorId || s.name === resolvedDoctorId);
      if (matched) doctorName = matched.name;
    }
    if (!doctorName) {
      if (isVisitCompleted) {
        const defaultDoc = staffList.find(s => ['Head Doctor', 'Duty Doctor'].includes(s.role));
        doctorName = defaultDoc?.name || 'Dr N MOHAMED RAFI B D S';
      } else {
        doctorName = 'Unassigned Doctor';
      }
    }

    // Only self-heal appointment.providerId for completed/active linked visits, never overwrite unassigned Scheduled appointments
    const healDoctorId = resolvedDoctorId || (isVisitCompleted ? staffList.find(s => ['Head Doctor', 'Duty Doctor'].includes(s.role))?.id : null);
    if (!a.providerId && healDoctorId && a.status !== 'Scheduled') {
      prisma.appointment.update({
        where: { id: a.id },
        data: { providerId: healDoctorId }
      }).catch(() => {});
    }

    unified.push({
      id: a.id,
      source: 'DIRECT_BOOKING',
      sourceLabel: 'Registration / Direct Booking',
      patientId: a.patientId,
      patientName: pt?.name || 'Unknown Patient',
      patientPhone: pt?.phone || '-',
      patient: pt || { name: 'Unknown Patient', phone: '-' },
      doctorId: resolvedDoctorId || healDoctorId,
      providerId: resolvedDoctorId || healDoctorId,
      doctorName: doctorName,
      date: dateStr,
      time: a.time || '10:00 AM',
      type: a.type || 'Consultation',
      procedureName: a.type || 'Consultation',
      procedureCategory: null,
      sittingInfo: null,
      status: computedStatus,
      notes: a.notes || '',
      photoUrl: a.photoUrl,
      createdAt: a.createdAt
    });
  }

  const toDateYMD = (val: any): string => {
    if (!val) return '';
    if (typeof val === 'string') {
      const trimmed = val.trim();
      const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
      if (match) return match[1];
    }
    const d = new Date(val);
    return isNaN(d.getTime()) ? '' : d.toISOString().split('T')[0];
  };

  const todayStr = new Date().toLocaleDateString('en-CA');

  // Map Clinical Sittings grouped by treatmentPlanItemId so each planned course shows
  // one dynamic card with the current/next sitting (e.g., Sitting 2 of 18 after Sitting 1 is completed)
  // and its nearby upcoming scheduled date.
  const sittingsByPlanItem = new Map<string, typeof sittings>();
  for (const s of sittings) {
    if (s.status === 'Cancelled' || s.visit?.status === 'CANCELLED') continue;
    const groupKey = s.treatmentPlanItemId || s.id;
    const existing = sittingsByPlanItem.get(groupKey);
    if (existing) {
      existing.push(s);
    } else {
      sittingsByPlanItem.set(groupKey, [s]);
    }
  }

  for (const groupSessions of sittingsByPlanItem.values()) {
    const valid = [...groupSessions].sort((a, b) => (a.sittingNumber || 0) - (b.sittingNumber || 0));
    if (valid.length === 0) continue;

    const first = valid[0];
    const isPlanCompleted = first.treatmentPlanItem?.status === 'Completed';
    const completedSessions = valid.filter(
      s => s.status === 'Completed' || (s.visit && s.visit.status === 'COMPLETED')
    );
    const pendingSessions = valid.filter(
      s => !(s.status === 'Completed' || (s.visit && s.visit.status === 'COMPLETED'))
    );
    const lastCompleted = completedSessions.length > 0 ? completedSessions[completedSessions.length - 1] : null;
    const lastCompletedNextDate = toDateYMD(lastCompleted?.nextSittingDate);

    let chosen = valid[0];
    let dateStr = '';
    let apptStatus: 'Completed' | 'Scheduled' | 'Planned' = 'Planned';

    if (!isPlanCompleted && pendingSessions.length > 0) {
      // Always show the first uncompleted sitting in sequential order (do not skip Sitting 1 even if its date passed)
      chosen = pendingSessions[0];
      dateStr = toDateYMD(chosen.plannedDate || chosen.nextSittingDate) || lastCompletedNextDate || '';
      apptStatus = dateStr ? 'Scheduled' : 'Planned';
    } else {
      chosen = lastCompleted || valid[valid.length - 1];
      dateStr = toDateYMD(
        chosen.actualDate ||
        chosen.plannedDate ||
        chosen.visit?.visitDate ||
        chosen.visit?.createdAt
      );
      apptStatus = 'Completed';
    }

    const pt = chosen.treatmentPlanItem?.treatmentPlan?.patient;
    const procName = chosen.treatmentPlanItem?.catalogItem?.name || 'Clinical Treatment';
    const teethTag = chosen.treatmentPlanItem?.toothNumbers ? ` (#${chosen.treatmentPlanItem.toothNumbers})` : '';

    // Resolve the exact doctor for this sitting (fallback to completed sitting or plan/visit doctor)
    const resolvedDocId =
      chosen.doctorId ||
      chosen.visit?.doctorId ||
      lastCompleted?.doctorId ||
      valid.find(v => v.doctorId)?.doctorId ||
      chosen.treatmentPlanItem?.completedVisit?.doctorId ||
      pt?.visits?.find((v: any) => v.doctorId)?.doctorId ||
      null;

    const docObj = resolvedDocId ? staffMap.get(resolvedDocId) : null;
    const doctorName = docObj?.name || chosen.doctor?.name || lastCompleted?.doctor?.name || (resolvedDocId ? 'Assigned Doctor' : 'Unassigned Doctor');

    // Consultation sittings do not record an appointment time slot - set empty to avoid random/synthetic times
    const timeStr = '';

    const maxSittingNum = valid.reduce((max, item) => Math.max(max, item.sittingNumber || 1), 1);
    const totalSittings = Math.max(chosen.treatmentPlanItem?.totalSittings || 1, maxSittingNum, valid.length);
    const rawStage = (chosen.stage || '').trim();
    const isRedundantStage =
      !rawStage ||
      rawStage.toLowerCase() === `sitting ${chosen.sittingNumber}` ||
      rawStage.toLowerCase() === 'primary session';
    const sittingLabel = `Sitting ${chosen.sittingNumber} of ${totalSittings}${!isRedundantStage ? ` • ${rawStage}` : ''}`;

    unified.push({
      id: chosen.id,
      source: 'CLINICAL_SITTING',
      sourceLabel: 'Consultation Sitting',
      patientId: chosen.treatmentPlanItem?.treatmentPlan?.patientId || '',
      patientName: pt?.name || 'Unknown Patient',
      patientPhone: pt?.phone || '-',
      patient: pt || { name: 'Unknown Patient', phone: '-' },
      doctorId: resolvedDocId || null,
      providerId: resolvedDocId || null,
      doctorName: doctorName,
      date: dateStr,
      time: timeStr,
      type: procName,
      procedureName: `${procName}${teethTag}`,
      procedureCategory: chosen.treatmentPlanItem?.catalogItem?.category || null,
      sittingInfo: sittingLabel,
      sittingNumber: chosen.sittingNumber,
      totalSittings,
      status: apptStatus,
      notes: chosen.clinicalNotes || chosen.workPerformed || chosen.followUpInstructions || '',
      photoUrl: null,
      createdAt: chosen.createdAt
    });
  }

  // Apply filters
  let filtered = unified;

  // Source filter ('all' | 'direct' | 'sitting')
  if (source && source !== 'all') {
    if (source === 'direct' || source === 'DIRECT_BOOKING') {
      filtered = filtered.filter(u => u.source === 'DIRECT_BOOKING');
    } else if (source === 'sitting' || source === 'CLINICAL_SITTING') {
      filtered = filtered.filter(u => u.source === 'CLINICAL_SITTING');
    }
  }

  // Category filter (optional, e.g., when clicking a procedure chip inside a specific specialty card)
  const categoryFilter = String(query.category || '').trim().toLowerCase();
  if (categoryFilter && categoryFilter !== 'all') {
    filtered = filtered.filter(u => (u.procedureCategory || '').toLowerCase() === categoryFilter);
  }

  // Procedure filter (exact match on base procedure name without tooth tags)
  if (procedure && procedure !== 'all-procedures' && procedure !== 'all') {
    filtered = filtered.filter(u => {
      const cleanProc = (u.procedureName || '').replace(/\s*\(#.*?\)\s*$/, '').trim().toLowerCase();
      const typeLower = (u.type || '').trim().toLowerCase();
      return cleanProc === procedure || typeLower === procedure;
    });
  }

  // Status filter
  if (status && status !== 'all-status') {
    filtered = filtered.filter(u => u.status.toLowerCase() === status.toLowerCase());
  }

  // Doctor filter
  if (doctor && doctor !== 'all-doctors' && doctor !== 'all') {
    const docQuery = doctor.toLowerCase().trim();
    filtered = filtered.filter(u =>
      u.doctorId === doctor ||
      u.providerId === doctor ||
      (u.doctorId && staffMap.get(u.doctorId)?.id === doctor) ||
      (u.doctorName && (
        u.doctorName === doctor ||
        u.doctorName.toLowerCase() === docQuery ||
        u.doctorName.toLowerCase().includes(docQuery) ||
        docQuery.includes(u.doctorName.toLowerCase())
      ))
    );
  }

  // Date filter
  if (date === 'custom' || startDate || endDate) {
    if (startDate && endDate) {
      filtered = filtered.filter(u => Boolean(u.date) && u.date >= startDate && u.date <= endDate);
    } else if (startDate) {
      filtered = filtered.filter(u => Boolean(u.date) && u.date >= startDate);
    } else if (endDate) {
      filtered = filtered.filter(u => Boolean(u.date) && u.date <= endDate);
    }
  } else if (date && date !== 'all-dates') {
    const today = new Date();
    const formatStr = (d: Date) => d.toLocaleDateString('en-CA');
    const todayStr = formatStr(today);

    if (date === 'today') {
      filtered = filtered.filter(u => Boolean(u.date) && u.date === todayStr);
    } else if (date === 'tomorrow') {
      const tomorrow = new Date(today);
      tomorrow.setDate(tomorrow.getDate() + 1);
      const tomorrowStr = formatStr(tomorrow);
      filtered = filtered.filter(u => Boolean(u.date) && u.date === tomorrowStr);
    } else if (date === 'next-7-days') {
      const nextWeek = new Date(today);
      nextWeek.setDate(nextWeek.getDate() + 7);
      const nextWeekStr = formatStr(nextWeek);
      filtered = filtered.filter(u => Boolean(u.date) && u.date >= todayStr && u.date <= nextWeekStr);
    } else {
      filtered = filtered.filter(u => Boolean(u.date) && u.date === date);
    }
  }

  // Search filter
  if (search) {
    filtered = filtered.filter(u =>
      u.patientName.toLowerCase().includes(search) ||
      u.patientPhone.toLowerCase().includes(search) ||
      u.procedureName.toLowerCase().includes(search) ||
      u.doctorName.toLowerCase().includes(search) ||
      (u.sittingInfo && u.sittingInfo.toLowerCase().includes(search)) ||
      u.notes.toLowerCase().includes(search) ||
      u.patientId.toLowerCase().includes(search)
    );
  }

  // Prioritize nearby upcoming appointments first (Today & future ascending),
  // then overdue uncompleted scheduled, then Planned (Date not fixed), then Completed (newest first).
  const getSortBucket = (item: UnifiedAppointmentItem): number => {
    if (item.status === 'Completed') return 3;
    if (item.date && item.date >= todayStr) return 0;
    if (item.date && item.date < todayStr) return 1;
    return 2;
  };

  filtered.sort((a, b) => {
    const ba = getSortBucket(a);
    const bb = getSortBucket(b);
    if (ba !== bb) return ba - bb;

    if (ba === 0) {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      if (a.time !== b.time) return a.time.localeCompare(b.time);
      return (a.sittingNumber || 0) - (b.sittingNumber || 0);
    }
    if (ba === 1 || ba === 3) {
      if (a.date !== b.date) return (b.date || '').localeCompare(a.date || '');
      return (a.sittingNumber || 0) - (b.sittingNumber || 0);
    }
    const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    if (ta !== tb) return tb - ta;
    return (a.sittingNumber || 0) - (b.sittingNumber || 0);
  });

  return filtered;
}

export interface AppointmentCategoryProcedureCount {
  name: string;
  count: number;
}

export interface AppointmentCategorySummary {
  category: 'Endodontics' | 'Orthodontics' | 'Surgery' | 'Prosthodontics';
  total: number;
  procedures: AppointmentCategoryProcedureCount[];
}

const DASHBOARD_CARD_CATEGORIES = [
  'Endodontics',
  'Orthodontics',
  'Surgery',
  'Prosthodontics'
] as const;

type DashboardCardCategory = typeof DASHBOARD_CARD_CATEGORIES[number];

function resolveDirectBookingCategory(procText: string): DashboardCardCategory | null {
  const t = procText.toLowerCase();
  if (/\b(re\s*-?\s*rct|rct|root\s*canal|apicoectomy|post\s*&?\s*core|permanent\s*filling|endo)\b/.test(t)) {
    return 'Endodontics';
  }
  if (/\b(ortho|orthodontic|orthodontics|invisalign|braces|aligner)\b/.test(t) || /(fixed|removable)\s+appliance/.test(t)) {
    return 'Orthodontics';
  }
  if (/\b(implant|impaction|frenectomy|ankyloglossia|fixation|splinting|soft\s*tissue\s*removal|surgery)\b/.test(t)) {
    return 'Surgery';
  }
  if (/\b(complete\s*denture|fixed\s*partial\s*denture|removable\s*partial\s*denture|denture|prostho)\b/.test(t)) {
    return 'Prosthodontics';
  }
  return null;
}

async function buildAppointmentCategorySummary(records: UnifiedAppointmentItem[]): Promise<AppointmentCategorySummary[]> {
  const catalogItems = await prisma.treatmentCatalog.findMany({
    where: {
      category: { in: [...DASHBOARD_CARD_CATEGORIES] },
      isActive: true
    },
    select: { category: true, name: true },
    orderBy: { name: 'asc' }
  });

  const summaryMap = new Map<
    DashboardCardCategory,
    { patientIds: Set<string>; procPatientMap: Map<string, Set<string>> }
  >();
  for (const cat of DASHBOARD_CARD_CATEGORIES) {
    summaryMap.set(cat, { patientIds: new Set<string>(), procPatientMap: new Map<string, Set<string>>() });
  }

  for (const item of catalogItems) {
    const bucket = summaryMap.get(item.category as DashboardCardCategory);
    if (bucket && !bucket.procPatientMap.has(item.name)) {
      bucket.procPatientMap.set(item.name, new Set<string>());
    }
  }

  for (const rec of records) {
    const cleanProc = (rec.procedureName || rec.type || '').replace(/\s*\(#.*?\)\s*$/, '').trim();
    if (!cleanProc) continue;

    let matchedCat: DashboardCardCategory | null = null;
    if (rec.procedureCategory && (DASHBOARD_CARD_CATEGORIES as readonly string[]).includes(rec.procedureCategory)) {
      matchedCat = rec.procedureCategory as DashboardCardCategory;
    } else {
      matchedCat = resolveDirectBookingCategory(`${cleanProc} ${rec.type || ''}`);
    }

    if (!matchedCat) continue;
    const bucket = summaryMap.get(matchedCat)!;

    // Strictly match procedures defined in the Treatment Catalog (never invent ad-hoc chips like "Ortho Review")
    const targetKey = Array.from(bucket.procPatientMap.keys()).find(
      k => k.toLowerCase() === cleanProc.toLowerCase()
    );
    if (!targetKey) continue;

    const patientKey = rec.patientId || `${rec.patientName}-${rec.patientPhone}` || rec.id;
    bucket.patientIds.add(patientKey);
    bucket.procPatientMap.get(targetKey)!.add(patientKey);
  }

  return DASHBOARD_CARD_CATEGORIES.map((category) => {
    const bucket = summaryMap.get(category)!;
    const procedures = Array.from(bucket.procPatientMap.entries())
      .map(([name, patientSet]) => ({ name, count: patientSet.size }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return {
      category,
      total: bucket.patientIds.size,
      procedures
    };
  });
}

export const getAppointments = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const isAll = req.query.all === 'true' || req.query.limit === 'all' || (!req.query.page && !req.query.limit);
    const page = isAll ? 1 : (parseInt(req.query.page as string) || 1);
    const limit = isAll ? undefined : (parseInt(req.query.limit as string) || 10);
    const skip = isAll ? undefined : (page - 1) * (limit as number);

    const query: any = { ...req.query };
    // For Duty Doctor, if no doctor filter was explicitly requested, default to their own doctor profile
    if ((req.user as any)?.role === 'Duty Doctor' && !query.doctor) {
      query.doctor = (req.user as any).staffId || (req.user as any).username;
    }

    const rawCategory = String(query.category || '').trim().toLowerCase();
    const rawProcedure = String(query.procedure || '').trim().toLowerCase();
    const baseRecords = await buildUnifiedAppointments({ ...query, category: 'all', procedure: 'all-procedures' });
    const allRecords = baseRecords.filter(u => {
      if (rawCategory && rawCategory !== 'all') {
        const cleanProc = (u.procedureName || u.type || '').replace(/\s*\(#.*?\)\s*$/, '').trim();
        const effectiveCat = (
          u.procedureCategory ||
          resolveDirectBookingCategory(`${cleanProc} ${u.type || ''}`) ||
          ''
        ).toLowerCase();
        if (effectiveCat !== rawCategory) return false;
      }
      if (rawProcedure && rawProcedure !== 'all-procedures' && rawProcedure !== 'all') {
        const cleanProc = (u.procedureName || '').replace(/\s*\(#.*?\)\s*$/, '').trim().toLowerCase();
        const typeLower = (u.type || '').trim().toLowerCase();
        if (cleanProc !== rawProcedure && typeLower !== rawProcedure) return false;
      }
      return true;
    });

    const categorySummary = await buildAppointmentCategorySummary(baseRecords);
    const totalRecords = allRecords.length;

    const paginated = skip !== undefined && limit !== undefined
      ? allRecords.slice(skip, skip + limit)
      : allRecords;

    return res.json({
      data: paginated,
      categorySummary,
      meta: {
        currentPage: page,
        pageSize: limit ?? totalRecords,
        totalRecords,
        totalPages: limit ? Math.ceil(totalRecords / limit) : 1
      }
    });
  } catch (error) {
    next(error);
  }
};

function classifyOrthoOrRctAlert(item: UnifiedAppointmentItem): 'ORTHO' | 'RCT' | null {
  const procOrType = `${item.procedureName || ''} ${item.type || ''}`;
  const fullText = `${procOrType} ${item.notes || ''}`;

  if (/\b(re\s*-?\s*rct|rct|root\s*canal)\b/i.test(fullText)) {
    return 'RCT';
  }
  if (
    item.procedureCategory === 'Orthodontics' ||
    /\b(ortho|orthodontic|orthodontics|invisalign|braces|aligner)\b/i.test(fullText) ||
    /(fixed|removable)\s+appliance/i.test(fullText)
  ) {
    return 'ORTHO';
  }
  return null;
}

export const getTodaySpecialtyAppointmentAlerts = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const windowDaysRaw = parseInt(String(req.query.days ?? '7'), 10);
    const windowDays = !isNaN(windowDaysRaw) && windowDaysRaw >= 0 && windowDaysRaw <= 30 ? windowDaysRaw : 7;

    const today = new Date();
    const todayStr = today.toLocaleDateString('en-CA');
    const endDate = new Date(today);
    endDate.setDate(endDate.getDate() + windowDays);
    const endDateStr = endDate.toLocaleDateString('en-CA');

    const query: any = {
      startDate: todayStr,
      endDate: endDateStr,
    };
    if ((req.user as any)?.role === 'Duty Doctor') {
      query.doctor = (req.user as any).staffId || (req.user as any).username;
    }

    const upcomingRecords = await buildUnifiedAppointments(query);
    const todayMs = new Date(`${todayStr}T00:00:00.000Z`).getTime();

    const alerts = upcomingRecords
      .filter(item => !['Completed', 'Cancelled'].includes(item.status))
      .map(item => {
        const specialtyType = classifyOrthoOrRctAlert(item);
        if (!specialtyType) return null;
        const itemMs = item.date ? new Date(`${item.date}T00:00:00.000Z`).getTime() : todayMs;
        const daysAhead = Math.max(0, Math.round((itemMs - todayMs) / 86400000));
        return { ...item, specialtyType, daysAhead };
      })
      .filter(Boolean);

    return res.json({
      date: todayStr,
      endDate: endDateStr,
      windowDays,
      count: alerts.length,
      data: alerts
    });
  } catch (error) {
    next(error);
  }
};

export const getAppointmentById = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const appointment = await prisma.appointment.findUnique({
      where: { id }
    });
    if (!appointment) {
      return res.status(404).json({ error: 'Appointment not found' });
    }
    return res.json(appointment);
  } catch (error) {
    next(error);
  }
};

export const createAppointment = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = req.body;
    
    // Validate Patient exists
    const patient = await prisma.patient.findUnique({ where: { id: data.patientId } });
    if (!patient) {
      return res.status(400).json({ error: 'Invalid patient ID: Patient does not exist' });
    }

    // Validate Provider exists
    if (data.providerId) {
      const provider = await prisma.staff.findUnique({ where: { id: data.providerId } });
      if (!provider || !provider.role.includes('Doctor')) {
        return res.status(400).json({ error: 'Provider must be a Doctor' });
      }
    }

    let photoUrl = data.photoUrl || null;
    if (photoUrl && photoUrl.startsWith('data:')) {
      const { saveImageToDisk } = await import('../services/fileStorageService');
      const saved = await saveImageToDisk(photoUrl, 'patient-photos', data.patientId || 'appointment', 'appt_attachment');
      photoUrl = saved.urlPath;
    }

    const appointment = await prisma.appointment.create({
      data: {
        patientId: data.patientId,
        providerId: data.providerId,
        date: data.date,
        time: data.time,
        type: data.type,
        status: data.status || 'Scheduled',
        notes: data.notes,
        photoUrl
      }
    });

    // Asynchronously queue appointment confirmation notification
    const { NotificationService } = await import('../services/communication/NotificationService');
    NotificationService.requestNotification({
      type: 'APPOINTMENT_CONFIRMATION',
      patientId: patient.id,
      entityType: 'APPOINTMENT',
      entityId: appointment.id,
      recipientPhone: patient.phone || undefined,
      recipientEmail: patient.email || undefined,
      recipientName: patient.name,
      variables: {
        date: appointment.date,
        time: appointment.time,
        type: appointment.type,
      },
    }).catch((err) => console.error('[Notification] Failed to queue appointment confirmation:', err.message));

    return res.status(201).json(appointment);
  } catch (error) {
    next(error);
  }
};

export const updateAppointment = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const data = req.body;
    
    const existing = await prisma.appointment.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ error: 'Appointment not found' });
    }

    // Creating an appointment does NOT create a visit automatically.
    // The instructions say "Do not prematurely implement Visit/Queue creation".

    const appointment = await prisma.appointment.update({
      where: { id },
      data
    });
    return res.json(appointment);
  } catch (error) {
    next(error);
  }
};

export const exportAppointments = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const format = ((req.query.format as string) || 'csv').toLowerCase();
    const query: any = { ...req.query };
    if ((req.user as any)?.role === 'Duty Doctor' && !query.doctor) {
      query.doctor = (req.user as any).staffId || (req.user as any).username;
    }
    const appointments = await buildUnifiedAppointments(query);

    const flatData = appointments.map(a => ({
      source: a.sourceLabel,
      patientName: a.patientName,
      patientPhone: a.patientPhone,
      doctorName: a.doctorName,
      date: a.date ? formatDateDMY(a.date) : 'Date not fixed',
      time: a.time || '-',
      procedure: a.procedureName,
      sittingInfo: a.sittingInfo || '-',
      status: a.status,
      notes: a.notes || '-'
    }));

    const columns: ExportColumn[] = [
      { key: 'source', label: 'Source Type' },
      { key: 'patientName', label: 'Patient Name' },
      { key: 'patientPhone', label: 'Phone' },
      { key: 'doctorName', label: 'Doctor' },
      { key: 'date', label: 'Date' },
      { key: 'time', label: 'Time' },
      { key: 'procedure', label: 'Procedure' },
      { key: 'sittingInfo', label: 'Sitting Details' },
      { key: 'status', label: 'Status' }
    ];

    if (format === 'csv') {
      const csv = generateCSV(columns, flatData);
      res.header('Content-Type', 'text/csv');
      res.attachment('appointments_export.csv');
      return res.send(csv);
    } else if (format === 'xlsx') {
      const xlsx = await generateXLSX(columns, flatData, 'Appointments');
      res.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.attachment('appointments_export.xlsx');
      return res.send(xlsx);
    } else if (format === 'pdf') {
      const pdf = await generatePDF(columns, flatData, 'Appointments & Sittings Schedule', `Total Appointments: ${flatData.length}`);
      res.header('Content-Type', 'application/pdf');
      res.attachment('appointments_export.pdf');
      return res.send(pdf);
    } else {
      return res.status(400).json({ error: 'Invalid export format' });
    }
  } catch (error) {
    next(error);
  }
};
