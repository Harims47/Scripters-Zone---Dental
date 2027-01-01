import { Request, Response, NextFunction } from 'express';
import { prisma } from '../db';
import { resolvePatientAlternatePhone } from '../utils/paymentNotesHelper';

const ALT_PHONE_PAYMENT_INCLUDE = {
  payments: {
    where: { notes: { contains: 'Alt Phone:' } },
    select: { notes: true, createdAt: true },
    orderBy: { createdAt: 'desc' as const },
    take: 1
  }
};

function buildPatientWhere(search?: string, gender?: string) {
  const where: any = {};
  if (gender && gender !== 'all') {
    where.gender = gender;
  }
  if (search) {
    where.OR = [
      { name: { contains: search } },
      { phone: { contains: search } },
      { alternatePhone: { contains: search } },
      { payments: { some: { notes: { contains: search } } } },
      { id: { contains: search } }
    ];
  }
  return where;
}

function formatPatientWithAltPhone<
  T extends { alternatePhone?: string | null; payments?: Array<{ notes?: string | null }> }
>(patient: T): Omit<T, 'payments'> & { alternatePhone: string | null } {
  const { payments, ...rest } = patient;
  return {
    ...rest,
    alternatePhone: resolvePatientAlternatePhone({
      alternatePhone: patient.alternatePhone,
      payments
    })
  };
}

export const getPatients = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const isAll = req.query.all === 'true' || req.query.limit === 'all' || (!req.query.page && !req.query.limit);
    const page = isAll ? 1 : (parseInt(req.query.page as string) || 1);
    const limit = isAll ? undefined : (parseInt(req.query.limit as string) || 10);
    const search = req.query.search as string;
    const gender = req.query.gender as string;
    const skip = isAll ? undefined : (page - 1) * (limit as number);

    const where = buildPatientWhere(search, gender);

    const [patients, totalRecords] = await Promise.all([
      prisma.patient.findMany({
        where,
        include: ALT_PHONE_PAYMENT_INCLUDE,
        ...(skip !== undefined ? { skip } : {}),
        ...(limit !== undefined ? { take: limit } : {}),
        orderBy: { createdAt: 'desc' }
      }),
      prisma.patient.count({ where })
    ]);

    return res.json({
      data: patients.map(formatPatientWithAltPhone),
      meta: {
        currentPage: page,
        pageSize: limit ?? totalRecords,
        totalRecords,
        totalPages: limit ? Math.ceil(totalRecords / limit) : 1
      }
    });
  } catch (error) {
    next(error);
  }
};

export const getPatientById = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const patient = await prisma.patient.findUnique({
      where: { id },
      include: ALT_PHONE_PAYMENT_INCLUDE
    });
    if (!patient) {
      return res.status(404).json({ error: 'Patient not found' });
    }
    return res.json(formatPatientWithAltPhone(patient));
  } catch (error) {
    next(error);
  }
};

export const deletePatient = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const patient = await prisma.patient.findUnique({
      where: { id }
    });
    if (!patient) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    await prisma.$transaction(async (tx) => {
      // 1. Fetch visits for this patient
      const visits = await tx.visit.findMany({
        where: { patientId: id },
        select: { id: true }
      });
      const visitIds = visits.map((v) => v.id);

      // 2. Delete queue entries
      if (visitIds.length > 0) {
        await tx.queueEntry.deleteMany({
          where: {
            OR: [
              { visitId: { in: visitIds } },
              { patientId: id }
            ]
          }
        });
      } else {
        await tx.queueEntry.deleteMany({ where: { patientId: id } });
      }

      // 3. For all visits, delete dispensing and prescription items
      if (visitIds.length > 0) {
        const dispensings = await tx.dispensing.findMany({
          where: { visitId: { in: visitIds } },
          select: { id: true }
        });
        if (dispensings.length > 0) {
          const dispensingIds = dispensings.map((d) => d.id);
          await tx.dispensingItem.deleteMany({ where: { dispensingId: { in: dispensingIds } } });
          await tx.dispensing.deleteMany({ where: { id: { in: dispensingIds } } });
        }

        const prescriptions = await tx.prescription.findMany({
          where: { visitId: { in: visitIds } },
          select: { id: true }
        });
        if (prescriptions.length > 0) {
          const prescriptionIds = prescriptions.map((p) => p.id);
          await tx.prescriptionItem.deleteMany({ where: { prescriptionId: { in: prescriptionIds } } });
          await tx.prescription.deleteMany({ where: { id: { in: prescriptionIds } } });
        }

        // Consultations
        await tx.consultation.deleteMany({ where: { visitId: { in: visitIds } } });
      }

      // 4. Payments
      await tx.payment.deleteMany({ where: { patientId: id } });

      // 5. Treatment Plans, Items, Sessions, LabRequests
      const plan = await tx.treatmentPlan.findUnique({
        where: { patientId: id },
        include: { items: { select: { id: true } } }
      });
      if (plan) {
        const itemIds = plan.items.map((i) => i.id);
        if (itemIds.length > 0) {
          await tx.treatmentSession.deleteMany({ where: { treatmentPlanItemId: { in: itemIds } } });
          await tx.labRequest.deleteMany({ where: { treatmentPlanItemId: { in: itemIds } } });
          await tx.treatmentPlanItem.deleteMany({ where: { treatmentPlanId: plan.id } });
        }
        await tx.treatmentPlan.delete({ where: { id: plan.id } });
      }

      if (visitIds.length > 0) {
        await tx.treatmentSession.deleteMany({ where: { visitId: { in: visitIds } } });
      }
      await tx.labRequest.deleteMany({ where: { patientId: id } });
      await tx.dentalImage.deleteMany({ where: { patientId: id } });
      await tx.externalDoctorAdvice.deleteMany({ where: { patientId: id } });
      await tx.reimbursementDocument.deleteMany({ where: { patientId: id } });
      await tx.notification.deleteMany({ where: { patientId: id } });

      // 6. Delete visits
      if (visitIds.length > 0) {
        await tx.visit.deleteMany({ where: { id: { in: visitIds } } });
      }

      // 7. Delete appointments
      await tx.appointment.deleteMany({ where: { patientId: id } });

      // 8. Historical migration references
      await tx.historicalMigrationRecord.updateMany({
        where: { matchedPatientId: id },
        data: { matchedPatientId: null }
      });
      await tx.historicalMigrationRecord.updateMany({
        where: { importedPatientId: id },
        data: { importedPatientId: null }
      });

      // 9. Delete the patient
      await tx.patient.delete({ where: { id } });
    });

    return res.json({ success: true, message: 'Patient record and all associated clinical history deleted successfully', id });
  } catch (error) {
    next(error);
  }
};

