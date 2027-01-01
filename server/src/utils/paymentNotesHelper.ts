/**
 * Helpers for extracting structured metadata stored in Payment.notes
 * (such as partial-payment follow-up alternative phone numbers).
 */

/**
 * Extracts a normalized alternative phone number from payment notes formatted like
 * `"<reason> | Alt Phone: 9876543210"`.
 */
export function extractAltPhoneFromNotes(notes?: string | null): string | null {
  if (!notes) return null;
  const match = notes.match(/Alt\s*Phone\s*:\s*([^\n|]+)/i);
  if (!match) return null;
  const digits = match[1].replace(/\D/g, '');
  if (digits.length >= 10) {
    return digits.slice(-10);
  }
  return digits.length >= 7 ? digits : null;
}

/**
 * Resolves a patient's alternative phone from `Patient.alternatePhone` first,
 * falling back to the latest `Alt Phone:` entry recorded on their payments.
 */
export function resolvePatientAlternatePhone(patient: {
  alternatePhone?: string | null;
  payments?: Array<{ notes?: string | null }>;
}): string | null {
  const direct = patient.alternatePhone?.trim();
  if (direct) return direct;

  if (Array.isArray(patient.payments)) {
    for (const payment of patient.payments) {
      const fromNotes = extractAltPhoneFromNotes(payment?.notes);
      if (fromNotes) return fromNotes;
    }
  }
  return null;
}
