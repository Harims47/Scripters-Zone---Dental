import { Request, Response, NextFunction } from 'express';
import { prisma } from '../db';
import { deriveVisitPaymentLabel } from '../utils/paymentStatusHelper';
import { extractAltPhoneFromNotes } from '../utils/paymentNotesHelper';

export const getPatientHistory = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const patientId = req.params.patientId as string;

    const [patient, appointmentList] = await Promise.all([
      prisma.patient.findUnique({
        where: { id: patientId },
        include: {
          dentalImages: {
            orderBy: { createdAt: 'desc' }
          },
          treatmentPlan: {
            include: {
              items: {
                include: {
                  catalogItem: true,
                  completedVisit: true,
                  sessions: {
                    include: { doctor: { select: { id: true, name: true, role: true } } },
                    orderBy: { sittingNumber: 'asc' }
                  }
                },
                orderBy: { createdAt: 'desc' }
              }
            }
          }
        }
      }),
      prisma.appointment.findMany({
        where: { patientId, status: { in: ['Scheduled', 'Checked In'] } },
        orderBy: [{ date: 'asc' }, { time: 'asc' }]
      })
    ]);

    if (!patient) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    // Fetch ALL historical visits for the patient (newest first)
    // Includes cancelled, active, and completed visits as required by Phase A
    const visits = await prisma.visit.findMany({
      where: { patientId },
      include: {
        appointment: true,
        consultation: true,
        dentalImages: {
          orderBy: { createdAt: 'desc' }
        },
        prescription: {
          include: { items: { include: { medicine: true } } }
        },
        dispensing: {
          include: { items: { include: { medicine: true } } }
        },
        completedTreatmentItems: {
          include: {
            catalogItem: true,
            sessions: {
              include: { doctor: { select: { id: true, name: true, role: true } } },
              orderBy: { sittingNumber: 'asc' }
            }
          }
        },
        treatmentSessions: {
          include: {
            treatmentPlanItem: { include: { catalogItem: true } },
            doctor: { select: { id: true, name: true, role: true } }
          },
          orderBy: { sittingNumber: 'asc' }
        },
        payments: {
          orderBy: { createdAt: 'asc' }
        }
      },
      orderBy: { createdAt: 'desc' }
    });

    // Sort visits chronologically by clinical date (using visitDate when present, fallback to createdAt)
    visits.sort((a, b) => {
      const dateA = a.visitDate ? new Date(a.visitDate).getTime() : new Date(a.createdAt).getTime();
      const dateB = b.visitDate ? new Date(b.visitDate).getTime() : new Date(b.createdAt).getTime();
      return dateB - dateA;
    });

    // Lookup staff/doctor details for visits and upcoming appointments where doctorId/providerId is present
    const doctorIds = Array.from(new Set([
      ...visits.map(v => v.doctorId),
      ...appointmentList.map(a => a.providerId),
    ].filter(Boolean))) as string[];
    const doctors = await prisma.staff.findMany({
      where: { id: { in: doctorIds } },
      select: { id: true, name: true, role: true }
    });
    const doctorMap = new Map<string, { id: string; name: string; role: string }>();
    doctors.forEach(d => doctorMap.set(d.id, d));

    // Format visits with authoritative financial summary and doctor info
    const formattedVisits = visits.map(v => {
      const doctor = v.doctorId ? doctorMap.get(v.doctorId) || null : null;

      // Calculate financial summary from authoritative visit and payment records
      // Notice: every payment row is preserved in v.payments
      const totalPaid = v.payments.reduce((sum, p) => sum + (p.amount || 0), 0);
      const expectedAmount = v.amountDue || 0;
      const balance = Math.max(0, expectedAmount - totalPaid);

      const financialStatus = deriveVisitPaymentLabel({
        amountDue: expectedAmount,
        totalPaid,
        isReadyOrCompleted: ['COMPLETED', 'READY_FOR_RECEPTION', 'READY_FOR_PAYMENT', 'PAID'].includes(v.status),
        isCancelled: v.status === 'CANCELLED',
      });

      return {
        ...v,
        doctor,
        financialSummary: {
          amountDue: expectedAmount,
          totalPaid,
          balance,
          status: financialStatus,
          consultationFee: v.consultationFee || 0,
          treatmentFee: v.treatmentFee || 0,
          medicineCost: v.medicineCost || 0
        }
      };
    });

    const fallbackAltPhone =
      visits
        .flatMap((v) => v.payments || [])
        .slice()
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .map((p) => extractAltPhoneFromNotes(p.notes))
        .find(Boolean) || null;

    return res.json({
      patient: {
        id: patient.id,
        name: patient.name,
        phone: patient.phone,
        alternatePhone: patient.alternatePhone?.trim() || fallbackAltPhone,
        age: patient.age,
        gender: patient.gender,
        status: patient.status,
        photoUrl: patient.photoUrl,
        address: patient.address,
        createdAt: patient.createdAt,
        updatedAt: patient.updatedAt,
        dentalImages: (patient as any).dentalImages || []
      },
      dentalImages: (patient as any).dentalImages || [],
      treatmentPlan: patient.treatmentPlan || null,
      upcomingAppointments: appointmentList.map(a => ({
        id: a.id,
        date: a.date,
        time: a.time,
        type: a.type,
        status: a.status,
        notes: a.notes || null,
        doctor: a.providerId ? doctorMap.get(a.providerId) || null : null,
      })),
      visits: formattedVisits
    });
  } catch (error) {
    next(error);
  }
};

