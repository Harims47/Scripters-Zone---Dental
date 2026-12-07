/**
 * Helpers for handling backdated visits and day-scoped queries consistently
 * across Visit, QueueEntry, Consultation, Prescription, Dispensing, Treatment, and Payment.
 */

export function getLocalTodayStr(): string {
  return new Date().toLocaleDateString('en-CA');
}

export function isValidDateStr(dateStr?: string | null): dateStr is string {
  return typeof dateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateStr);
}

export function isPastDateStr(dateStr?: string | null): boolean {
  if (!isValidDateStr(dateStr)) return false;
  return dateStr < getLocalTodayStr();
}

export function getDayQueryBounds(dateStr?: string | null): { start: Date; end: Date } {
  if (isValidDateStr(dateStr)) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return {
      start: new Date(y, m - 1, d, 0, 0, 0, 0),
      end: new Date(y, m - 1, d, 23, 59, 59, 999),
    };
  }
  const now = new Date();
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const end = new Date(now);
  end.setHours(23, 59, 59, 999);
  return { start, end };
}

/**
 * Anchors a YYYY-MM-DD date string near 09:00 UTC (+ optional minutes offset)
 * so both UTC ISO date strings and local calendar dates match `dateStr` cleanly.
 */
export function getAnchorDateForDay(dateStr: string, offsetMinutes = 0): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 9, 0, 0, 0) + offsetMinutes * 60_000);
}

/**
 * Returns the effective clinical timestamp for a visit. If the visit is backdated
 * (`visitDate` set or `createdAt` strictly before today), returns that anchor timestamp
 * so child records (payments, consultations, dispensing, treatments) stay on the visit date.
 */
export function getEffectiveVisitTimestamp(visit?: {
  visitDate?: Date | string | null;
  createdAt?: Date | string | null;
} | null): Date | undefined {
  if (!visit) return undefined;
  const candidate = visit.visitDate
    ? new Date(visit.visitDate)
    : visit.createdAt
      ? new Date(visit.createdAt)
      : null;
  if (!candidate || isNaN(candidate.getTime())) return undefined;

  const { start: todayStart } = getDayQueryBounds();
  if (visit.visitDate || candidate < todayStart) {
    return candidate;
  }
  return undefined;
}
