/**
 * Date Range Helper for DentalCore Reporting
 * Standardizes date boundary calculations and date parsing across all reporting services.
 */

export interface ParsedDateRange {
  startDate?: Date;
  endDate?: Date;
  hasFilter: boolean;
}

/**
 * Parses startDate and endDate strings into proper Date boundaries.
 * If only YYYY-MM-DD is given, startDate is start of day (00:00:00.000)
 * and endDate is end of day (23:59:59.999).
 */
export function parseDateRange(startDateStr?: string, endDateStr?: string): ParsedDateRange {
  if (!startDateStr && !endDateStr) {
    return { hasFilter: false };
  }

  let startDate: Date | undefined;
  let endDate: Date | undefined;

  if (startDateStr) {
    if (startDateStr.length === 10 && /^\d{4}-\d{2}-\d{2}$/.test(startDateStr)) {
      const [y, m, d] = startDateStr.split('-').map(Number);
      startDate = new Date(y, m - 1, d, 0, 0, 0, 0);
    } else {
      const s = new Date(startDateStr);
      if (!isNaN(s.getTime())) startDate = s;
    }
  }

  if (endDateStr) {
    if (endDateStr.length === 10 && /^\d{4}-\d{2}-\d{2}$/.test(endDateStr)) {
      const [y, m, d] = endDateStr.split('-').map(Number);
      endDate = new Date(y, m - 1, d, 23, 59, 59, 999);
    } else {
      const e = new Date(endDateStr);
      if (!isNaN(e.getTime())) endDate = e;
    }
  }

  return {
    startDate,
    endDate,
    hasFilter: Boolean(startDate || endDate)
  };
}

/**
 * Builds a Prisma createdAt/timestamp filter object.
 */
export function buildPrismaDateFilter(startDate?: Date, endDate?: Date) {
  if (!startDate && !endDate) return undefined;
  const filter: any = {};
  if (startDate) filter.gte = startDate;
  if (endDate) filter.lte = endDate;
  return filter;
}

/**
 * Generates an array of formatted date strings (YYYY-MM-DD) between start and end.
 */
export function getDateArrayBetween(startDate: Date, endDate: Date): string[] {
  const dates: string[] = [];
  const curr = new Date(startDate);
  curr.setHours(0, 0, 0, 0);
  const end = new Date(endDate);
  end.setHours(23, 59, 59, 999);

  while (curr <= end) {
    dates.push(curr.toLocaleDateString('en-CA'));
    curr.setDate(curr.getDate() + 1);
  }
  return dates;
}
