import React, { createContext, useContext } from 'react'
import type { Patient, Appointment, Visit, QueueEntry, Consultation, Prescription, Dispensing, Payment } from '../types/domain'
import {
  type Medicine
} from '../lib/mock-data'
import { api } from '../lib/api'
import { useAuth } from './AuthContext'

interface ClinicContextType {
  patients: Patient[]
  appointments: Appointment[]
  visits: Visit[]
  queue: QueueEntry[]
  consultations: Consultation[]
  prescriptions: Prescription[]
  dispensings: Dispensing[]
  payments: Payment[]
  medicines: Medicine[]
  staff: any[]
  reloadPatients: () => Promise<void>
  reloadStaff: () => Promise<void>
  reloadInventory: () => Promise<void>
  refreshClinicOperations: () => Promise<void>
  updateStaffAttendance: (staffId: string, attendance: string) => Promise<void>
  
  addPatient: (patientData: Omit<Patient, 'id'>) => Promise<Patient>
  updatePatient?: (id: string, updates: Partial<Patient>) => Promise<void>
  deletePatient: (id: string) => Promise<{ success: boolean; error?: string }>
  addAppointment: (appointment: Omit<Appointment, 'id'>) => Promise<Appointment>
  updateAppointment: (appointment: Partial<Appointment>) => Promise<void>
  confirmAppointmentArrival: (appointmentId: string, reasonForVisit?: string, visitDate?: string) => Promise<{ success: boolean, visitId?: string, error?: string }>
  startVisit: (patientId: string, doctorId?: string, isUrgent?: boolean, reasonForVisit?: string, visitDate?: string) => Promise<{ visit: Visit, queueEntry: QueueEntry }>
  updateVisit: (visitId: string, updates: Partial<Visit>) => Promise<{ success: boolean, error?: string }>
  cancelVisit: (visitId: string) => Promise<{ success: boolean, error?: string }>
  deleteVisit: (visitId: string) => Promise<{ success: boolean, error?: string }>
  transferVisitsToNextDay: (visitIds: string[], targetDate: string, reason?: string, isPriority?: boolean) => Promise<{ success: boolean, count?: number, message?: string, transferredCount?: number, error?: string }>

  assignDoctor: (queueId: string, doctorId: string) => Promise<{ success: boolean, error?: string }>
  normalizePhone: (phone: string) => string

  // Phase 0P.3 Transitions
  callPatient: (visitId: string) => Promise<boolean>
  startConsultationFlow: (visitId: string) => Promise<boolean>
  saveConsultation: (visitId: string, data: { reasonForVisit: string, clinicalNotes: string, consultationFee?: number, treatmentFee?: number, consultationWaiverReason?: string | null, treatmentWaiverReason?: string | null, auditAmount?: number | null }, isComplete?: boolean, paymentOwner?: 'RECEPTION' | 'DOCTOR') => Promise<{ success: boolean, error?: string }>
  savePrescription: (prescription: Omit<Prescription, 'id'>) => Promise<{ success: boolean, error?: string }>

  // Phase 0P.5
  completeDispensing: (visitId: string, prescriptionId: string, items: { medicineId: string, prescribedQuantity: number, dispensedQuantity: number }[]) => Promise<{ success: boolean, error?: string }>
  recordPayment: (visitId: string, amount: number, method: 'Cash' | 'GPay' | 'Credit Card' | 'Debit Card', notes?: string, isFinalPayment?: boolean, includePreviousPending?: boolean) => Promise<{ success: boolean, error?: string }>
  adjustMedicineStock: (id: string, adjustment: number | { quantity: number, type: 'ADD' | 'SUBTRACT', reason: string }, defaultReason?: string) => Promise<{ success: boolean, error?: string, medicine?: Medicine }>
}

const ClinicContext = createContext<ClinicContextType | null>(null)

