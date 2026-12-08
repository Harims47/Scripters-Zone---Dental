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