export const getHistoricalVisit = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const patientId = req.params.patientId as string;
    const visitId = req.params.visitId as string;

    const patient = await prisma.patient.findUnique({ where: { id: patientId } });
    if (!patient) return res.status(404).json({ error: 'Patient not found' });

    const visit = await prisma.visit.findUnique({
      where: { id: visitId },
      include: {
        appointment: true,
        consultation: true,
        dentalImages: {
          orderBy: { createdAt: 'desc' }
        },
        prescription: {
          include: { items: { include: { medicine: true } } }
        },
        dispensing: {
          include: { items: { include: { medicine: true } } }
        },
        completedTreatmentItems: {
          include: {
            catalogItem: true,
            sessions: {
              include: { doctor: { select: { id: true, name: true, role: true } } },
              orderBy: { sittingNumber: 'asc' }
            }
          }
        },
        treatmentSessions: {
          include: {
            treatmentPlanItem: { include: { catalogItem: true } },
            doctor: { select: { id: true, name: true, role: true } }
          },
          orderBy: { sittingNumber: 'asc' }
        },
        payments: {
          orderBy: { createdAt: 'asc' }
        }
      }
    });

    if (!visit) return res.status(404).json({ error: 'Visit not found' });

    // Isolation Check
    if (visit.patientId !== patientId) {
      return res.status(404).json({ error: 'Visit does not belong to this patient' });
    }

    let doctor: { id: string; name: string; role: string } | null = null;
    if (visit.doctorId) {
      const doc = await prisma.staff.findUnique({
        where: { id: visit.doctorId },
        select: { id: true, name: true, role: true }
      });
      if (doc) doctor = doc;
    }

    const totalPaid = visit.payments.reduce((sum, p) => sum + (p.amount || 0), 0);
    const expectedAmount = visit.amountDue || 0;
    const balance = Math.max(0, expectedAmount - totalPaid);

    const financialStatus = deriveVisitPaymentLabel({
      amountDue: expectedAmount,
      totalPaid,
      isReadyOrCompleted: ['COMPLETED', 'READY_FOR_RECEPTION', 'READY_FOR_PAYMENT', 'PAID'].includes(visit.status),
      isCancelled: visit.status === 'CANCELLED',
    });

    return res.json({
      ...visit,
      doctor,
      financialSummary: {
        amountDue: expectedAmount,
        totalPaid,
        balance,
        status: financialStatus,
        consultationFee: visit.consultationFee || 0,
        treatmentFee: visit.treatmentFee || 0,
        medicineCost: visit.medicineCost || 0
      }
    });
  } catch (error) {
    next(error);
  }
};
