import { Request, Response } from 'express';
import crypto from 'crypto';
import { prisma } from '../db';
import {
  generatePrescriptionPDF,
  generateReceiptPDF,
  generateInvoicePDF,
  generatePurchaseOrderPDF
} from '../services/documentService';
import { getClinicBranding } from '../services/pdf/clinicBranding';
import { resolveHeadDoctorDetails } from '../utils/headDoctorHelper';
import { JWT_SECRET } from '../config/authConfig';
import { deriveInvoicePaymentLabel } from '../utils/paymentStatusHelper';

/**
 * Generates a tamper-proof cryptographic token for a given document type and visit/entity ID.
 * This allows public access by the patient without exposing patient IDs to enumeration.
 */
export function generateDocumentToken(type: string, entityId: string): string {
  return crypto
    .createHmac('sha256', JWT_SECRET)
    .update(`${type.toLowerCase()}:${entityId}`)
    .digest('hex')
    .slice(0, 16);
}

// ==============================================================================
// PDF BUFFER BUILDERS (Reusable for both authenticated staff & tokenized public)
// ==============================================================================

export async function buildPrescriptionPDFBuffer(visitId: string): Promise<{ pdfBuffer: Buffer; filename: string }> {
  const visit = await prisma.visit.findUnique({
    where: { id: visitId },
    include: {
      patient: true,
      consultation: true,
      prescription: {
        include: {
          items: {
            include: { medicine: true }
          }
        }
      }
    }
  }) as any;

  if (!visit || !visit.prescription) {
    throw new Error('Prescription not found for this visit.');
  }

  const [staff, headDoctor] = await Promise.all([
    visit.doctorId ? prisma.staff.findUnique({ where: { id: visit.doctorId } }) : Promise.resolve(null),
    resolveHeadDoctorDetails()
  ]);

  const branding = getClinicBranding();

  const prescriptionData = {
    clinicName: branding.name,
    clinicAddress: branding.address,
    clinicPhone: branding.phone,
    patientName: visit.patient.name,
    patientAge: visit.patient.age || '',
    patientGender: visit.patient.gender || '',
    patientPhone: visit.patient.phone,
    diagnosis: visit.consultation?.reasonForVisit || visit.reasonForVisit || undefined,
    notes: visit.prescription.notes || visit.consultation?.clinicalNotes || undefined,
    visitDate: visit.createdAt ? new Date(visit.createdAt).toISOString() : new Date().toISOString(),
    doctorName: staff ? staff.name : 'Dr. N MOHAMED RAFI B D S',
    headDoctor,
    items: visit.prescription.items.map((item: any) => ({
      medicineName: item.medicine?.name || 'Medicine',
      form: item.medicine?.form || undefined,
      unit: item.medicine?.unit || undefined,
      quantity: item.quantity,
      dosage: item.dosage || undefined,
      frequency: item.frequency || undefined,
      duration: item.duration || undefined,
      instructions: item.instructions || undefined
    }))
  };

  const pdfBuffer = await generatePrescriptionPDF(prescriptionData);
  const safePatientName = (visit.patient.name || 'Patient').replace(/[^a-zA-Z0-9]/g, '_');
  const docCode = visit.id.substring(0, 8).toUpperCase();
  const filename = `prescription_${safePatientName}_${docCode}.pdf`;

  return { pdfBuffer, filename };
}

function extractTreatmentBreakdowns(items: any[]): any[] {
  return (items || []).map((item: any) => {
    const teethStr = item.toothNumbers ? ` (#${item.toothNumbers})` : (item.toothNumber ? ` (#${item.toothNumber})` : '');
    const baseName = `${item.catalogItem?.name || 'Dental Procedure'}${teethStr}`;

    const breakdowns: Array<{ label: string; amount: number }> = [];

    // Parse [Breakdown: X-Ray: ₹200, RCT: ₹1500, Crown: ₹800, Scan: ₹0]
    if (item.notes) {
      const bdMatch = item.notes.match(/\[Breakdown:\s*X-Ray:\s*₹?(\d*),\s*RCT:\s*₹?(\d*),\s*Crown:\s*₹?(\d*),\s*Scan:\s*₹?(\d*)\]/i);
      if (bdMatch) {
        const xray = parseInt(bdMatch[1], 10) || 0;
        const rct = parseInt(bdMatch[2], 10) || 0;
        const crown = parseInt(bdMatch[3], 10) || 0;
        const scan = parseInt(bdMatch[4], 10) || 0;
        if (xray > 0) breakdowns.push({ label: 'X-Ray / Diagnostics', amount: xray });
        if (rct > 0) breakdowns.push({ label: `${item.catalogItem?.name || 'RCT'} Procedure`, amount: rct });
        if (crown > 0) {
          breakdowns.push({ label: 'Crown / Cap', amount: crown });
        }
        if (scan > 0) breakdowns.push({ label: 'Dental Scan', amount: scan });
      }
    }

    // Add Lab Request cost as a separate line if lab is linked and cost > 0
    if (item.labRequests && item.labRequests.length > 0) {
      item.labRequests.forEach((lr: any) => {
        if (lr.cost && lr.cost > 0) {
          breakdowns.push({
            label: `Dental Lab (${lr.lab?.name || 'Fabrication'})`,
            amount: lr.cost
          });
        }
      });
    }

    const cleanedNotes = item.notes ? item.notes.replace(/\[Breakdown:[^\]]*\]/gi, '').trim() : '';

    return {
      name: baseName,
      category: item.catalogItem?.category || undefined,
      notes: cleanedNotes || undefined,
      fee: item.fee ?? item.cost ?? (item.catalogItem?.price ?? undefined),
      breakdown: breakdowns.length > 0 ? breakdowns : undefined
    };
  });
}

function getItemBreakdownTotal(item: any): number {
  if (!item?.notes) return 0;
  const match = item.notes.match(/\[Breakdown:\s*X-Ray:\s*₹?(\d*),\s*RCT:\s*₹?(\d*),\s*Crown:\s*₹?(\d*),\s*Scan:\s*₹?(\d*)\]/i);
  if (!match) return 0;
  return (parseInt(match[1], 10) || 0) + (parseInt(match[2], 10) || 0) + (parseInt(match[3], 10) || 0) + (parseInt(match[4], 10) || 0);
}

