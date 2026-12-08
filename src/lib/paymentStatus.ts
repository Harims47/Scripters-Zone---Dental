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
  isDoctorHandled?: boolean;
  isReadyOrCompleted?: boolean;
  isCancelled?: boolean;
  unpaidLabel?: 'Unpaid' | 'Pending';
}

export function deriveVisitPaymentStatus({
  amountDue,
  totalPaid,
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
    if (due <= 0 || paid >= due || Math.abs(due - paid) < 1) {
      return 'Paid';
    }
    return 'Partial';
  }

  if (due <= 0) {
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
