/**
 * Shared backend helpers for deriving consistent payment statuses.
 * Zero-amount completed/billed visits with ₹0 paid resolve to 'Nil Paid'
 * rather than 'Paid' or 'Fully Paid'.
 */

export type VisitPaymentStatusLabel =
  | 'Handled by Doctor'
  | 'Nil Paid'
  | 'Paid'
  | 'Partial'
  | 'Unpaid'
  | '—';

export type InvoicePaymentStatusLabel =
  | 'Nil Paid'
  | 'Fully Paid'
  | 'Partially Paid'
  | 'Unpaid';

export interface VisitPaymentStatusInput {
  amountDue?: number | null;
  totalPaid?: number | null;
  isDoctorHandled?: boolean;
  isReadyOrCompleted?: boolean;
  isCancelled?: boolean;
}

export function deriveVisitPaymentLabel({
  amountDue,
  totalPaid,
  isDoctorHandled = false,
  isReadyOrCompleted = true,
  isCancelled = false,
}: VisitPaymentStatusInput): VisitPaymentStatusLabel {
  if (isDoctorHandled) return 'Handled by Doctor';

  const paid = Math.max(0, totalPaid || 0);
  const due = Math.max(0, amountDue || 0);

  if (isCancelled && paid <= 0) return '—';

  if (paid > 0) {
    if (due <= 0 || paid >= due || Math.abs(due - paid) < 1) {
      return 'Paid';
    }
    return 'Partial';
  }

  if (due <= 0) {
    return isReadyOrCompleted ? 'Nil Paid' : '—';
  }

  return 'Unpaid';
}

export function deriveInvoicePaymentLabel(
  amountDue: number,
  paidTotal: number,
  totalAmount?: number
): InvoicePaymentStatusLabel {
  const paid = Math.max(0, paidTotal || 0);
  const due = Math.max(0, amountDue || 0);
  const total = totalAmount !== undefined ? Math.max(0, totalAmount) : due + paid;

  if (paid <= 0 && (due <= 0 || total <= 0)) {
    return 'Nil Paid';
  }
  if (due <= 0) {
    return 'Fully Paid';
  }
  if (paid > 0) {
    return 'Partially Paid';
  }
  return 'Unpaid';
}

export function calculatePendingVisitBalance(pv: {
  amountDue?: number | null;
  consultationFee?: number | null;
  treatmentFee?: number | null;
  medicineCost?: number | null;
  discount?: number | null;
  status?: string | null;
  payments?: Array<{ amount?: number | null; status?: string | null }> | null;
}): number {
  const validPayments = (pv.payments || []).filter(
    (p) => !p.status || p.status === 'Paid' || p.status === 'Completed'
  );
  const pvPaid = validPayments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
  if (pvPaid <= 0 && !['READY_FOR_PAYMENT', 'READY_FOR_RECEPTION'].includes(pv.status || '')) {
    return 0;
  }
  const pvGross = (pv.consultationFee || 0) + (pv.treatmentFee || 0) + (pv.medicineCost || 0);
  const pvNet = Math.max(0, pvGross - (pv.discount || 0));
  const pvExpected = pv.amountDue != null && pv.amountDue > 0 ? Math.round(pv.amountDue) : Math.round(pvNet);
  const pvBal = Math.max(0, pvExpected - Math.round(pvPaid));
  return pvBal >= 1 ? pvBal : 0;
}

export async function getPatientPreviousPendingBalance(
  tx: any,
  patientId: string,
  excludeVisitId: string
): Promise<number> {
  const otherVisits = await tx.visit.findMany({
    where: {
      patientId,
      id: { not: excludeVisitId },
      status: { notIn: ['CANCELLED', 'COMPLETED'] },
      paymentOwner: { not: 'DOCTOR' },
    },
    include: { payments: true },
    orderBy: { createdAt: 'asc' },
  });

  let totalBalance = 0;
  for (const pv of otherVisits) {
    totalBalance += calculatePendingVisitBalance(pv);
  }
  return totalBalance;
}

export async function hasPaymentCollectedDuringVisit(tx: any, visitId: string): Promise<boolean> {
  const count = await tx.payment.count({
    where: {
      collectedDuringVisitId: visitId,
      status: { in: ['Paid', 'Completed'] },
      amount: { gt: 0 },
    },
  });
  return count > 0;
}
