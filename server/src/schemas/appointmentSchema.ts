import { z } from 'zod';

export const createAppointmentSchema = z.object({
  body: z.object({
    patientId: z.string().min(1, 'Invalid patient ID'),
    providerId: z.string().optional(),
    date: z.string().min(1, 'Date is required'),
    time: z.string().min(1, 'Time is required'),
    type: z.string().min(1, 'Reason for visit / appointment type is required'),
    status: z.enum(['Scheduled', 'Confirmed', 'Checked In', 'Completed', 'Cancelled', 'No Show']).optional(),
    notes: z.string().optional(),
    photoUrl: z.string().optional(),
  }),
});

export const updateAppointmentSchema = z.object({
  body: z.object({
    date: z.string().min(1).optional(),
    time: z.string().min(1).optional(),
    type: z.string().min(1).optional(),
    status: z.enum(['Scheduled', 'Confirmed', 'Checked In', 'Completed', 'Cancelled', 'No Show']).optional(),
    notes: z.string().optional(),
    photoUrl: z.string().optional(),
  }),
});