import { saveImageToDisk, deleteStoredFile } from '../services/fileStorageService';

export const createPatient = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const data = req.body;
    let photoUrl = data.photoUrl || null;

    if (photoUrl && photoUrl.startsWith('data:')) {
      const subId = data.phone ? data.phone.replace(/[^a-zA-Z0-9]/g, '') : `pat_${Date.now()}`;
      const saved = await saveImageToDisk(photoUrl, 'patient-photos', subId, 'profile');
      photoUrl = saved.urlPath;
    }

    const patient = await prisma.patient.create({
      data: {
        name: data.name,
        phone: data.phone && data.phone.trim() !== '' ? data.phone.trim() : null,
        alternatePhone: data.alternatePhone && data.alternatePhone.trim() !== '' ? data.alternatePhone.trim() : null,
        age: data.age,
        gender: data.gender,
        status: data.status || 'Active',
        photoUrl,
        address: data.address,
        email: data.email || null,
        preferredCommunicationChannel: data.preferredCommunicationChannel || 'AUTO'
      }
    });
    return res.status(201).json(patient);
  } catch (error) {
    next(error);
  }
};

export const updatePatient = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const id = req.params.id as string;
    const data = req.body;
    
    // Check if patient exists
    const existing = await prisma.patient.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ error: 'Patient not found' });
    }

    if (data.photoUrl && data.photoUrl.startsWith('data:')) {
      const saved = await saveImageToDisk(data.photoUrl, 'patient-photos', id, 'profile');
      if (existing.photoUrl && existing.photoUrl.startsWith('/uploads/')) {
        deleteStoredFile(existing.photoUrl);
      }
      data.photoUrl = saved.urlPath;
    } else if (data.photoUrl === '' || data.photoUrl === null) {
      if (existing.photoUrl && existing.photoUrl.startsWith('/uploads/')) {
        deleteStoredFile(existing.photoUrl);
      }
    }

    if (data.phone !== undefined) {
      data.phone = data.phone && data.phone.trim() !== '' ? data.phone.trim() : null;
    }
    if (data.alternatePhone !== undefined) {
      data.alternatePhone = data.alternatePhone && data.alternatePhone.trim() !== '' ? data.alternatePhone.trim() : null;
    }

    const patient = await prisma.patient.update({
      where: { id },
      data
    });
    return res.json(patient);
  } catch (error) {
    next(error);
  }
};

import { generateCSV, generateXLSX, generatePDF, ExportColumn } from '../services/exportService';

export const exportPatients = async (req: Request, res: Response, next: NextFunction) => {
  try {
    const search = req.query.search as string;
    const gender = req.query.gender as string;
    const format = req.query.format as string;

    const where = buildPatientWhere(search, gender);

    const rawPatients = await prisma.patient.findMany({
      where,
      include: ALT_PHONE_PAYMENT_INCLUDE,
      orderBy: { createdAt: 'desc' }
    });
    const patients = rawPatients.map(formatPatientWithAltPhone);

    const columns: ExportColumn[] = [
      { key: 'id', label: 'Patient ID' },
      { key: 'name', label: 'Name' },
      { key: 'phone', label: 'Phone' },
      { key: 'alternatePhone', label: 'Alt Phone' },
      { key: 'age', label: 'Age' },
      { key: 'gender', label: 'Gender' },
      { key: 'status', label: 'Status' }
    ];

    if (format === 'csv') {
      const csv = generateCSV(columns, patients);
      res.header('Content-Type', 'text/csv');
      res.attachment('patients_export.csv');
      return res.send(csv);
    } else if (format === 'xlsx') {
      const xlsx = await generateXLSX(columns, patients, 'Patients');
      res.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.attachment('patients_export.xlsx');
      return res.send(xlsx);
    } else if (format === 'pdf') {
      const pdf = await generatePDF(columns, patients, 'Patients Report', `Total Records: ${patients.length}`);
      res.header('Content-Type', 'application/pdf');
      res.attachment('patients_export.pdf');
      return res.send(pdf);
    } else {
      return res.status(400).json({ error: 'Invalid export format' });
    }
  } catch (error) {
    next(error);
  }
};