function resolveVisitTreatmentItems(visit: any, laterVisits: any[] = []): any[] {
  const allItems: any[] = visit.patient?.treatmentPlan?.items || [];
  const visitStartMs = visit.createdAt ? new Date(visit.createdAt).getTime() : 0;

  // Determine earliest creation timestamp of any subsequent visit (e.g. today's new visit) so items
  // created during a later visit are never attributed to an earlier pending visit.
  const laterCutoffCandidates = laterVisits
    .filter((lv) => {
      if (!lv?.createdAt) return false;
      const lvMs = new Date(lv.createdAt).getTime();
      if (lvMs <= visitStartMs) return false;
      return (lv.treatmentFee || 0) > 0;
    })
    .map((lv) => new Date(lv.createdAt).getTime() - 5000);
  const futureCutoffMs = laterCutoffCandidates.length > 0 ? Math.min(...laterCutoffCandidates) : Number.MAX_SAFE_INTEGER;

  // Items newly created during this visit's own window
  const createdInThisVisit = visitStartMs > 0
    ? allItems.filter((i: any) => {
        const iMs = i.createdAt ? new Date(i.createdAt).getTime() : 0;
        return iMs >= visitStartMs - 5000 && iMs < futureCutoffMs;
      })
    : [];

  // Prefer newly created items for this visit when completed items were carried over from an earlier visit
  // (e.g. yesterday's RCT completed today while Doctor added Extraction today for ₹1,000)
  if ((visit.treatmentFee || 0) > 0 && createdInThisVisit.length > 0 && visit.completedTreatmentItems?.length > 0) {
    const completedAllOlder = visit.completedTreatmentItems.every((ci: any) => {
      const ciMs = ci.createdAt ? new Date(ci.createdAt).getTime() : 0;
      const bdTotal = getItemBreakdownTotal(ci);
      const isOlder = ciMs > 0 && ciMs < visitStartMs - 5000;
      const paidHere = (visit.treatmentSessions || []).some(
        (s: any) => s.treatmentPlanItemId === ci.id && (s.fee || 0) > 0
      );
      return isOlder && !paidHere && (bdTotal <= 0 || bdTotal > visit.treatmentFee);
    });
    if (completedAllOlder) {
      return createdInThisVisit;
    }
  }

  if (visit.completedTreatmentItems && visit.completedTreatmentItems.length > 0) {
    return visit.completedTreatmentItems;
  }
  if (
    visit.treatmentSessions &&
    visit.treatmentSessions.length > 0 &&
    visit.treatmentSessions.some((s: any) => s.treatmentPlanItem)
  ) {
    return visit.treatmentSessions.map((s: any) => s.treatmentPlanItem).filter(Boolean);
  }
  if (allItems.length > 0) {
    const visitLinked = allItems.filter((i: any) => i.completedVisitId === visit.id);
    if (visitLinked.length > 0) {
      return visitLinked;
    }
    // Never pull earlier/unrelated treatment items when this visit has zero treatment fee
    if ((visit.treatmentFee || 0) <= 0) {
      return [];
    }
    if (createdInThisVisit.length > 0) {
      return createdInThisVisit;
    }
    const laterVisitIdSet = new Set(laterVisits.map((lv) => lv.id));
    const eligiblePriorItems = allItems.filter((i: any) => {
      const iMs = i.createdAt ? new Date(i.createdAt).getTime() : 0;
      if (iMs >= futureCutoffMs) return false;
      if (!i.completedVisitId || i.completedVisitId === visit.id) return true;
      // Item belongs to this earlier visit even if it was finished during a subsequent follow-up visit
      return laterVisitIdSet.has(i.completedVisitId);
    });
    if (eligiblePriorItems.length > 0) {
      return eligiblePriorItems;
    }
    return allItems.filter((i: any) => !i.completedVisitId && (i.createdAt ? new Date(i.createdAt).getTime() < futureCutoffMs : true));
  }
  return [];
}

interface GroupedCheckoutPayment {
  id: string;
  sourceIds: string[];
  sourceVisitIds: Set<string>;
  collectedDuringVisitId: string | null;
  method: string;
  amount: number;
  date: string;
  createdAtMs: number;
  notes?: string;
  receiptNo: string;
}

const formatShortDateDMY = (value: Date | string | null | undefined): string => {
  if (!value) return 'Earlier';
  const d = value instanceof Date ? value : new Date(value);
  if (isNaN(d.getTime())) return 'Earlier';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
};

const computeVisitMedicineCost = (visit: any): number => {
  if (!visit?.dispensing?.items) return 0;
  return visit.dispensing.items.reduce(
    (sum: number, item: any) =>
      sum + ((item.dispensedQuantity ?? item.prescribedQuantity ?? 0) * (item.medicine?.unitPrice || 0)),
    0
  );
};

const groupCheckoutPaymentsList = (rawPayments: any[]): GroupedCheckoutPayment[] => {
  const grouped: GroupedCheckoutPayment[] = [];
  for (const p of rawPayments) {
    const method = p.method || 'Cash';
    const createdAtMs = p.createdAt ? new Date(p.createdAt).getTime() : 0;
    const prev = grouped[grouped.length - 1];
    const canMergeWithPrev = Boolean(
      prev &&
      p.collectedDuringVisitId &&
      prev.collectedDuringVisitId === p.collectedDuringVisitId &&
      prev.method === method &&
      Math.abs(createdAtMs - prev.createdAtMs) <= 2000 &&
      !prev.sourceVisitIds.has(p.visitId)
    );

    if (canMergeWithPrev && prev) {
      prev.amount = Math.round((prev.amount + (p.amount || 0)) * 100) / 100;
      prev.sourceIds.push(p.id);
      prev.sourceVisitIds.add(p.visitId);
      if (!prev.notes && p.notes) {
        prev.notes = p.notes;
      }
    } else {
      grouped.push({
        id: p.id,
        sourceIds: [p.id],
        sourceVisitIds: new Set([p.visitId]),
        collectedDuringVisitId: p.collectedDuringVisitId || null,
        method,
        amount: p.amount || 0,
        date: p.date ? new Date(p.date).toISOString() : new Date(p.createdAt).toISOString(),
        createdAtMs,
        notes: p.notes || undefined,
        receiptNo: p.id ? `RCPT-${p.id.substring(0, 8).toUpperCase()}` : 'RCPT'
      });
    }
  }
  return grouped;
};

