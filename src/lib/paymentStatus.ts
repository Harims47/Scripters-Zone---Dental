/**
 * Shared frontend helpers for deriving and styling payment status labels.
 * Ensures ₹0 visits with ₹0 paid display 'Nil Paid' consistently across views.
 */

export type VisitPaymentLabel =
  | 'Handled by Doctor'
  | 'Nil Paid'
  | 'Paid'
  | 'Partial'
  | 'Unpaid'
  | 'Pending'
  | '—';

export interface DerivePaymentStatusInput {
  amountDue?: number | null;
  totalPaid?: number | null;
  hasPatientPendingBalance?: boolean;
  isDoctorHandled?: boolean;
  isReadyOrCompleted?: boolean;
  isCancelled?: boolean;
  unpaidLabel?: 'Unpaid' | 'Pending';
}

export function deriveVisitPaymentStatus({
  amountDue,
  totalPaid,
  hasPatientPendingBalance = false,
  isDoctorHandled = false,
  isReadyOrCompleted = false,
  isCancelled = false,
  unpaidLabel = 'Unpaid',
}: DerivePaymentStatusInput): VisitPaymentLabel {
  if (isDoctorHandled) return 'Handled by Doctor';

  const paid = Math.max(0, totalPaid || 0);
  const due = Math.max(0, amountDue || 0);

  if (isCancelled && paid <= 0) return '—';

  if (paid > 0) {
    if (!hasPatientPendingBalance && (due <= 0 || paid >= due || Math.abs(due - paid) < 1)) {
      return 'Paid';
    }
    return 'Partial';
  }

  if (due <= 0) {
    if (hasPatientPendingBalance && isReadyOrCompleted) {
      return 'Partial';
    }
    return isReadyOrCompleted ? 'Nil Paid' : '—';
  }

  return unpaidLabel;
}

export function getPaymentStatusBadgeClass(status: string): string {
  switch (status) {
    case 'Handled by Doctor':
      return 'bg-indigo-100 text-indigo-800 border-indigo-200';
    case 'Paid':
    case 'Paid in Full':
    case 'Completed':
    case 'Fully Paid':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'Nil Paid':
      return 'bg-slate-100 text-slate-700 border-slate-300';
    case 'Partial':
    case 'Partially Paid':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'Unpaid':
    case 'Pending':
      return 'bg-rose-100 text-rose-800 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-500 border-slate-200';
  }
}

export interface PendingVisitItem {
  visitId: string;
  visitDate: string;
  reasonForVisit: string;
  totalDue: number;
  totalPaid: number;
  balance: number;
}

export interface PatientPendingSummary {
  pendingBalance: number;
  totalBilled: number;
  totalPaid: number;
  pendingVisitsCount: number;
  pendingVisits: PendingVisitItem[];
}

export function getPatientPendingVisitsSummary(params: {
  patientId?: string | null;
  visits: any[];
  payments?: any[];
  excludeActiveVisitId?: string | null;
}): PatientPendingSummary {
  const { patientId, visits, payments = [], excludeActiveVisitId } = params;
  if (!patientId) {
    return { pendingBalance: 0, totalBilled: 0, totalPaid: 0, pendingVisitsCount: 0, pendingVisits: [] };
  }

  let pendingBalance = 0;
  let totalBilled = 0;
  let totalPaid = 0;
  const pendingVisits: PendingVisitItem[] = [];

  for (const v of visits) {
    if (!v || v.patientId !== patientId) continue;
    if (v.status === 'CANCELLED' || v.status === 'COMPLETED') continue;

    const embeddedPayments = Array.isArray(v.payments) ? v.payments : [];
    const ctxPayments = payments.filter(p => p.visitId === v.id);
    const rawPayments = embeddedPayments.length > 0 ? embeddedPayments : ctxPayments;
    const validPayments = rawPayments.filter(
      (p: any) => !p.status || p.status === 'Paid' || p.status === 'Completed'
    );
    const vPaid = validPayments.reduce((sum: number, p: any) => sum + (Number(p.amount) || 0), 0);

    // Skip the current open consultation/active visit prior to checkout unless payments have already started
    if (
      excludeActiveVisitId &&
      v.id === excludeActiveVisitId &&
      vPaid <= 0 &&
      !['READY_FOR_PAYMENT', 'READY_FOR_RECEPTION'].includes(v.status)
    ) {
      continue;
    }

    const vGross = (v.consultationFee || 0) + (v.treatmentFee || 0) + (v.medicineCost || 0);
    const vNet = Math.max(0, vGross - (v.discount || 0));
    const vTotalDue = v.amountDue != null && v.amountDue > 0 ? Math.round(v.amountDue) : Math.round(vNet);
    const vBalance = Math.max(0, Math.round(vTotalDue - vPaid));

    if (vBalance >= 1) {
      pendingBalance += vBalance;
      totalBilled += vTotalDue;
      totalPaid += Math.round(vPaid);
      pendingVisits.push({
        visitId: v.id,
        visitDate: v.visitDate || v.createdAt || '',
        reasonForVisit: v.reasonForVisit || v.consultation?.reasonForVisit || 'Clinical Visit',
        totalDue: vTotalDue,
        totalPaid: Math.round(vPaid),
        balance: vBalance,
      });
    }
  }

  return {
    pendingBalance,
    totalBilled,
    totalPaid,
    pendingVisitsCount: pendingVisits.length,
    pendingVisits,
  };
}

