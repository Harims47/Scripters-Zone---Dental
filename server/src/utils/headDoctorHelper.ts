import { prisma } from '../db';
import { HeadDoctorInput } from '../services/pdf/clinicBranding';

/**
 * Fetches the clinic's Head Doctor record from Staff for downloadable signatory footers.
 * Always resolves Head Doctor (never a duty doctor) with safe fallback if missing.
 */
export async function resolveHeadDoctorDetails(): Promise<HeadDoctorInput | undefined> {
  try {
    const headStaff =
      (await prisma.staff.findFirst({
        where: { role: 'Head Doctor', status: 'Active' },
        orderBy: { createdAt: 'asc' },
      })) ||
      (await prisma.staff.findFirst({
        where: { role: 'Head Doctor' },
        orderBy: { createdAt: 'asc' },
      }));

    if (!headStaff) {
      return undefined;
    }

    const perms = headStaff.permissions as Record<string, unknown> | null;
    const regNo =
      perms && typeof perms === 'object' && !Array.isArray(perms) && typeof perms.regNo === 'string'
        ? perms.regNo
        : undefined;

    return {
      name: headStaff.name,
      regNo,
      phone: headStaff.phone,
    };
  } catch (err) {
    console.error('Failed to resolve Head Doctor details:', err);
    return undefined;
  }
}