export function ClinicProvider({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, currentUser } = useAuth()
  const canReadPayments = Boolean(
    currentUser?.role && ['Head Doctor', 'Receptionist'].includes(currentUser.role)
  )
  
  const [patients, setPatients] = React.useState<Patient[]>([])
  const [appointments, setAppointments] = React.useState<Appointment[]>([])
  const [visits, setVisits] = React.useState<Visit[]>([])
  const [queue, setQueue] = React.useState<QueueEntry[]>([])
  const [consultations, setConsultations] = React.useState<Consultation[]>([])
  const [prescriptions, setPrescriptions] = React.useState<Prescription[]>([])

  React.useEffect(() => {
    if (isAuthenticated) {
      api.get<Patient[]>('/api/patients?limit=all').then(res => setPatients((res as any).data || res)).catch(console.error)
      api.get<Appointment[]>('/api/appointments?limit=all').then(res => setAppointments((res as any).data || res)).catch(console.error)
      api.get<any[]>('/api/visits').then(res => {
        const visitsData = (res as any).data || res;
        setVisits(visitsData)
        
        const allConsultations: Consultation[] = []
        const allPrescriptions: Prescription[] = []
        const allDispensings: Dispensing[] = []
        
        visitsData.forEach((v: any) => {
          if (v.consultation) allConsultations.push(v.consultation)
          if (v.prescription) allPrescriptions.push(v.prescription)
          if (v.dispensing) allDispensings.push(v.dispensing)
        })
        
        setConsultations(allConsultations)
        setPrescriptions(allPrescriptions)
        setDispensings(allDispensings)
      }).catch(console.error)
      api.get<QueueEntry[]>('/api/queue').then(res => setQueue((res as any).data || res)).catch(console.error)
    } else {
      setPatients([])
      setAppointments([])
      setVisits([])
      setQueue([])
      setConsultations([])
      setPrescriptions([])
      setDispensings([])
      setPayments([])
    }
  }, [isAuthenticated])

  const [dispensings, setDispensings] = React.useState<Dispensing[]>([])
  const [payments, setPayments] = React.useState<Payment[]>([])
  
  const [medicines, setMedicines] = React.useState<Medicine[]>([])
  const [staff, setStaff] = React.useState<any[]>([])

  const reloadStaff = React.useCallback(async () => {
    try {
      const res = await api.get<any>('/api/staff?limit=100')
      setStaff(res.data?.data || res.data || res || [])
    } catch (e) {
      console.error('Failed to reload staff in ClinicContext', e)
    }
  }, [])

  const updateStaffAttendance = React.useCallback(async (staffId: string, attendance: string) => {
    // Optimistically update ClinicContext staff state immediately
    setStaff(prev => prev.map(s => s.id === staffId ? { ...s, attendance } : s))
    try {
      await api.put(`/api/staff/${staffId}/attendance`, { attendance })
    } catch (e) {
      console.error('Failed to update staff attendance', e)
      // Revert/refresh on failure
      reloadStaff()
      throw e
    }
  }, [reloadStaff])

  const reloadPatients = React.useCallback(async () => {
    try {
      const res = await api.get<Patient[]>('/api/patients?limit=all')
      setPatients((res as any).data || res || [])
    } catch (e) {
      console.error('Failed to reload patients in ClinicContext', e)
    }
  }, [])

  const reloadInventory = React.useCallback(async () => {
    try {
      const res = await api.get<{ data: Medicine[] }>('/api/inventory?limit=2000')
      setMedicines((res as any).data || res || [])
    } catch (e) {
      console.error('Failed to reload inventory in ClinicContext', e)
    }
  }, [])

  const refreshClinicOperations = React.useCallback(async () => {
    try {
      const [queueRes, visitsRes, staffRes, patientsRes, apptsRes, inventoryRes] = await Promise.all([
        api.get<QueueEntry[]>('/api/queue'),
        api.get<any[]>('/api/visits'),
        api.get<any>('/api/staff?limit=100'),
        api.get<Patient[]>('/api/patients?limit=all'),
        api.get<Appointment[]>('/api/appointments?limit=all'),
        api.get<{ data: Medicine[] }>('/api/inventory?limit=2000')
      ])
      
      const newQueue = (queueRes as any).data || queueRes || []
      const newVisits = (visitsRes as any).data || visitsRes || []
      const newStaff = (staffRes as any).data?.data || (staffRes as any).data || staffRes || []
      const newPatients = (patientsRes as any).data || patientsRes || []
      const newAppointments = (apptsRes as any).data || apptsRes || []
      const newMedicines = (inventoryRes as any).data || inventoryRes || []

      // Merge any embedded patient objects from visits & queue so no patient ever shows 'Unknown'
      const patientMap = new Map<string, Patient>()
      newPatients.forEach((p: Patient) => {
        if (p && p.id) patientMap.set(p.id, p)
      })
      newVisits.forEach((v: any) => {
        if (v?.patient?.id && !patientMap.has(v.patient.id)) {
          patientMap.set(v.patient.id, v.patient)
        }
      })
      newQueue.forEach((q: any) => {
        if (q?.visit?.patient?.id && !patientMap.has(q.visit.patient.id)) {
          patientMap.set(q.visit.patient.id, q.visit.patient)
        }
      })
      const mergedPatients = Array.from(patientMap.values())

      setQueue(newQueue)
      setVisits(newVisits)
      setStaff(newStaff)
      setPatients(mergedPatients)
      setAppointments(newAppointments)
      setMedicines(newMedicines)

      const allConsultations: Consultation[] = []
      const allPrescriptions: Prescription[] = []
      const allDispensings: Dispensing[] = []
      newVisits.forEach((v: any) => {
        if (v.consultation) allConsultations.push(v.consultation)
        if (v.prescription) allPrescriptions.push(v.prescription)
        if (v.dispensing) allDispensings.push(v.dispensing)
      })
      setConsultations(allConsultations)
      setPrescriptions(allPrescriptions)
      setDispensings(allDispensings)
    } catch (e) {
      console.error('Failed to refresh clinic operations in ClinicContext', e)
    }
  }, [])

  const isLiveSyncInFlightRef = React.useRef(false)
  const lastLiveSyncAtRef = React.useRef(0)

  const refreshLiveOperations = React.useCallback(async (force = false) => {
    if (typeof document !== 'undefined' && document.hidden) return
    const now = Date.now()
    if (isLiveSyncInFlightRef.current) return
    if (!force && now - lastLiveSyncAtRef.current < 4000) return

    isLiveSyncInFlightRef.current = true
    lastLiveSyncAtRef.current = now
    try {
      const [queueRes, visitsRes] = await Promise.all([
        api.get<QueueEntry[]>('/api/queue'),
        api.get<any[]>('/api/visits')
      ])

      const newQueue = (queueRes as any).data || queueRes || []
      const newVisits = (visitsRes as any).data || visitsRes || []

      setQueue(newQueue)
      setVisits(newVisits)

      // Merge any embedded patient objects from visits & queue without re-downloading full /api/patients?limit=all
      setPatients(prev => {
        const patientMap = new Map<string, Patient>()
        prev.forEach((p: Patient) => {
          if (p && p.id) patientMap.set(p.id, p)
        })
        let addedOrUpdated = false
        newVisits.forEach((v: any) => {
          if (v?.patient?.id && !patientMap.has(v.patient.id)) {
            patientMap.set(v.patient.id, v.patient)
            addedOrUpdated = true
          }
        })
        newQueue.forEach((q: any) => {
          if (q?.visit?.patient?.id && !patientMap.has(q.visit.patient.id)) {
            patientMap.set(q.visit.patient.id, q.visit.patient)
            addedOrUpdated = true
          }
        })
        return addedOrUpdated ? Array.from(patientMap.values()) : prev
      })

      const allConsultations: Consultation[] = []
      const allPrescriptions: Prescription[] = []
      const allDispensings: Dispensing[] = []
      newVisits.forEach((v: any) => {
        if (v.consultation) allConsultations.push(v.consultation)
        if (v.prescription) allPrescriptions.push(v.prescription)
        if (v.dispensing) allDispensings.push(v.dispensing)
      })
      setConsultations(allConsultations)
      setPrescriptions(allPrescriptions)
      setDispensings(allDispensings)
    } catch (e) {
      console.error('Failed to sync live clinic operations in ClinicContext', e)
    } finally {
      isLiveSyncInFlightRef.current = false
    }
  }, [])

  React.useEffect(() => {
    if (isAuthenticated && currentUser) {
      reloadInventory()
      if (canReadPayments) {
        api.get<Payment[]>('/api/payments?limit=200').then(res => setPayments((res as any).data || res)).catch(console.error)
      } else {
        setPayments([])
      }
      reloadStaff()
    } else {
      setMedicines([])
      setPayments([])
      setStaff([])
    }
  }, [isAuthenticated, currentUser, canReadPayments, reloadStaff, reloadInventory])

  // Lightweight live sync heartbeat (queue + visits only, every 10s when tab is active)
  React.useEffect(() => {
    if (!isAuthenticated) return;

    const intervalTimer = setInterval(() => {
      refreshLiveOperations();
    }, 10000);

    const handleSyncFocus = () => {
      if (!document.hidden) {
        refreshLiveOperations();
      }
    };

    window.addEventListener('focus', handleSyncFocus);
    document.addEventListener('visibilitychange', handleSyncFocus);

    return () => {
      clearInterval(intervalTimer);
      window.removeEventListener('focus', handleSyncFocus);
      document.removeEventListener('visibilitychange', handleSyncFocus);
    };
  }, [isAuthenticated, refreshLiveOperations]);

  // Remove old LocalStorage for migrated domains
  React.useEffect(() => {
    localStorage.removeItem('dc_v2_patients')
    localStorage.removeItem('dc_v2_appointments')
    localStorage.removeItem('dc_v2_visits')
    localStorage.removeItem('dc_v2_queue')
    localStorage.removeItem('dc_v2_consultations')
    localStorage.removeItem('dc_v2_prescriptions')
    localStorage.removeItem('dc_v2_medicines')
    localStorage.removeItem('dc_v2_dispensings')
    localStorage.removeItem('dc_v2_payments')
  }, [])

  const normalizePhone = (phone?: string | null) => {
    if (!phone) return ''
    return phone.replace(/[\s\-\(\)\+]/g, '')
  }

  const addPatient = async (patientData: Omit<Patient, 'id'>) => {
    const res = await api.post<Patient>('/api/patients', patientData)
    const patient = (res as any).data || res;
    setPatients(prev => [...prev, patient])
    return patient
  }

  const updatePatient = async (id: string, updates: Partial<Patient>) => {
    const res = await api.patch<Patient>(`/api/patients/${id}`, updates)
    const patient = (res as any).data || res;
    setPatients(prev => prev.map(p => p.id === id ? patient : p))
  }

  const deletePatient = async (id: string): Promise<{ success: boolean; error?: string }> => {
    try {
      await api.delete(`/api/patients/${id}`)
      setPatients(prev => prev.filter(p => p.id !== id))
      setVisits(prev => prev.filter(v => v.patientId !== id))
      setQueue(prev => prev.filter(q => q.patientId !== id))
      setAppointments(prev => prev.filter(a => a.patientId !== id))
      return { success: true }
    } catch (err: any) {
      return {
        success: false,
        error: err?.response?.data?.error || err?.message || 'Failed to delete patient'
      }
    }
  }

  const addAppointment = async (appointmentData: Omit<Appointment, 'id'>) => {
    const res = await api.post<Appointment>('/api/appointments', appointmentData)
    const appointment = (res as any).data || res;
    setAppointments(prev => [appointment, ...prev])
    return appointment
  }

  const updateAppointment = async (appointmentData: Partial<Appointment>) => {
    const res = await api.patch<Appointment>(`/api/appointments/${appointmentData.id}`, appointmentData)
    const appointment = (res as any).data || res;
    setAppointments(prev => prev.map(a => a.id === appointmentData.id ? appointment : a))
  }

  const confirmAppointmentArrival = async (appointmentId: string, reasonForVisit?: string, visitDate?: string) => {
    // Try to find locally first, but don't fail immediately if not found because 
    // it might have just been created in the same render cycle
    const appointment = appointments.find(a => a.id === appointmentId)
    if (appointment && (appointment.status === 'Cancelled' || appointment.status === 'No Show')) {
      return { success: false, error: 'Cannot confirm arrival for a cancelled or no-show appointment.' }
    }

    // Phase 3.2: Complete the check-in transaction via backend
    const res = await api.post<{ data: { visit: Visit, queueEntry: QueueEntry } }>('/api/visits/check-in', { 
      appointmentId,
      reasonForVisit: reasonForVisit || appointment?.type || appointment?.notes,
      ...(visitDate ? { visitDate } : {})
    })
    
    // Refetch queue and visits to maintain full context, or append directly
    const data = (res as any).data || res;
    // The backend returns the visit object with queueEntry nested inside it
    const visitObj = data;
    const queueEntryObj = visitObj.queueEntry;
    
    setVisits(prev => [visitObj, ...prev])
    if (queueEntryObj) {
      setQueue(prev => [...prev, queueEntryObj])
    }
    
    // Status update is bundled in the backend transaction, update local appt state
    setAppointments(prev => prev.map(a => a.id === appointmentId ? { ...a, status: 'Checked In' } as Appointment : a))
    
    return { success: true, visitId: visitObj.id }
  }

  const startVisit = async (patientId: string, doctorId?: string, isUrgent = false, reasonForVisit?: string, visitDate?: string) => {
    const res = await api.post<Visit & { queueEntry: QueueEntry }>('/api/visits/walk-in', {
      patientId, doctorId, isUrgent, reasonForVisit, ...(visitDate ? { visitDate } : {})
    })
    
    const data = (res as any).data || res;

    const newVisit = { ...data, queueEntry: undefined } // Backend includes queueEntry inside visit response
    const newQueueEntry = data.queueEntry

    setVisits(prev => [newVisit as unknown as Visit, ...prev])
    if (newQueueEntry) {
      setQueue(prev => [...prev, newQueueEntry])
    }

    return { visit: newVisit as unknown as Visit, queueEntry: newQueueEntry as QueueEntry }
  }

  const updateVisit = async (visitId: string, updates: Partial<Visit>) => {
    try {
      const response = await api.patch(`/api/visits/${visitId}`, updates);
      const updatedVisit = (response as any).data || response;
      if (updatedVisit && updatedVisit.id) {
        setVisits(prev => prev.map(v => v.id === visitId ? { ...v, ...updatedVisit } : v));
        return { success: true };
      }
      return { success: false, error: 'Failed to update visit' };
    } catch (err: any) {
      console.error('Failed to update visit:', err);
      return { success: false, error: err.response?.data?.error || err.message || 'Error updating visit' };
    }
  }

  const cancelVisit = async (visitId: string) => {

    try {
      const response = await api.patch(`/api/visits/${visitId}/cancel`);
      const updatedVisit = (response as any).data || response;
      if (updatedVisit && updatedVisit.id) {
        setVisits(prev => prev.map(v => v.id === visitId ? updatedVisit : v));
        if (updatedVisit.queueEntry) {
          setQueue(prev => prev.map(q => q.visitId === visitId ? updatedVisit.queueEntry : q));
        }
        return { success: true };
      }
      return { success: false, error: 'Failed to cancel visit' };
    } catch (err: any) {
      console.error('Failed to cancel visit:', err);
      return { success: false, error: err.response?.data?.error || err.message || 'Error cancelling visit' };
    }
  }

  const deleteVisit = async (visitId: string) => {
    try {
      await api.delete(`/api/visits/${visitId}`);
      setVisits(prev => prev.filter(v => v.id !== visitId));
      setQueue(prev => prev.filter(q => q.visitId !== visitId));
      return { success: true };
    } catch (err: any) {
      console.error('Failed to delete visit:', err);
      return { success: false, error: err.response?.data?.error || err.message || 'Error deleting visit' };
    }
  }

  const transferVisitsToNextDay = async (visitIds: string[], targetDate: string, reason?: string, isPriority = true) => {
    try {
      const res = await api.post<{ success: boolean, message: string, data: any[] }>('/api/visits/transfer', {
        visitIds,
        targetDate,
        reason,
        isPriority
      });

      // Update visits and queue locally
      setVisits(prev => prev.map(v => {
        if (visitIds.includes(v.id)) {
          return {
            ...v,
            status: 'CANCELLED',
            reasonForVisit: `[Transferred to ${targetDate}] ${v.reasonForVisit || ''}`.trim()
          };
        }
        return v;
      }));

      setQueue(prev => prev.map(q => {
        if (visitIds.includes(q.visitId)) {
          return { ...q, status: 'Cancelled' };
        }
        return q;
      }));

      // Directly update appointments state from server response and also fetch latest appointments
      const returnedList = (res as any)?.data || (Array.isArray(res) ? res : []);
      if (Array.isArray(returnedList) && returnedList.length > 0) {
        setAppointments(prev => {
          const newIds = new Set(returnedList.map((a: any) => a.id));
          return [...returnedList, ...prev.filter(a => !newIds.has(a.id))];
        });
      }

      // Proactively re-fetch appointments to ensure 100% sync
      try {
        const freshAppts = await api.get<Appointment[]>('/api/appointments');
        const list = (freshAppts as any).data || freshAppts;
        if (Array.isArray(list)) {
          setAppointments(list);
        }
      } catch (fetchErr) {
        console.warn('Failed to re-fetch appointments after transfer:', fetchErr);
      }

      return { 
        success: true, 
        count: visitIds.length, 
        transferredCount: visitIds.length,
        message: (res as any)?.message || `${visitIds.length} patients successfully transferred to ${targetDate}`
      };
    } catch (err: any) {
      console.error('Failed to transfer visits:', err);
      return { success: false, error: err.response?.data?.error || err.message || 'Error transferring visits' };
    }
  }

  const assignDoctor = async (queueId: string, doctorId: string) => {
    try {
      const res = await api.patch<{ data: { queueEntry: QueueEntry, visit: Visit } }>(`/api/queue/${queueId}/assign`, {
        doctorId
      })
      const data = (res as any).data || res;
      setVisits(prev => prev.map(v => v.id === data.visit.id ? data.visit : v))
      setQueue(prev => prev.map(queueEntry => queueEntry.id === queueId ? data.queueEntry : queueEntry))
      if (data.visit?.consultation) {
        setConsultations(prev => {
          const exists = prev.some(c => c.id === data.visit.consultation.id);
          return exists
            ? prev.map(c => c.id === data.visit.consultation.id ? data.visit.consultation : c)
            : [...prev, data.visit.consultation];
        });
      }
      if (data.visit?.prescription) {
        setPrescriptions(prev => {
          const exists = prev.some(p => p.id === data.visit.prescription.id);
          return exists
            ? prev.map(p => p.id === data.visit.prescription.id ? data.visit.prescription : p)
            : [...prev, data.visit.prescription];
        });
      }
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error?.response?.data?.error || error?.message || 'Failed to assign doctor' }
    }
  }

  // --- Phase 0P.3 Handlers ---
  const callPatient = async (visitId: string) => {
    const q = queue.find(q => q.visitId === visitId)
    if (!q) return false;

    const res = await api.patch<{ data: { queueEntry: QueueEntry, visit: Visit } }>(`/api/queue/${q.id}/transition`, {
      action: 'CALL_PATIENT'
    })
    
    const data = (res as any).data || res;
    setVisits(prev => prev.map(v => v.id === visitId ? data.visit : v))
    setQueue(prev => prev.map(queueEntry => queueEntry.id === q.id ? data.queueEntry : queueEntry))
    return true
  }

  const startConsultationFlow = async (visitId: string) => {
    const q = queue.find(q => q.visitId === visitId)
    if (!q) return false;

    const res = await api.patch<{ data: { queueEntry: QueueEntry, visit: Visit } }>(`/api/queue/${q.id}/transition`, {
      action: 'START_CONSULTATION'
    })
    
    const data = (res as any).data || res;
    setVisits(prev => prev.map(v => v.id === visitId ? data.visit : v))
    setQueue(prev => prev.map(queueEntry => queueEntry.id === q.id ? data.queueEntry : queueEntry))
    return true
  }

  const saveConsultation = async (visitId: string, data: { reasonForVisit: string, clinicalNotes: string, consultationFee?: number, treatmentFee?: number, consultationWaiverReason?: string | null, treatmentWaiverReason?: string | null, auditAmount?: number | null }, isComplete = false, paymentOwner: 'RECEPTION' | 'DOCTOR' = 'RECEPTION') => {
    try {
      if (isComplete) {
        await api.post<{ data: { visit: Visit } }>(`/api/consultations/visit/${visitId}/complete`, { paymentOwner, auditAmount: data.auditAmount })
        
        // Refresh visits data to pull updated consultation/prescription/queue statuses
        const freshVisitsRes = await api.get<{ data: any[] }>('/api/visits')
        const freshVisits = (freshVisitsRes as any).data || freshVisitsRes;
        setVisits(freshVisits)
        
        const allConsultations: Consultation[] = []
        const allPrescriptions: Prescription[] = []
        freshVisits.forEach((v: any) => {
          if (v.consultation) allConsultations.push(v.consultation)
          if (v.prescription) allPrescriptions.push(v.prescription)
        })
        setConsultations(allConsultations)
        setPrescriptions(allPrescriptions)
        
        // Also refresh queue list
        const queueRes = await api.get<{ data: QueueEntry[] }>('/api/queue')
        setQueue((queueRes as any).data || queueRes)
        
        return { success: true }
      } else {
        const existing = consultations.find(c => c.visitId === visitId)
        let savedConsultation;
        if (existing) {
          const res = await api.patch<{ data: Consultation }>(`/api/consultations/${existing.id}`, data)
          savedConsultation = (res as any).data || res;
        } else {
          const res = await api.post<{ data: Consultation }>('/api/consultations', { ...data, visitId })
          savedConsultation = (res as any).data || res;
        }
        
        setConsultations(prev => {
          const idx = prev.findIndex(c => c.id === savedConsultation.id)
          if (idx >= 0) {
            const next = [...prev]
            next[idx] = savedConsultation
            return next
          }
          return [...prev, savedConsultation]
        })

        if (data.reasonForVisit !== undefined || data.consultationFee !== undefined || data.treatmentFee !== undefined || data.auditAmount !== undefined) {
          setVisits(prev => prev.map(v => {
            if (v.id === visitId) {
              const consultationFee = data.consultationFee !== undefined ? data.consultationFee : (v.consultationFee || 0);
              const treatmentFee = data.treatmentFee !== undefined ? data.treatmentFee : (v.treatmentFee || 0);
              const medicineCost = v.medicineCost || 0;
              return {
                ...v,
                ...(data.reasonForVisit !== undefined ? { reasonForVisit: data.reasonForVisit } : {}),
                consultationFee,
                treatmentFee,
                ...(data.auditAmount !== undefined ? { auditAmount: data.auditAmount } : {}),
                amountDue: consultationFee + treatmentFee + medicineCost
              };
            }
            return v;
          }));
        }

        return { success: true }
      }
    } catch (err: any) {
      console.error(err)
      return { success: false, error: err?.response?.data?.error || err?.message || 'Failed to save consultation' }
    }
  }

  const savePrescription = async (prescriptionData: Omit<Prescription, 'id'>) => {
    try {
      const res = await api.post<{ data: Prescription }>('/api/prescriptions', prescriptionData)
      const savedPrescription = (res as any).data || res;
      setPrescriptions(prev => {
        const idx = prev.findIndex(p => p.id === savedPrescription.id)
        if (idx >= 0) {
          const next = [...prev]
          next[idx] = savedPrescription
          return next
        }
        return [...prev, savedPrescription]
      })
      return { success: true }
    } catch (err: any) {
      console.error(err)
      return { success: false, error: err.response?.data?.error || err.message || 'Failed to save prescription' }
    }
  }

  const adjustMedicineStock = async (id: string, adjustment: number | { quantity: number, type: 'ADD' | 'SUBTRACT', reason: string }, defaultReason?: string) => {
    try {
      let payload: { quantity: number, type: 'ADD' | 'SUBTRACT', reason: string };
      if (typeof adjustment === 'number') {
        payload = {
          quantity: Math.abs(adjustment),
          type: adjustment >= 0 ? 'ADD' : 'SUBTRACT',
          reason: defaultReason || (adjustment >= 0 ? 'Manual Stock Addition' : 'Manual Stock Deduction')
        };
      } else {
        payload = adjustment;
      }

      const res = await api.patch<{ medicine: Medicine, movement: any }>(`/api/inventory/${id}/adjust`, payload);
      const updatedMed = (res as any).medicine || (res as any).data?.medicine || (res as unknown as Medicine);
      setMedicines(prev => prev.map(m => m.id === id ? updatedMed : m));
      return { success: true, medicine: updatedMed };
    } catch (err: any) {
      console.error(err);
      return { success: false, error: err.response?.data?.error || err.message || 'Failed to adjust stock' };
    }
  }

  const completeDispensing = async (visitId: string, prescriptionId: string, items: { medicineId: string, prescribedQuantity: number, dispensedQuantity: number }[]) => {
    try {
      const res = await api.post<{ dispensing: Dispensing, visit: Visit }>('/api/dispensings/complete', {
        visitId,
        prescriptionId,
        items
      });
      
      const { dispensing, visit } = res;

      // Refresh data
      setDispensings(prev => [...prev, dispensing]);
      setVisits(prev => prev.map(v => v.id === visitId ? visit : v));
      
      // Also refresh inventory to get updated stock levels after dispensing
      const invRes = await api.get<{ data: Medicine[] }>('/api/inventory');
      setMedicines(invRes.data || (invRes as any));

      return { success: true }
    } catch (err: any) {
      console.error(err);
      const details = err.response?.data?.details ? ` - ${err.response.data.details}` : '';
      return { success: false, error: (err.response?.data?.error || err.message || 'Failed to record payment') + details }
    }
  }

  const recordPayment = async (
    visitId: string,
    amount: number,
    method: 'Cash' | 'GPay' | 'Credit Card' | 'Debit Card',
    notes?: string,
    isFinalPayment?: boolean,
    includePreviousPending?: boolean
  ) => {
    try {
      const res = await api.post<{ payment: Payment, payments?: Payment[], visit: Visit, updatedVisits?: Visit[] }>('/api/payments', {
        visitId,
        amount,
        method,
        notes,
        isFinalPayment,
        ...(includePreviousPending ? { includePreviousPending: true } : {})
      });

      const createdList: Payment[] =
        Array.isArray(res.payments) && res.payments.length > 0
          ? res.payments
          : (res.payment ? [res.payment] : ((res as any).data?.payment ? [(res as any).data.payment] : []));
      const updatedVisitsList: Visit[] =
        Array.isArray(res.updatedVisits) && res.updatedVisits.length > 0
          ? res.updatedVisits
          : (res.visit ? [res.visit] : ((res as any).data?.visit ? [(res as any).data.visit] : []));

      if (createdList.length > 0) {
        setPayments(prev => {
          const existingIds = new Set(prev.map(p => p.id));
          const fresh = createdList.filter(p => p && !existingIds.has(p.id));
          return fresh.length > 0 ? [...prev, ...fresh] : prev;
        });
      }

      if (updatedVisitsList.length > 0) {
        const updatedMap = new Map<string, Visit>(updatedVisitsList.map(v => [v.id, v]));
        setVisits(prev => prev.map(v => updatedMap.get(v.id) || v));
        const updatedPatient = (updatedVisitsList as any[]).find(v => v?.patient)?.patient as Patient | undefined;
        if (updatedPatient?.id) {
          setPatients(prev =>
            prev.map(p =>
              p.id === updatedPatient.id
                ? { ...p, alternatePhone: updatedPatient.alternatePhone ?? p.alternatePhone }
                : p
            )
          );
        }
        setQueue(prev =>
          prev.map(q => {
            const uv = updatedMap.get(q.visitId);
            if (uv && (uv.status === 'COMPLETED' || uv.status === 'READY_FOR_PAYMENT')) {
              return { ...q, status: 'Completed' };
            }
            return q;
          })
        );
      }

      return { success: true }
    } catch (err: any) {
      console.error(err);
      const details = err.response?.data?.details ? ` - ${err.response.data.details}` : '';
      return { success: false, error: (err.response?.data?.error || err.message || 'Failed to record payment') + details }
    }
  }

  return (
    <ClinicContext.Provider value={{
      patients, appointments, visits, queue, consultations, prescriptions, dispensings, payments, medicines,
      staff, reloadPatients, reloadStaff, reloadInventory, refreshClinicOperations, updateStaffAttendance,
      addPatient, updatePatient, deletePatient, addAppointment, updateAppointment, confirmAppointmentArrival, startVisit, updateVisit, cancelVisit, deleteVisit, transferVisitsToNextDay,
        assignDoctor,
        normalizePhone,
        callPatient, startConsultationFlow, saveConsultation, savePrescription, completeDispensing, recordPayment, adjustMedicineStock
    }}>
      {children}
    </ClinicContext.Provider>
  )
}

export function useClinicContext() {
  const context = useContext(ClinicContext)
  if (!context) {
    throw new Error('useClinicContext must be used within a ClinicProvider')
  }
  return context
}
