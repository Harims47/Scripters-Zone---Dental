/**
 * Formats any valid date input consistently as DD-MM-YYYY (date-month-year wise),
 * preventing US MM/DD/YYYY or YYYY-MM-DD ambiguity and avoiding UTC day-shift bugs.
 */
export function formatDateDMY(value?: string | number | Date | null, fallback = '—'): string {
  if (value === null || value === undefined || value === '') return fallback;

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || trimmed === '—' || trimmed === '-') return fallback;

    const ymdMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (ymdMatch) {
      return `${ymdMatch[3]}-${ymdMatch[2]}-${ymdMatch[1]}`;
    }

    const dmyMatch = trimmed.match(/^(\d{2})-(\d{2})-(\d{4})$/);
    if (dmyMatch) {
      return trimmed;
    }
  }

  const d = value instanceof Date ? value : new Date(value);
  if (isNaN(d.getTime())) {
    return typeof value === 'string' ? value : fallback;
  }

  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

/**
 * Formats a date & time value consistently as "DD-MM-YYYY hh:mm AM/PM".
 */
export function formatDateTimeDMY(value?: string | number | Date | null, fallback = '—'): string {
  if (value === null || value === undefined || value === '') return fallback;
  const d = value instanceof Date ? value : new Date(value);
  if (isNaN(d.getTime())) {
    return typeof value === 'string' ? value : fallback;
  }
  const timeStr = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return `${formatDateDMY(d, fallback)} ${timeStr}`;
}