export interface GroupedCheckoutPayment {
  id: string;
  method: string;
  amount: number;
  date: string;
  createdAt?: string;
  notes?: string;
  collectedDuringVisitId?: string | null;
}

export interface OpeningPreviousPendingVisit {
  visitId: string;
  visitDate: string;
  reasonForVisit: string;
  totalBilled: number;
  paidPreviously: number;
  amount: number;
}

export interface CheckoutBillingSummary {
  checkoutPayments: GroupedCheckoutPayment[];
  totalPaid: number;
  earlierPaid: number;
  totalPaidOverall: number;
  discount: number;
  currentVisitDue: number;
  roundOff: number;
  previousBilledTotal: number;
  openingPreviousPending: number;
  openingPreviousPendingVisits: OpeningPreviousPendingVisit[];
  grandTotal: number;
  amountDue: number;
  balance: number;
}

/**
 * Computes combined Checkout & Billing totals for a visit:
 * - Current visit charges (consulting, treatment, medicine, minus discount)
 * - Previous pending visits' full billed total, previously paid amount, and opening pending balance
 * - Grand Total (current visit + previous pending visits' billed totals) and Total Paid Overall
 * - All payments collected during this checkout (merging same-transaction cross-visit split rows)
 */
export function getCheckoutBillingSummary(params: {
  visit?: any | null;
  visits: any[];
  payments: any[];
}): CheckoutBillingSummary {
  const { visit, visits, payments } = params;
  if (!visit) {
    return {
      checkoutPayments: [],
      totalPaid: 0,
      earlierPaid: 0,
      totalPaidOverall: 0,
      discount: 0,
      currentVisitDue: 0,
      roundOff: 0,
      previousBilledTotal: 0,
      openingPreviousPending: 0,
      openingPreviousPendingVisits: [],
      grandTotal: 0,
      amountDue: 0,
      balance: 0,
    };
  }

  const rawCheckoutPayments = payments
    .filter(
      (p) =>
        p &&
        (p.visitId === visit.id || p.collectedDuringVisitId === visit.id) &&
        (!p.status || p.status === 'Paid' || p.status === 'Completed')
    )
    .sort((a, b) => {
      const aTime = new Date(a.createdAt || a.date || 0).getTime();
      const bTime = new Date(b.createdAt || b.date || 0).getTime();
      return aTime - bTime;
    });

  const checkoutPayments: Array<
    GroupedCheckoutPayment & { _createdAtMs: number; _sourceVisitIds: Set<string> }
  > = [];

  for (const p of rawCheckoutPayments) {
    const method = p.method || 'Cash';
    const createdAtMs = new Date(p.createdAt || p.date || 0).getTime();
    const prev = checkoutPayments[checkoutPayments.length - 1];
    const canMerge = Boolean(
      prev &&
        p.collectedDuringVisitId &&
        prev.collectedDuringVisitId === p.collectedDuringVisitId &&
        prev.method === method &&
        Math.abs(createdAtMs - prev._createdAtMs) <= 2000 &&
        !prev._sourceVisitIds.has(p.visitId)
    );

    if (canMerge && prev) {
      prev.amount = Math.round((prev.amount + (Number(p.amount) || 0)) * 100) / 100;
      prev._sourceVisitIds.add(p.visitId);
      if (!prev.notes && p.notes) {
        prev.notes = p.notes;
      }
    } else {
      checkoutPayments.push({
        id: p.id,
        method,
        amount: Number(p.amount) || 0,
        date: p.date || p.createdAt || '',
        createdAt: p.createdAt || p.date || '',
        notes: p.notes || undefined,
        collectedDuringVisitId: p.collectedDuringVisitId || null,
        _createdAtMs: createdAtMs,
        _sourceVisitIds: new Set([p.visitId]),
      });
    }
  }

  const normalizedPayments: GroupedCheckoutPayment[] = checkoutPayments.map(
    ({ _createdAtMs: _c, _sourceVisitIds: _s, ...item }) => item
  );
  const totalPaid = normalizedPayments.reduce((sum, p) => sum + p.amount, 0);

  const discount = visit.discount || 0;
  const rawGross =
    (visit.consultationFee || 0) + (visit.treatmentFee || 0) + (visit.medicineCost || 0);
  const rawCalculatedDue = Math.max(0, rawGross - discount);
  const rawDue = rawGross > 0 ? rawCalculatedDue : visit.amountDue || 0;
  const currentVisitDue = Math.round(rawDue);
  const roundOff = Number((currentVisitDue - rawDue).toFixed(2));

  let previousBilledTotal = 0;
  let earlierPaid = 0;
  let openingPreviousPending = 0;
  const openingPreviousPendingVisits: OpeningPreviousPendingVisit[] = [];

  if (visit.patientId && visit.paymentOwner !== 'DOCTOR') {
    const visitCreatedMs = visit.createdAt
      ? new Date(visit.createdAt).getTime()
      : Number.MAX_SAFE_INTEGER;

    for (const pv of visits) {
      if (!pv || pv.id === visit.id || pv.patientId !== visit.patientId) continue;
      if (pv.status === 'CANCELLED' || pv.paymentOwner === 'DOCTOR') continue;

      const pvCreatedMs = pv.createdAt ? new Date(pv.createdAt).getTime() : 0;
      if (visit.createdAt && pv.createdAt && pvCreatedMs > visitCreatedMs) continue;

      const embeddedPayments = Array.isArray(pv.payments) ? pv.payments : [];
      const ctxPayments = payments.filter((p) => p.visitId === pv.id);
      const pvRawPayments = embeddedPayments.length > 0 ? embeddedPayments : ctxPayments;
      const pvValidPayments = pvRawPayments.filter(
        (p: any) => !p.status || p.status === 'Paid' || p.status === 'Completed'
      );

      const paidDuringCurrentVisit = pvValidPayments.some(
        (p: any) => p.collectedDuringVisitId === visit.id
      );
      if (pv.status === 'COMPLETED' && !paidDuringCurrentVisit) continue;

      const pvGross =
        (pv.consultationFee || 0) + (pv.treatmentFee || 0) + (pv.medicineCost || 0);
      const pvNet = Math.max(0, pvGross - (pv.discount || 0));
      const pvTotalDue =
        pv.amountDue != null && pv.amountDue > 0 ? Math.round(pv.amountDue) : Math.round(pvNet);

      const paidOutsideCurrentVisit = pvValidPayments
        .filter((p: any) => p.collectedDuringVisitId !== visit.id)
        .reduce((sum: number, p: any) => sum + (Number(p.amount) || 0), 0);

      const openingBalance = Math.max(0, Math.round(pvTotalDue - paidOutsideCurrentVisit));
      if (openingBalance >= 1) {
        previousBilledTotal += pvTotalDue;
        earlierPaid += Math.round(paidOutsideCurrentVisit);
        openingPreviousPending += openingBalance;
        openingPreviousPendingVisits.push({
          visitId: pv.id,
          visitDate: pv.visitDate || pv.createdAt || '',
          reasonForVisit: pv.reasonForVisit || pv.consultation?.reasonForVisit || 'Earlier Visit',
          totalBilled: pvTotalDue,
          paidPreviously: Math.round(paidOutsideCurrentVisit),
          amount: openingBalance,
        });
      }
    }
  }

  const grandTotal = currentVisitDue + previousBilledTotal;
  const totalPaidOverall = earlierPaid + totalPaid;
  const amountDue = currentVisitDue + openingPreviousPending;
  const balance = Math.max(0, grandTotal - totalPaidOverall);

  return {
    checkoutPayments: normalizedPayments,
    totalPaid,
    earlierPaid,
    totalPaidOverall,
    discount,
    currentVisitDue,
    roundOff,
    previousBilledTotal,
    openingPreviousPending,
    openingPreviousPendingVisits,
    grandTotal,
    amountDue,
    balance,
  };
}