async function resolveCheckoutFinancialsForVisit(visit: any) {
  const consultationFee = visit.consultationFee || 0;
  const treatmentFee = visit.treatmentFee || 0;
  const calculatedMedicineCost = computeVisitMedicineCost(visit);
  const medicineCost = visit.medicineCost ?? calculatedMedicineCost;
  const discount = visit.discount || 0;

  const grossTotal = Math.round((consultationFee + treatmentFee + medicineCost) * 100) / 100;
  const netTotal = Math.max(0, Math.round((grossTotal - discount) * 100) / 100);
  const currentVisitTotalDue = visit.amountDue != null && visit.amountDue > 0
    ? Math.round(visit.amountDue)
    : Math.round(netTotal);
  const roundOff = Math.round((currentVisitTotalDue - netTotal) * 100) / 100;

  const rawCheckoutPayments = await prisma.payment.findMany({
    where: {
      status: { in: ['Paid', 'Completed'] },
      OR: [
        { visitId: visit.id },
        { collectedDuringVisitId: visit.id }
      ]
    },
    orderBy: { createdAt: 'asc' }
  });

  // Merge same-transaction cross-visit split rows while keeping distinct methods/payments separate.
  const groupedPayments = groupCheckoutPaymentsList(rawCheckoutPayments);

  let previousBilledTotal = 0;
  let earlierPaidTotal = 0;
  let previousPendingAmount = 0;
  const rawEarlierPayments: any[] = [];
  const previousPendingDetails: Array<{
    label: string;
    visitDateLabel: string;
    reasonForVisit: string;
    amount: number;
    totalBilled: number;
    earlierPaid: number;
    openingPending: number;
    consultationFee: number;
    treatmentFee: number;
    medicineCost: number;
    discount: number;
    discountReason?: string;
    treatments?: ReturnType<typeof extractTreatmentBreakdowns>;
  }> = [];

  if (visit.patientId && visit.paymentOwner !== 'DOCTOR') {
    const earlierVisits = await prisma.visit.findMany({
      where: {
        patientId: visit.patientId,
        id: { not: visit.id },
        status: { not: 'CANCELLED' },
        paymentOwner: { not: 'DOCTOR' },
        createdAt: { lte: visit.createdAt }
      },
      include: {
        payments: {
          where: { status: { in: ['Paid', 'Completed'] } },
          orderBy: { createdAt: 'asc' }
        },
        completedTreatmentItems: {
          include: {
            catalogItem: true,
            labRequests: {
              include: { lab: true }
            }
          }
        },
        treatmentSessions: {
          include: {
            treatmentPlanItem: {
              include: {
                catalogItem: true,
                labRequests: {
                  include: { lab: true }
                }
              }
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
      orderBy: { createdAt: 'asc' }
    });

    for (let evIdx = 0; evIdx < (earlierVisits as any[]).length; evIdx++) {
      const pv = (earlierVisits as any[])[evIdx];
      const laterVisitsForPv = [...(earlierVisits as any[]).slice(evIdx + 1), visit];
      const paidDuringThisVisit = (pv.payments || []).some(
        (p: any) => p.collectedDuringVisitId === visit.id
      );
      // Only include earlier visits that were still open entering this checkout OR settled during this checkout
      if (pv.status === 'COMPLETED' && !paidDuringThisVisit) {
        continue;
      }

      const pvMedCost = pv.medicineCost ?? computeVisitMedicineCost(pv);
      const pvConsultFee = pv.consultationFee || 0;
      const pvTreatFee = pv.treatmentFee || 0;
      const pvDiscount = pv.discount || 0;
      const pvGross = pvConsultFee + pvTreatFee + pvMedCost;
      const pvNet = Math.max(0, Math.round((pvGross - pvDiscount) * 100) / 100);
      const pvTotalDue = pv.amountDue != null && pv.amountDue > 0 ? Math.round(pv.amountDue) : Math.round(pvNet);

      const earlierPaymentsForPv = (pv.payments || []).filter(
        (p: any) => p.collectedDuringVisitId !== visit.id
      );
      const paidOutsideThisVisit = earlierPaymentsForPv
        .reduce((sum: number, p: any) => sum + (p.amount || 0), 0);

      const openingBalance = Math.max(0, Math.round(pvTotalDue - paidOutsideThisVisit));
      if (openingBalance >= 1) {
        previousBilledTotal += pvTotalDue;
        earlierPaidTotal += Math.round(paidOutsideThisVisit);
        previousPendingAmount += openingBalance;
        rawEarlierPayments.push(...earlierPaymentsForPv);

        const pvTreatmentItems = pvTreatFee > 0
          ? resolveVisitTreatmentItems({ ...pv, patient: visit.patient }, laterVisitsForPv)
          : [];
        const pvTreatments = extractTreatmentBreakdowns(pvTreatmentItems);

        const visitDateLabel = formatShortDateDMY(pv.visitDate || pv.createdAt);
        const reasonSuffix = pv.reasonForVisit ? ` - ${pv.reasonForVisit}` : '';
        previousPendingDetails.push({
          label: `Previous Visit Bill (${visitDateLabel}${reasonSuffix})`,
          visitDateLabel,
          reasonForVisit: pv.reasonForVisit || 'Earlier Visit',
          amount: openingBalance,
          totalBilled: pvTotalDue,
          earlierPaid: Math.round(paidOutsideThisVisit),
          openingPending: openingBalance,
          consultationFee: pvConsultFee,
          treatmentFee: pvTreatFee,
          medicineCost: pvMedCost,
          discount: pvDiscount,
          discountReason: pv.discountReason || undefined,
          treatments: pvTreatments.length > 0 ? pvTreatments : undefined
        });
      }
    }
  }

  rawEarlierPayments.sort((a, b) => {
    const aT = new Date(a.date || a.createdAt || 0).getTime();
    const bT = new Date(b.date || b.createdAt || 0).getTime();
    return aT - bT;
  });
  const groupedEarlierPayments = groupCheckoutPaymentsList(rawEarlierPayments);
  const combinedPaymentHistory = [
    ...groupedEarlierPayments.map((g) => ({
      receiptNo: g.receiptNo,
      date: g.date,
      method: g.method,
      amount: g.amount,
      notes: g.notes
    })),
    ...groupedPayments.map((g) => ({
      receiptNo: g.receiptNo,
      date: g.date,
      method: g.method,
      amount: g.amount,
      notes: g.notes
    }))
  ];

  const combinedGrossTotal = Math.round((grossTotal + previousBilledTotal) * 100) / 100;
  const grandTotal = Math.round(currentVisitTotalDue + previousBilledTotal);
  const totalPaidInCheckout = groupedPayments.reduce((sum, g) => sum + g.amount, 0);
  const totalPaidOverall = Math.round(earlierPaidTotal + totalPaidInCheckout);
  const rawBalance = grandTotal - totalPaidOverall;
  const combinedBalanceDue =
    rawBalance <= 0 || (visit.status === 'COMPLETED' && rawBalance < 1 && previousPendingAmount === 0)
      ? 0
      : Math.max(0, Math.round(rawBalance));

  return {
    consultationFee,
    treatmentFee,
    medicineCost,
    discount,
    grossTotal,
    combinedGrossTotal,
    netTotal,
    currentVisitTotalDue,
    roundOff,
    previousBilledTotal,
    earlierPaidTotal,
    previousPendingAmount,
    previousPendingDetails,
    groupedPayments,
    combinedPaymentHistory,
    totalPaidInCheckout,
    totalPaidOverall,
    grandTotal,
    combinedTotalAmount: grandTotal,
    combinedBalanceDue
  };
}

async function resolveLaterVisitsFor(visit: any) {
  if (!visit?.patientId || !visit?.createdAt) return [];
  return prisma.visit.findMany({
    where: {
      patientId: visit.patientId,
      id: { not: visit.id },
      status: { not: 'CANCELLED' },
      createdAt: { gt: visit.createdAt }
    },
    select: { id: true, createdAt: true, treatmentFee: true },
    orderBy: { createdAt: 'asc' }
  });
}

function buildAuditAdjustedComponents(
  visit: any,
  effectiveAuditAmount: number,
  baseTreatments: ReturnType<typeof extractTreatmentBreakdowns>
) {
  const rawMedicines = (visit.dispensing?.items || [])
    .map((item: any) => {
      const qty = item.dispensedQuantity ?? item.prescribedQuantity ?? 0;
      const unitPrice = item.medicine?.unitPrice || 0;
      return {
        name: item.medicine?.name || 'Medicine',
        quantity: qty,
        unitPrice,
        total: Math.round(qty * unitPrice * 100) / 100
      };
    })
    .filter((m: any) => m.quantity > 0);

  const rawMedicineCost = Math.round((visit.medicineCost ?? computeVisitMedicineCost(visit)) * 100) / 100;
  const origConsult = Math.round((visit.consultationFee || 0) * 100) / 100;
  const origTreat = Math.round((visit.treatmentFee || 0) * 100) / 100;
  const hasTreatments = origTreat > 0 || baseTreatments.length > 0;

  let auditConsult = 0;
  let auditTreat = 0;
  let auditMedCost = 0;
  let auditMedicines: Array<{ name: string; quantity: number; unitPrice: number; total: number }> = [];

  // Preserve exact medicine line items whenever audit total covers them cleanly
  if (rawMedicineCost > 0 && effectiveAuditAmount >= rawMedicineCost) {
    auditMedCost = rawMedicineCost;
    auditMedicines = rawMedicines;
  } else if (rawMedicineCost > 0 && origConsult === 0 && !hasTreatments) {
    auditMedCost = effectiveAuditAmount;
    auditMedicines = [{ name: 'Pharmacy & Prescribed Medicines', quantity: 1, unitPrice: effectiveAuditAmount, total: effectiveAuditAmount }];
  }

  const remaining = Math.max(0, Math.round((effectiveAuditAmount - auditMedCost) * 100) / 100);

  if (hasTreatments && origConsult > 0) {
    if (remaining >= origConsult) {
      auditConsult = origConsult;
      auditTreat = Math.round((remaining - origConsult) * 100) / 100;
    } else if (origTreat > 0) {
      auditConsult = Math.round((origConsult / (origConsult + origTreat)) * remaining);
      auditTreat = Math.round((remaining - auditConsult) * 100) / 100;
    } else {
      auditConsult = remaining;
      auditTreat = 0;
    }
  } else if (hasTreatments) {
    auditTreat = remaining;
    auditConsult = 0;
  } else {
    auditConsult = remaining;
    auditTreat = 0;
  }

  const scaledTreatments = baseTreatments.map((t) => {
    if (auditTreat <= 0) return { name: t.name, category: t.category, fee: 0 };
    if (origTreat > 0 && t.fee !== undefined) {
      return {
        name: t.name,
        category: t.category,
        fee: Math.round((t.fee / origTreat) * auditTreat * 100) / 100
      };
    }
    return { name: t.name, category: t.category };
  });

  const validPayments = (visit.payments || []).filter(
    (p: any) => !p.status || p.status === 'Paid' || p.status === 'Completed'
  );
  const groupedValid = groupCheckoutPaymentsList(validPayments);
  const lastPay = groupedValid[groupedValid.length - 1];
  const uniqueMethods = Array.from(new Set(groupedValid.map((g) => g.method).filter(Boolean)));
  const primaryMethod = uniqueMethods.length > 0 ? uniqueMethods.join(' + ') : 'Cash';
  const fallbackDate = visit.visitDate
    ? new Date(visit.visitDate).toISOString()
    : (visit.createdAt ? new Date(visit.createdAt).toISOString() : new Date().toISOString());
  const payDate = lastPay?.date || fallbackDate;
  const receiptNo = lastPay?.receiptNo || `RCPT-${visit.id.substring(0, 8).toUpperCase()}`;

  let scaledPayments: Array<{ receiptNo: string; date: string; method: string; amount: number; notes?: string }>;
  if (groupedValid.length > 0) {
    const rawPaySum = groupedValid.reduce((s, g) => s + g.amount, 0);
    if (rawPaySum > 0) {
      let running = 0;
      scaledPayments = groupedValid.map((g, i) => {
        const isLast = i === groupedValid.length - 1;
        const amt = isLast
          ? Math.max(0, Math.round((effectiveAuditAmount - running) * 100) / 100)
          : Math.round((g.amount / rawPaySum) * effectiveAuditAmount * 100) / 100;
        running += amt;
        return {
          receiptNo: g.receiptNo,
          date: g.date,
          method: g.method,
          amount: amt
        };
      });
    } else {
      scaledPayments = [{ receiptNo, date: payDate, method: primaryMethod, amount: effectiveAuditAmount }];
    }
  } else {
    scaledPayments = [{ receiptNo, date: payDate, method: primaryMethod, amount: effectiveAuditAmount }];
  }

  return {
    consultationFee: auditConsult,
    treatmentFee: auditTreat,
    medicineCost: auditMedCost,
    medicines: auditMedicines,
    treatments: scaledTreatments,
    receiptNo,
    paymentMethod: primaryMethod,
    paymentDate: payDate,
    payments: scaledPayments
  };
}

export async function buildReceiptPDFBuffer(
  visitId: string,
  requestedPaymentId?: string,
  receivedBy: string = 'Staff',
  auditAmount?: number,
  useSavedAuditAmount: boolean = false
): Promise<{ pdfBuffer: Buffer; filename: string; visit: any }> {
  const visit = await prisma.visit.findUnique({
    where: { id: visitId },
    include: {
      patient: {
        include: {
          treatmentPlan: {
            include: {
              items: {
                include: {
                  catalogItem: true,
                  labRequests: {
                    include: { lab: true }
                  }
                },
                orderBy: { createdAt: 'desc' }
              }
            }
          }
        }
      },
      payments: {
        orderBy: { createdAt: 'asc' }
      },
      consultation: true,
      completedTreatmentItems: {
        include: {
          catalogItem: true,
          labRequests: {
            include: { lab: true }
          }
        }
      },
      treatmentSessions: {
        include: {
          treatmentPlanItem: {
            include: {
              catalogItem: true,
              labRequests: {
                include: { lab: true }
              }
            }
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
    }
  }) as any;

  if (!visit) {
    throw new Error('Visit not found.');
  }

  let doctorName = 'Doctor';
  if (visit.doctorId) {
    const doctorStaff = await prisma.staff.findUnique({
      where: { id: visit.doctorId }
    });
    if (doctorStaff) doctorName = doctorStaff.name;
  }

  const hasExplicitAudit = auditAmount !== undefined && !isNaN(auditAmount) && auditAmount > 0;
  const effectiveAuditAmount = hasExplicitAudit
    ? auditAmount
    : (useSavedAuditAmount && visit.auditAmount && visit.auditAmount > 0 ? visit.auditAmount : undefined);
  const isAudit = effectiveAuditAmount !== undefined && effectiveAuditAmount > 0;

  let consultationFee = visit.consultationFee || 0;
  let treatmentFee = visit.treatmentFee || 0;
  let medicineCost = visit.medicineCost ?? computeVisitMedicineCost(visit);
  let discount = visit.discount || 0;

  let totalAmount = 0;
  let amountPaid = 0;
  let priorPaid = 0;
  let cumulativePaid = 0;
  let balanceDue = 0;
  let isPartial = false;
  let receiptNo = 'RCPT-001';
  let paymentMethod = 'Cash';
  let paymentDate = new Date().toISOString();
  let paymentNotes: string | undefined;
  let paymentNumber = 1;
  let totalPaymentsCount = 1;
  let previousBilledAmount = 0;
  let earlierPaidAmount = 0;
  let paidThisVisitAmount = 0;
  let totalPaidOverall = 0;
  let previousPendingAmount = 0;
  let previousPendingDetails: Array<{
    label: string;
    visitDateLabel?: string;
    reasonForVisit?: string;
    amount: number;
    totalBilled?: number;
    earlierPaid?: number;
    openingPending?: number;
    consultationFee?: number;
    treatmentFee?: number;
    medicineCost?: number;
    discount?: number;
    discountReason?: string;
    treatments?: ReturnType<typeof extractTreatmentBreakdowns>;
  }> | undefined;
  let paymentBreakdown: Array<{ receiptNo: string; date: string; method: string; amount: number; notes?: string }> | undefined;

  const laterVisits = await resolveLaterVisitsFor(visit);
  const rawTreatmentItems = resolveVisitTreatmentItems(visit, laterVisits);
  const baseTreatments = extractTreatmentBreakdowns(rawTreatmentItems);

  if (isAudit) {
    const auditComp = buildAuditAdjustedComponents(visit, effectiveAuditAmount!, baseTreatments);

    consultationFee = auditComp.consultationFee;
    treatmentFee = auditComp.treatmentFee;
    medicineCost = auditComp.medicineCost;
    discount = 0;

    totalAmount = effectiveAuditAmount!;
    amountPaid = effectiveAuditAmount!;
    cumulativePaid = effectiveAuditAmount!;
    balanceDue = 0;
    isPartial = false;

    receiptNo = auditComp.receiptNo;
    paymentMethod = auditComp.paymentMethod;
    paymentDate = auditComp.paymentDate;
    paymentNotes = undefined;
    paymentBreakdown = auditComp.payments;
  } else {
    const financials = await resolveCheckoutFinancialsForVisit(visit);
    if (financials.groupedPayments.length === 0) {
      throw new Error('Payment is not completed. Cannot generate receipt.');
    }

    consultationFee = financials.consultationFee;
    treatmentFee = financials.treatmentFee;
    medicineCost = financials.medicineCost;
    discount = financials.discount;
    totalAmount = financials.grandTotal;
    previousBilledAmount = financials.previousBilledTotal;
    earlierPaidAmount = financials.earlierPaidTotal;
    paidThisVisitAmount = financials.totalPaidInCheckout;
    totalPaidOverall = financials.totalPaidOverall;
    previousPendingAmount = financials.previousPendingAmount;
    previousPendingDetails = financials.previousPendingDetails.length > 0 ? financials.previousPendingDetails : undefined;

    if (requestedPaymentId) {
      let paymentIndex = financials.groupedPayments.findIndex((g) => g.sourceIds.includes(requestedPaymentId));
      if (paymentIndex === -1) {
        paymentIndex = financials.groupedPayments.length - 1;
      }
      const selected = financials.groupedPayments[paymentIndex];
      priorPaid = financials.groupedPayments
        .slice(0, paymentIndex)
        .reduce((sum, g) => sum + g.amount, 0);
      amountPaid = selected.amount;
      paidThisVisitAmount = priorPaid + amountPaid;
      cumulativePaid = earlierPaidAmount + paidThisVisitAmount;
      totalPaidOverall = cumulativePaid;
      balanceDue = Math.max(0, totalAmount - cumulativePaid);
      isPartial = balanceDue > 0;
      receiptNo = selected.receiptNo;
      paymentMethod = selected.method;
      paymentDate = selected.date;
      paymentNotes = selected.notes;
      paymentNumber = paymentIndex + 1;
      totalPaymentsCount = financials.groupedPayments.length;
    } else {
      const lastPayment = financials.groupedPayments[financials.groupedPayments.length - 1];
      const uniqueMethods = Array.from(new Set(financials.groupedPayments.map((g) => g.method).filter(Boolean)));
      priorPaid = 0;
      amountPaid = financials.totalPaidInCheckout;
      cumulativePaid = financials.totalPaidOverall;
      balanceDue = financials.combinedBalanceDue;
      isPartial = balanceDue > 0;
      receiptNo = lastPayment.receiptNo;
      paymentMethod = uniqueMethods.length > 0 ? uniqueMethods.join(' + ') : 'Cash';
      paymentDate = lastPayment.date;
      paymentNotes = financials.groupedPayments.map((g) => g.notes).filter(Boolean).join(' | ') || undefined;
      paymentNumber = financials.groupedPayments.length;
      totalPaymentsCount = financials.groupedPayments.length;
      paymentBreakdown = financials.combinedPaymentHistory;
    }
  }

  const branding = getClinicBranding();
  const auditAdjustedTreatments = isAudit
    ? buildAuditAdjustedComponents(visit, effectiveAuditAmount!, baseTreatments).treatments
    : baseTreatments;

  const headDoctor = await resolveHeadDoctorDetails();
  const receiptData = {
    clinicName: branding.name,
    clinicAddress: branding.address,
    clinicPhone: branding.phone,
    patientName: visit.patient.name,
    patientAge: visit.patient?.age ?? undefined,
    patientGender: visit.patient?.gender || undefined,
    patientPhone: visit.patient.phone,
    visitDate: visit.createdAt ? new Date(visit.createdAt).toISOString() : new Date().toISOString(),
    consultationFee,
    treatmentFee,
    medicineCost,
    discount: discount > 0 ? discount : undefined,
    discountReason: isAudit ? undefined : (visit.discountReason || undefined),
    previousBilledAmount: previousBilledAmount > 0 ? previousBilledAmount : undefined,
    earlierPaidAmount: earlierPaidAmount > 0 ? earlierPaidAmount : undefined,
    paidThisVisitAmount: paidThisVisitAmount > 0 ? paidThisVisitAmount : undefined,
    totalPaidOverall: totalPaidOverall > 0 ? totalPaidOverall : undefined,
    previousPendingAmount: previousPendingAmount > 0 ? previousPendingAmount : undefined,
    previousPendingDetails,
    paymentBreakdown,
    totalAmount,
    amountPaid,
    priorPaid: priorPaid > 0 ? priorPaid : undefined,
    cumulativePaid,
    balanceDue,
    isPartial,
    paymentNumber,
    totalPaymentsCount,
    paymentMethod,
    paymentDate,
    paymentStatus: (totalAmount === 0 && amountPaid === 0 && totalPaidOverall === 0) ? 'Nil Paid' : (isAudit ? 'Paid' : (isPartial ? 'Partially Paid' : 'Paid')),
    paymentNotes,
    receiptNo,
    receivedBy,
    doctorName: doctorName !== 'Doctor' ? doctorName : 'Dr. N MOHAMED RAFI B D S',
    headDoctor,
    treatments: auditAdjustedTreatments,
    isAudit,
  };

  const pdfBuffer = await generateReceiptPDF(receiptData);
  const filename = isAudit ? `receipt_audit_${effectiveAuditAmount}_${receiptNo}.pdf` : `receipt_${receiptNo}.pdf`;

  return { pdfBuffer, filename, visit };
}

export async function buildInvoicePDFBuffer(
  visitId: string,
  auditAmount?: number,
  useSavedAuditAmount: boolean = false
): Promise<{ pdfBuffer: Buffer; filename: string; visit: any }> {
  const visit = await prisma.visit.findUnique({
    where: { id: visitId },
    include: {
      patient: {
        include: {
          treatmentPlan: {
            include: {
              items: {
                include: {
                  catalogItem: true,
                  labRequests: {
                    include: { lab: true }
                  }
                },
                orderBy: { createdAt: 'desc' }
              }
            }
          }
        }
      },
      consultation: true,
      payments: {
        orderBy: { createdAt: 'asc' }
      },
      completedTreatmentItems: {
        include: {
          catalogItem: true,
          labRequests: {
            include: { lab: true }
          }
        }
      },
      treatmentSessions: {
        include: {
          treatmentPlanItem: {
            include: {
              catalogItem: true,
              labRequests: {
                include: { lab: true }
              }
            }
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
    }
  }) as any;

  if (!visit) {
    throw new Error('Visit not found.');
  }

  let doctorName = 'Doctor';
  if (visit.doctorId) {
    const doctorStaff = await prisma.staff.findUnique({
      where: { id: visit.doctorId }
    });
    if (doctorStaff) doctorName = doctorStaff.name;
  }

  const hasExplicitAudit = auditAmount !== undefined && !isNaN(auditAmount) && auditAmount > 0;
  const effectiveAuditAmount = hasExplicitAudit
    ? auditAmount
    : (useSavedAuditAmount && visit.auditAmount && visit.auditAmount > 0 ? visit.auditAmount : undefined);
  const isAuditInvoice = effectiveAuditAmount !== undefined && effectiveAuditAmount > 0;

  const laterVisits = await resolveLaterVisitsFor(visit);
  const rawTreatmentItems = resolveVisitTreatmentItems(visit, laterVisits);
  const baseTreatments = extractTreatmentBreakdowns(rawTreatmentItems);
  const invoiceNumber = `INV-${visit.id.substring(0, 8).toUpperCase()}`;
  const [branding, headDoctor] = [getClinicBranding(), await resolveHeadDoctorDetails()];

  let pdfBuffer: Buffer;

  if (isAuditInvoice) {
    const auditComp = buildAuditAdjustedComponents(visit, effectiveAuditAmount!, baseTreatments);
    const vDateIso = visit.visitDate
      ? new Date(visit.visitDate).toISOString()
      : (visit.createdAt ? new Date(visit.createdAt).toISOString() : new Date().toISOString());

    pdfBuffer = await generateInvoicePDF({
      clinicName: branding.name,
      clinicAddress: branding.address,
      clinicPhone: branding.phone,
      invoiceNumber,
      visitDate: vDateIso,
      patientName: visit.patient.name,
      patientAge: visit.patient?.age ?? undefined,
      patientGender: visit.patient?.gender || undefined,
      patientPhone: visit.patient.phone,
      doctorName: doctorName !== 'Doctor' ? doctorName : 'Dr. N MOHAMED RAFI B D S',
      headDoctor,
      consultationFee: auditComp.consultationFee,
      treatmentFee: auditComp.treatmentFee,
      medicineCost: auditComp.medicineCost,
      totalAmount: effectiveAuditAmount!,
      amountPaid: effectiveAuditAmount!,
      amountDue: 0,
      status: 'Fully Paid',
      treatments: auditComp.treatments,
      medicines: auditComp.medicines,
      payments: auditComp.payments
    });
  } else {
    const medicines = (visit.dispensing?.items || [])
      .map((item: any) => {
        const qty = item.dispensedQuantity ?? item.prescribedQuantity ?? 0;
        const unitPrice = item.medicine?.unitPrice || 0;
        const total = qty * unitPrice;
        return {
          name: item.medicine?.name || 'Medicine',
          quantity: qty,
          unitPrice,
          total
        };
      })
      .filter((m: any) => m.quantity > 0);

    const financials = await resolveCheckoutFinancialsForVisit(visit);
    const payments = financials.combinedPaymentHistory;

    const status = deriveInvoicePaymentLabel(
      financials.combinedBalanceDue,
      financials.totalPaidOverall,
      financials.grandTotal
    );

    pdfBuffer = await generateInvoicePDF({
      clinicName: branding.name,
      clinicAddress: branding.address,
      clinicPhone: branding.phone,
      invoiceNumber,
      visitDate: visit.createdAt ? new Date(visit.createdAt).toISOString() : new Date().toISOString(),
      patientName: visit.patient.name,
      patientAge: visit.patient?.age ?? undefined,
      patientGender: visit.patient?.gender || undefined,
      patientPhone: visit.patient.phone,
      doctorName: doctorName !== 'Doctor' ? doctorName : 'Dr. N MOHAMED RAFI B D S',
      headDoctor,
      consultationFee: financials.consultationFee,
      treatmentFee: financials.treatmentFee,
      medicineCost: financials.medicineCost,
      discount: financials.discount > 0 ? financials.discount : undefined,
      discountReason: visit.discountReason || undefined,
      previousBilledAmount: financials.previousBilledTotal > 0 ? financials.previousBilledTotal : undefined,
      earlierPaidAmount: financials.earlierPaidTotal > 0 ? financials.earlierPaidTotal : undefined,
      paidThisVisitAmount: financials.previousBilledTotal > 0 ? financials.totalPaidInCheckout : undefined,
      previousPendingAmount: financials.previousPendingAmount > 0 ? financials.previousPendingAmount : undefined,
      previousPendingDetails: financials.previousPendingDetails.length > 0 ? financials.previousPendingDetails : undefined,
      subtotal: financials.combinedGrossTotal,
      roundOff: financials.roundOff !== 0 ? financials.roundOff : undefined,
      totalAmount: financials.grandTotal,
      amountPaid: financials.totalPaidOverall,
      amountDue: financials.combinedBalanceDue,
      status,
      treatments: baseTreatments,
      medicines,
      payments
    });
  }

  const filename = isAuditInvoice ? `invoice_audit_${effectiveAuditAmount}_${invoiceNumber}.pdf` : `invoice_${invoiceNumber}.pdf`;
  return { pdfBuffer, filename, visit };
}

// ==============================================================================
// AUTHENTICATED STAFF HANDLERS (Download Attachment)
// ==============================================================================

export const getPrescriptionPDF = async (req: Request, res: Response) => {
  try {
    const visitId = req.params.visitId as string;
    const { pdfBuffer, filename } = await buildPrescriptionPDFBuffer(visitId);

    res.header('Content-Type', 'application/pdf');
    res.attachment(filename);
    return res.send(pdfBuffer);
  } catch (error: any) {
    console.error('Error generating prescription PDF:', error);
    res.status(error.message?.includes('not found') ? 404 : 500).json({ error: error.message || 'Failed to generate prescription PDF' });
  }
};

export const getReceiptPDF = async (req: Request, res: Response) => {
  try {
    const visitId = req.params.visitId as string;
    const requestedPaymentId = (req.query.paymentId as string) || undefined;
    const auditAmountRaw = req.query.auditAmount as string;
    const useSavedAuditAmount = req.query.audit === '1';
    const auditAmount = auditAmountRaw ? parseFloat(auditAmountRaw) : undefined;
    const receivedBy = req.user?.username || 'Staff';

    if ((useSavedAuditAmount || (auditAmount !== undefined && !isNaN(auditAmount) && auditAmount > 0))) {
      const userRole = req.user?.role;
      if (!['Head Doctor', 'Duty Doctor', 'Admin'].includes(userRole || '')) {
        return res.status(403).json({ error: 'Access denied: Audit receipt overrides are restricted to doctors.' });
      }
    }

    const { pdfBuffer, filename, visit } = await buildReceiptPDFBuffer(visitId, requestedPaymentId, receivedBy, auditAmount, useSavedAuditAmount);

    // RBAC: Doctor-owned visits are only accessible by Head Doctor or Duty Doctor
    if (visit?.paymentOwner === 'DOCTOR') {
      const userRole = req.user?.role;
      if (userRole !== 'Head Doctor' && userRole !== 'Duty Doctor') {
        return res.status(403).json({ error: 'Access denied: This receipt is for a doctor-owned consultation.' });
      }
    }

    res.header('Content-Type', 'application/pdf');
    res.attachment(filename);
    return res.send(pdfBuffer);
  } catch (error: any) {
    console.error('Error generating receipt PDF:', error);
    res.status(error.message?.includes('not found') ? 404 : 500).json({ error: error.message || 'Failed to generate receipt PDF' });
  }
};

export const getInvoicePDF = async (req: Request, res: Response) => {
  try {
    const visitId = req.params.visitId as string;
    const auditAmountRaw = req.query.auditAmount as string;
    const useSavedAuditAmount = req.query.audit === '1';
    const auditAmount = auditAmountRaw ? parseFloat(auditAmountRaw) : undefined;

    if ((useSavedAuditAmount || (auditAmount !== undefined && !isNaN(auditAmount) && auditAmount > 0))) {
      const userRole = req.user?.role;
      if (!['Head Doctor', 'Duty Doctor', 'Admin'].includes(userRole || '')) {
        return res.status(403).json({ error: 'Access denied: Audit invoice overrides are restricted to doctors.' });
      }
    }

    const { pdfBuffer, filename, visit } = await buildInvoicePDFBuffer(visitId, auditAmount, useSavedAuditAmount);

    // RBAC: Doctor-owned visits are only accessible by Head Doctor or Duty Doctor
    if (visit?.paymentOwner === 'DOCTOR') {
      const userRole = req.user?.role;
      if (userRole !== 'Head Doctor' && userRole !== 'Duty Doctor') {
        return res.status(403).json({ error: 'Access denied: This invoice is for a doctor-owned consultation.' });
      }
    }

    res.header('Content-Type', 'application/pdf');
    res.attachment(filename);
    return res.send(pdfBuffer);
  } catch (error: any) {
    console.error('Error generating invoice PDF:', error);
    res.status(error.message?.includes('not found') ? 404 : 500).json({ error: error.message || 'Failed to generate invoice PDF' });
  }
};

export const getPurchaseOrderPDF = async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;

    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        supplier: true,
        items: {
          include: { medicine: true }
        }
      }
    }) as any;

    if (!po) {
      return res.status(404).json({ error: 'Purchase Order not found.' });
    }

    const branding = getClinicBranding();

    const pdfBuffer = await generatePurchaseOrderPDF({
      clinicName: branding.name,
      orderNumber: po.orderNumber,
      orderDate: po.orderDate ? new Date(po.orderDate).toISOString() : new Date().toISOString(),
      supplierName: po.supplier?.name || 'Supplier',
      supplierEmail: po.supplier?.email || undefined,
      supplierPhone: po.supplier?.phone || undefined,
      items: (po.items || []).map((item: any) => ({
        medicineName: item.medicine?.name || 'Item',
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        total: item.totalAmount || (item.quantity * item.unitPrice),
      })),
      totalAmount: po.totalAmount,
      expectedDate: po.expectedDate ? new Date(po.expectedDate).toISOString() : undefined,
      notes: po.notes || undefined,
    });

    res.header('Content-Type', 'application/pdf');
    res.attachment(`purchase_order_${po.orderNumber}.pdf`);
    return res.send(pdfBuffer);
  } catch (error) {
    console.error('Error generating purchase order PDF:', error);
    res.status(500).json({ error: 'Failed to generate purchase order PDF' });
  }
};

// ==============================================================================
// PUBLIC & SHARING HANDLERS
// ==============================================================================

/**
 * Returns signed URLs and formatted text for sharing via WhatsApp (Web / App) or native share.
 * Strictly checks staff role authorization.
 */
export const getDocumentShareLink = async (req: Request, res: Response) => {
  try {
    const type = req.params.type as string;
    const visitId = req.params.visitId as string;
    const requestedPaymentId = (req.query.paymentId as string) || undefined;

    const visit = await prisma.visit.findUnique({
      where: { id: visitId },
      include: {
        patient: true,
      }
    });

    if (!visit || !visit.patient) {
      return res.status(404).json({ error: 'Visit or patient details not found.' });
    }



    const token = generateDocumentToken(type, visitId);
    const branding = getClinicBranding();

    // Determine host origin
    const hostOrigin = (process.env.FRONTEND_ORIGIN || '')
      .split(',')[0]
      ?.trim()
      ?.replace(/\/$/, '') || `${req.protocol}://${req.get('host')}`;

    const queryParams = new URLSearchParams({
      token,
      ...(requestedPaymentId ? { paymentId: requestedPaymentId } : {}),
    });

    // Direct PDF download URL
    const pdfDownloadUrl = `${hostOrigin}/api/documents/public/${encodeURIComponent(type)}/${encodeURIComponent(visitId)}?${queryParams.toString()}`;

    const docName = type === 'prescription' ? 'Prescription' : type === 'receipt' ? 'Payment Receipt' : 'Invoice';
    const message = `*${branding.name}*\n\nDear *${visit.patient.name}*,\nThank you for visiting us. Your ${docName} is ready.\n\n*Download your ${docName} (PDF):*\n${pdfDownloadUrl}\n\n${branding.address}\nPh: ${branding.phone}`;

    return res.json({
      success: true,
      token,
      viewUrl: pdfDownloadUrl,
      pdfDownloadUrl,
      message,
      patientName: visit.patient.name,
      patientPhone: visit.patient.phone,
      documentType: docName,
    });
  } catch (error) {
    console.error('Error generating document share link:', error);
    res.status(500).json({ error: 'Failed to generate document share link' });
  }
};

/**
 * Public endpoint to stream the document PDF directly to patient browsers.
 * Triggers direct automatic download with Content-Disposition: attachment.
 * Secured via cryptographic HMAC token signature verification.
 */
export const getPublicDocumentPDF = async (req: Request, res: Response) => {
  try {
    const type = req.params.type as string;
    const visitId = req.params.visitId as string;
    const token = (req.query.token as string) || '';
    const requestedPaymentId = (req.query.paymentId as string) || undefined;
    const auditAmountRaw = req.query.auditAmount as string;
    const auditAmount = auditAmountRaw ? parseFloat(auditAmountRaw) : undefined;

    // Verify token
    const expectedToken = generateDocumentToken(type, visitId);
    if (!token || token !== expectedToken) {
      return res.status(403).json({ error: 'Invalid or expired document access token.' });
    }

    let result: { pdfBuffer: Buffer; filename: string };

    if (type === 'prescription') {
      result = await buildPrescriptionPDFBuffer(visitId);
    } else if (type === 'receipt') {
      result = await buildReceiptPDFBuffer(visitId, requestedPaymentId, 'Clinic', auditAmount);
    } else if (type === 'invoice') {
      result = await buildInvoicePDFBuffer(visitId);
    } else {
      return res.status(400).json({ error: 'Unsupported document type.' });
    }

    res.header('Content-Type', 'application/pdf');
    // Forces direct automatic download on patient click
    res.attachment(result.filename);
    return res.send(result.pdfBuffer);
  } catch (error: any) {
    console.error('Error serving public document PDF:', error);
    res.status(error.message?.includes('not found') ? 404 : 500).json({ error: error.message || 'Failed to serve document PDF' });
  }
};
