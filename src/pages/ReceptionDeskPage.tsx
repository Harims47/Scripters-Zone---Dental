import { useState, useMemo, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Users, Receipt, CheckCircle, Search, Calendar, CheckCircle2, Pencil, Eye, Send, CreditCard, Activity, XCircle, Camera, AlertTriangle, ArrowRightLeft, FileText, Tag, Pill } from 'lucide-react';
import { useClinicContext } from '../context/ClinicContext';
import { soundService } from '../lib/soundUtils';
import { api } from '../lib/api';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Checkbox } from '../components/ui/checkbox';
import { Badge } from '../components/ui/badge';
import { DataTable } from '../components/data-table/data-table';
import { DataTableToolbar } from '../components/data-table/data-table-toolbar';
import type { ColumnDef } from '@tanstack/react-table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '../components/ui/dialog';
import { Sheet, SheetContent, SheetTitle } from '../components/ui/sheet';
import { DrawerSection } from '../components/ui/drawer-patterns';
import { CameraCapture } from '../components/ui/camera-capture';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select';
import { toast } from 'react-hot-toast';
import { WhatsAppActionButton } from '../components/communication/WhatsAppActionButton';

import { PaymentMethodSelector } from '../components/payment/payment-components';
import type { PaymentMethod } from '../components/payment/payment-components';
import { HistoricalVisitDetails } from '../components/history/HistoricalVisitDetails';
import { PatientClinicalSummary } from '../components/consultation/consultation-components';
import { PatientAvatar } from '../components/patients/PatientPhotoModal';
import { deriveVisitPaymentStatus, getPaymentStatusBadgeClass } from '../lib/paymentStatus';
import { ReasonForVisitSelector } from '../components/common/ReasonForVisitSelector';
import { API_BASE_URL } from '../lib/api';
import Swal from 'sweetalert2';
import withReactContent from 'sweetalert2-react-content';

const MySwal = withReactContent(Swal);

function isVisitOnDate(v: any, targetDate: string): boolean {
  if (!v || !targetDate) return false;
  if (v.visitDate) {
    const d = new Date(v.visitDate);
    if (!isNaN(d.getTime())) {
      const iso = d.toISOString().split('T')[0];
      const local = d.toLocaleDateString('en-CA');
      return iso === targetDate || local === targetDate;
    }
  }
  if (v.createdAt) {
    const d = new Date(v.createdAt);
    if (!isNaN(d.getTime())) {
      const iso = d.toISOString().split('T')[0];
      const local = d.toLocaleDateString('en-CA');
      if (iso === targetDate || local === targetDate) return true;
    }
  }
  if (v.date && (v.date === targetDate || v.date.startsWith(targetDate))) {
    return true;
  }
  return false;
}

export function ReceptionDeskPage() {
  const { queue, visits, patients, appointments, staff, refreshClinicOperations, startVisit, updateVisit, assignDoctor, addAppointment, addPatient, updatePatient, confirmAppointmentArrival, prescriptions, dispensings, completeDispensing, recordPayment, medicines, payments, cancelVisit, consultations, transferVisitsToNextDay } = useClinicContext();

  const [checkingInApptId, setCheckingInApptId] = useState<string | null>(null);
  const [isAwaitingCheckInOpen, setIsAwaitingCheckInOpen] = useState(false);
  const [awaitingCheckInSearch, setAwaitingCheckInSearch] = useState('');

  // Selected Queue Date (defaults to today)
  const todayDate = new Date();
  const todayStr = todayDate.toLocaleDateString('en-CA');
  const yesterdayDate = new Date();
  yesterdayDate.setDate(yesterdayDate.getDate() - 1);
  const yesterdayStr = yesterdayDate.toLocaleDateString('en-CA');
  const tomorrowDate = new Date();
  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  const tomorrowStr = tomorrowDate.toLocaleDateString('en-CA');

  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState('all');
  const [visitTypeFilter, setVisitTypeFilter] = useState('all');

  // Multi-select for transferring waiting patients
  const [selectedWaitingIds, setSelectedWaitingIds] = useState<string[]>([]);
  const [isTransferDialogOpen, setIsTransferDialogOpen] = useState<boolean>(false);
  const [transferTargetDate, setTransferTargetDate] = useState<string>(tomorrowStr);
  const [transferReason, setTransferReason] = useState<string>('Clinic closing / High waiting time');
  const [isTransferring, setIsTransferring] = useState<boolean>(false);

  // Registration Drawer
  const location = useLocation();
  const navigate = useNavigate();
  const [isRegisterOpen, setIsRegisterOpen] = useState(false);

  useEffect(() => {
    if (location.state && (location.state as any).openRegister) {
      setIsRegisterOpen(true);
      navigate(location.pathname, { replace: true, state: {} });
    }
  }, [location.state, navigate, location.pathname]);

  const [isEditPatientOpen, setIsEditPatientOpen] = useState(false);
  const [editDrawerMode, setEditDrawerMode] = useState<'edit' | 'view'>('edit');
  const [editingPatientId, setEditingPatientId] = useState<string | null>(null);
  const [editingVisitId, setEditingVisitId] = useState<string | null>(null);
  const [isSavingPatientEdit, setIsSavingPatientEdit] = useState(false);
  const [isSubmittingRegister, setIsSubmittingRegister] = useState(false);
  const [isAssigningDoctor, setIsAssigningDoctor] = useState(false);
  const [isDispensing, setIsDispensing] = useState(false);
  const [printingDocKey, setPrintingDocKey] = useState<string | null>(null);


  const [regType, setRegType] = useState<'walk-in' | 'appointment'>('walk-in');
  const [isCameraOpen, setIsCameraOpen] = useState(false);

  const [regData, setRegData] = useState({ name: '', phone: '', alternatePhone: '', age: '', gender: 'Male', address: '', reasonForVisit: '', photoUrl: '' });
  const [apptData, setApptData] = useState({ date: new Date().toISOString().split('T')[0], time: '10:00', type: 'Consultation', notes: '' });

  const [isNewPatient, setIsNewPatient] = useState(false);
  const [selectedExistingPatientId, setSelectedExistingPatientId] = useState('');
  const [patientSearch, setPatientSearch] = useState('');
  const [draftPatientId, setDraftPatientId] = useState<string | null>(null);

  const resetRegistrationForm = () => {
    setRegData({ name: '', phone: '', alternatePhone: '', age: '', gender: 'Male', address: '', reasonForVisit: '', photoUrl: '' });
    setApptData({ date: new Date().toISOString().split('T')[0], time: '10:00', type: 'Consultation', notes: '' });
    setIsNewPatient(false);
    setSelectedExistingPatientId('');
    setPatientSearch('');
    setRegType('walk-in');
    setIsCameraOpen(false);
    setDraftPatientId(null);
  };

  const [duplicatePhoneWarning, setDuplicatePhoneWarning] = useState<{
    name: string;
    phone: string;
  } | null>(null);

  const handleDismissDuplicatePhoneWarning = () => {
    setDuplicatePhoneWarning(null);
    setRegData(prev => ({ ...prev, phone: '' }));
  };

  // Payment States
  const [paymentAmount, setPaymentAmount] = useState<number | ''>('');
  const [paymentReason, setPaymentReason] = useState<string>('');
  const [paymentReasonOther, setPaymentReasonOther] = useState<string>('');
  const [altPhone, setAltPhone] = useState<string>('');
  const [hasPrintedReceipt, setHasPrintedReceipt] = useState<boolean>(false);
  const [pendingPaymentConfirmation, setPendingPaymentConfirmation] = useState<{
    visitId: string;
    amount: number;
    method: 'Cash' | 'GPay' | 'Credit Card' | 'Debit Card';
    finalNotes?: string;
    isPartial: boolean;
    remainingBalance: number;
    reasonText?: string;
    altPhoneText?: string;
  } | null>(null);
  const [isRecordingPayment, setIsRecordingPayment] = useState<boolean>(false);
  const [processTreatmentPlan, setProcessTreatmentPlan] = useState<any | null>(null);

  // Assignment Modal
  const [assignQueueId, setAssignQueueId] = useState<string | null>(null);

  // Process Visit Drawer
  const [processVisitId, setProcessVisitId] = useState<string | null>(null);

  // Completed View Drawer
  const [viewVisitId, setViewVisitId] = useState<string | null>(null);

  // Patient History Dialog
  const [historyPatientId, setHistoryPatientId] = useState<string | null>(null);

  // Modals for Phase 9.1
  const [registrationSuccessData, setRegistrationSuccessData] = useState<{ patientId: string, name: string } | null>(null);
  const [confirmAssignData, setConfirmAssignData] = useState<{ queueId: string, doctorId: string, doctorName: string } | null>(null);

  // Dispensing State
  const [activeItems, setActiveItems] = useState<any[]>([]);

  // Payment State
  const [activeMethod, setActiveMethod] = useState<PaymentMethod>(null);

  // Derive Doctors and their Availability
  const doctors = useMemo(() => {
    return staff.filter(s => ['Head Doctor', 'Duty Doctor'].includes(s.role) && s.status === 'Active');
  }, [staff]);

  const ACTIVE_DOCTOR_QUEUE_STATUSES = new Set(['In Progress', 'With Doctor', 'Transferred']);
  const isDoctorBusyWithEntry = (q: any, docId: string) => {
    if (q.assignedDoctorId !== docId || !ACTIVE_DOCTOR_QUEUE_STATUSES.has(q.status)) return false;
    const v = visits.find(vis => vis.id === q.visitId) || (q as any).visit;
    if (v?.reasonForVisit?.startsWith('[Transferred')) return false;
    if (v && (v.status === 'COMPLETED' || v.status === 'CANCELLED')) return false;
    return true;
  };

  const doctorAvailability = useMemo(() => {
    const availability: Record<string, 'Available' | 'With Patient' | 'Leave'> = {};
    doctors.forEach(doc => {
      if (doc.attendance === 'Leave') {
        availability[doc.id] = 'Leave';
      } else {
        // A doctor is with a patient if they have an active/transferred consultation entry
        const hasActive = queue.some(q => isDoctorBusyWithEntry(q, doc.id));
        availability[doc.id] = hasActive ? 'With Patient' : 'Available';
      }
    });
    return availability;
  }, [doctors, queue, visits]);

  // Active Process Visit, Patient, Doctor derived for Checkout & Billing
  const activeProcessVisit = useMemo(() => visits.find(v => v.id === processVisitId), [visits, processVisitId]);
  const activeProcessPatient = useMemo(() => patients.find(p => p.id === activeProcessVisit?.patientId), [patients, activeProcessVisit]);
  const activeProcessDoctor = useMemo(() => doctors.find(d => d.id === activeProcessVisit?.doctorId), [doctors, activeProcessVisit]);

  // Track if user has manually adjusted payment amount
  const isPaymentManuallyEditedRef = useRef(false);

  // Audio & Doctor State Transition Detection (Feature 2)
  const previousDoctorStateRef = useRef<Record<string, 'Available' | 'With Patient' | 'Leave'> | null>(null);
  const isInitialMountRef = useRef(true);

  // Auto-unlock AudioContext on user interaction within ReceptionDesk
  useEffect(() => {
    const handleUserGesture = () => {
      soundService.unlock();
    };
    window.addEventListener('click', handleUserGesture, { once: true });
    window.addEventListener('keydown', handleUserGesture, { once: true });
    return () => {
      window.removeEventListener('click', handleUserGesture);
      window.removeEventListener('keydown', handleUserGesture);
    };
  }, []);

  // Real-time queue & doctor status sync on Reception Desk
  useEffect(() => {
    // 1. Immediate fetch on mount so Reception Desk never shows stale data
    refreshClinicOperations();

    // 2. Operational polling every 2.5 seconds
    const timer = setInterval(() => {
      refreshClinicOperations();
    }, 2500);

    // 3. Immediately refresh when user switches back to this tab/window
    const handleFocus = () => {
      if (!document.hidden) {
        refreshClinicOperations();
      }
    };
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleFocus);

    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleFocus);
    };
  }, [refreshClinicOperations]);

  // Auto-prefill paymentAmount with current balance when drawer is open
  useEffect(() => {
    if (processVisitId && activeProcessVisit) {
      const visitPayments = payments.filter(p => p.visitId === processVisitId);
      const totalPaid = visitPayments.reduce((sum, p) => sum + p.amount, 0);
      const rawGross = (activeProcessVisit.consultationFee || 0) + (activeProcessVisit.treatmentFee || 0) + (activeProcessVisit.medicineCost || 0);
      const rawCalculatedDue = Math.max(0, rawGross - (activeProcessVisit.discount || 0));
      const rawDue = rawGross > 0 ? rawCalculatedDue : (activeProcessVisit.amountDue || 0);
      const currentBalance = Math.max(0, Math.round(rawDue) - totalPaid);
      if (!isPaymentManuallyEditedRef.current && currentBalance > 0) {
        setPaymentAmount(currentBalance);
      }
    }
  }, [processVisitId, activeProcessVisit, payments]);

  // Doctor status transition tracking
  useEffect(() => {
    // 1. Initial silent load: Record baseline status for all doctors without playing sounds
    if (isInitialMountRef.current) {
      if (Object.keys(doctorAvailability).length > 0) {
        previousDoctorStateRef.current = { ...doctorAvailability };
        isInitialMountRef.current = false;
      }
      return;
    }

    const prevStates = previousDoctorStateRef.current;
    if (!prevStates) {
      previousDoctorStateRef.current = { ...doctorAvailability };
      return;
    }

    let shouldPlayAvailableSound = false;
    let shouldPlayOccupiedSound = false;

    // Compare each doctor's derived status against previous state
    doctors.forEach((doc) => {
      const currentStatus = doctorAvailability[doc.id];
      const prevStatus = prevStates[doc.id];

      // If status changed
      if (prevStatus && currentStatus && prevStatus !== currentStatus) {
        // Transition 1: Available -> With Patient (Doctor became occupied)
        if (prevStatus === 'Available' && currentStatus === 'With Patient') {
          shouldPlayOccupiedSound = true;
        }
        // Transition 2: With Patient -> Available (Doctor became free)
        else if (prevStatus === 'With Patient' && currentStatus === 'Available') {
          shouldPlayAvailableSound = true;
        }
        // Transition 3: Leave -> Available (Doctor returned and became available)
        else if (prevStatus === 'Leave' && currentStatus === 'Available') {
          shouldPlayAvailableSound = true;
        }
      }
    });

    // Trigger sound ONCE per batch of transitions if relevant
    if (shouldPlayAvailableSound) {
      soundService.playDoctorAvailableSound();
    } else if (shouldPlayOccupiedSound) {
      soundService.playDoctorOccupiedSound();
    }

    // Update reference to latest observed state
    previousDoctorStateRef.current = { ...doctorAvailability };
  }, [doctorAvailability, doctors]);

  // Unified Table Data
  const unifiedData = useMemo(() => {
    const isViewingToday = selectedDate === todayStr;

    // Helper map for fast queue lookup
    const queueByVisitId = new Map<string, any>();
    queue.forEach(q => {
      if (q.visitId) queueByVisitId.set(q.visitId, q);
    });

    let data: any[] = [];

    const hasPendingPrescriptionForVisit = (visitId?: string | null, visitObj?: any): boolean => {
      if (!visitId) return false;
      const rx = prescriptions.find(p => p.visitId === visitId) || visitObj?.prescription;
      const hasItems = (rx?.items?.length ?? 0) > 0;
      const hasDisp = dispensings.some(d => d.visitId === visitId) || Boolean(visitObj?.dispensing);
      return hasItems && !hasDisp;
    };

    if (isViewingToday) {
      // 1. Live Queue Entries
      const queueItems = queue.map(q => {
        const v = visits.find(v => v.id === q.visitId);
        const p = patients.find(p => p.id === q.patientId) || 
                  (q as any).visit?.patient || 
                  (v as any)?.patient ||
                  patients.find(p => p.id === v?.patientId);
        const d = doctors.find(doc => doc.id === q.assignedDoctorId) || staff.find(s => s.id === q.assignedDoctorId);
        const isAppointment = v?.appointmentId != null;
        const isNextDayTransfer = Boolean(v?.reasonForVisit?.startsWith('[Transferred'));
        const isDoctorTransfer = !isNextDayTransfer && q.status === 'Transferred';

        const isDoctorHandled = v?.paymentOwner === 'DOCTOR';
        const visitPayments = payments.filter(pay => pay.visitId === v?.id);
        const totalPaid = visitPayments.reduce((sum, pay) => sum + pay.amount, 0);
        const amountDue = v?.amountDue || 0;
        const isCheckedOutPartial =
          v?.status === 'READY_FOR_PAYMENT' &&
          totalPaid > 0 &&
          !hasPendingPrescriptionForVisit(v?.id, v);

        let stage = 'Waiting';
        if (isNextDayTransfer) stage = 'Next Day';
        else if (isDoctorTransfer) stage = 'Transferred';
        else if (v?.status === 'CANCELLED' || q.status === 'Cancelled') stage = 'Cancelled';
        else if (v?.status === 'COMPLETED' || isCheckedOutPartial) stage = 'Completed';
        else if (q.status === 'Waiting') stage = 'Waiting';
        else if (q.status === 'In Progress' || q.status === 'With Doctor' || q.status === 'Called') stage = 'With Doctor';
        else if (q.status === 'Completed') stage = 'Ready at Reception';
        else if (q.status === 'Dispensing' || q.status === 'Payment' || q.status === 'Ready at Reception') stage = 'Ready at Reception';
        else stage = q.status;

        const isReadyOrCompleted =
          stage === 'Ready at Reception' ||
          stage === 'Completed' ||
          v?.status === 'READY_FOR_RECEPTION' ||
          v?.status === 'READY_FOR_PAYMENT';

        const paymentStatus = deriveVisitPaymentStatus({
          amountDue,
          totalPaid,
          isDoctorHandled,
          isReadyOrCompleted,
          isCancelled: stage === 'Cancelled' || v?.status === 'CANCELLED',
        });

        return {
          id: q.id,
          visitId: q.visitId,
          patientId: p?.id || q.patientId,
          patientName: p?.name || (q as any).visit?.patient?.name || (v as any)?.patient?.name || (v as any)?.patientName || 'Unknown',
          patientPhone: p?.phone || (q as any).visit?.patient?.phone || (v as any)?.patient?.phone || '',
          visitType: isAppointment ? 'Appointment' : 'Walk-in',
          token: q.position || '-',
          doctor: d?.name || '-',
          reasonForVisit: v?.reasonForVisit,
          stage,
          paymentStatus,
          rawStatus: isNextDayTransfer ? 'Transferred' : q.status,
          arrivalTime: q.arrivalTime,
          rawVisit: v,
          rawQueue: q,
        };
      });

      // 2. Visits for Today not in active queue (completed, cancelled, or finished)
      const activeVisitIds = new Set(queue.map(q => q.visitId));
      const todayInactiveVisits = visits.filter(v => isVisitOnDate(v, selectedDate) && !activeVisitIds.has(v.id));

      const inactiveItems = todayInactiveVisits.map(v => {
        const p = patients.find(p => p.id === v.patientId) || (v as any)?.patient;
        const d = doctors.find(doc => doc.id === v.doctorId) || staff.find(s => s.id === v.doctorId);
        const isAppointment = v.appointmentId != null;
        const isTransferred = v.reasonForVisit?.startsWith('[Transferred');
        const oldQueueEntry = queueByVisitId.get(v.id);

        const isDoctorHandled = v.paymentOwner === 'DOCTOR';
        const visitPayments = payments.filter(pay => pay.visitId === v.id);
        const totalPaid = visitPayments.reduce((sum, pay) => sum + pay.amount, 0);
        const amountDue = v.amountDue || 0;

        const paymentStatus = deriveVisitPaymentStatus({
          amountDue,
          totalPaid,
          isDoctorHandled,
          isReadyOrCompleted: ['COMPLETED', 'READY_FOR_RECEPTION', 'READY_FOR_PAYMENT', 'PAID'].includes(v.status),
          isCancelled: v.status === 'CANCELLED',
        });

        const isCheckedOutPartial =
          v.status === 'READY_FOR_PAYMENT' &&
          totalPaid > 0 &&
          !hasPendingPrescriptionForVisit(v.id, v);

        let stage = 'Completed';
        if (isTransferred) stage = 'Next Day';
        else if (v.status === 'CANCELLED') stage = 'Cancelled';
        else if (v.status === 'COMPLETED' || isCheckedOutPartial) stage = 'Completed';
        else if (v.status === 'READY_FOR_RECEPTION' || v.status === 'READY_FOR_PAYMENT') stage = 'Ready at Reception';
        else if (v.status === 'WITH_DOCTOR' || (v.status as any) === 'IN_PROGRESS') stage = 'With Doctor';
        else if (v.status === 'WAITING') stage = 'Waiting';

        return {
          id: v.id,
          visitId: v.id,
          patientId: p?.id || v.patientId,
          patientName: p?.name || (v as any)?.patient?.name || (v as any)?.patientName || 'Unknown',
          patientPhone: p?.phone || (v as any)?.patient?.phone || '',
          visitType: isAppointment ? 'Appointment' : 'Walk-in',
          token: oldQueueEntry?.position || '-',
          doctor: d?.name || '-',
          reasonForVisit: v.reasonForVisit,
          stage,
          paymentStatus,
          rawStatus: isTransferred ? 'Transferred' : v.status,
          arrivalTime: oldQueueEntry?.arrivalTime || '-',
          rawVisit: v,
          rawQueue: oldQueueEntry || null,
        };
      });

      // 3. Reception Desk only shows actual visits (no auto-injected appointments)
      data = [...queueItems, ...inactiveItems];
    } else {
      // Viewing Previous Days (selectedDate < todayStr) or Future Days (selectedDate > todayStr)
      // Actual visits that took place / are registered on this date
      const dateVisits = visits.filter(v => isVisitOnDate(v, selectedDate));

      const visitItems = dateVisits.map((v, idx) => {
        const p = patients.find(p => p.id === v.patientId) || (v as any)?.patient;
        const d = doctors.find(doc => doc.id === v.doctorId) || staff.find(s => s.id === v.doctorId);
        const isAppointment = v.appointmentId != null;
        const isTransferred = v.reasonForVisit?.startsWith('[Transferred') || (v.status as any) === 'TRANSFERRED';
        const oldQueueEntry = queueByVisitId.get(v.id);

        const effectiveQueueEntry = oldQueueEntry || (v as any).queueEntry || null;

        const isDoctorHandled = v.paymentOwner === 'DOCTOR';
        const visitPayments = payments.filter(pay => pay.visitId === v.id);
        const totalPaid = visitPayments.reduce((sum, pay) => sum + pay.amount, 0);
        const amountDue = v.amountDue || 0;

        const paymentStatus = deriveVisitPaymentStatus({
          amountDue,
          totalPaid,
          isDoctorHandled,
          isReadyOrCompleted: ['COMPLETED', 'READY_FOR_RECEPTION', 'READY_FOR_PAYMENT', 'PAID'].includes(v.status),
          isCancelled: v.status === 'CANCELLED',
        });

        const isCheckedOutPartial =
          v.status === 'READY_FOR_PAYMENT' &&
          totalPaid > 0 &&
          !hasPendingPrescriptionForVisit(v.id, v);

        let stage = 'Completed';
        if (isTransferred) stage = 'Next Day';
        else if (v.status === 'CANCELLED') stage = 'Cancelled';
        else if ((v.status as any) === 'COMPLETED' || isCheckedOutPartial) stage = 'Completed';
        else if (v.status === 'READY_FOR_RECEPTION' || v.status === 'READY_FOR_PAYMENT') stage = 'Ready at Reception';
        else if (v.status === 'WITH_DOCTOR' || (v.status as any) === 'IN_PROGRESS') stage = 'With Doctor';
        else if (v.status === 'WAITING') stage = 'Waiting';

        const tokenDisplay = effectiveQueueEntry?.position || `${idx + 1}`;
        const arrivalDisplay = effectiveQueueEntry?.arrivalTime ||
          (v.createdAt ? new Date(v.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '-');

        return {
          id: effectiveQueueEntry?.id || v.id,
          visitId: v.id,
          patientId: p?.id || v.patientId,
          patientName: p?.name || (v as any)?.patient?.name || (v as any)?.patientName || 'Unknown',
          patientPhone: p?.phone || (v as any)?.patient?.phone || '',
          visitType: isAppointment ? 'Appointment' : 'Walk-in',
          token: tokenDisplay,
          doctor: d?.name || '-',
          reasonForVisit: v.reasonForVisit,
          stage,
          paymentStatus,
          rawStatus: isTransferred ? 'Transferred' : v.status,
          arrivalTime: arrivalDisplay,
          rawVisit: v,
          rawQueue: effectiveQueueEntry,
        };
      });

      // Reception Desk displays only actual registered visits
      data = visitItems;
    }

    if (stageFilter && stageFilter !== 'all') {
      data = data.filter(d => d.stage.toLowerCase() === stageFilter.toLowerCase());
    }

    if (visitTypeFilter && visitTypeFilter !== 'all') {
      data = data.filter(d => d.visitType.toLowerCase() === visitTypeFilter.toLowerCase());
    }

    if (search) {
      const s = search.toLowerCase();
      data = data.filter(d =>
        d.patientName.toLowerCase().includes(s) ||
        d.patientPhone.includes(s) ||
        d.doctor.toLowerCase().includes(s)
      );
    }

    // Sort by token number descending so recent tokens come first (e.g. 3, 2, 1)
    data.sort((a, b) => {
      const numA = parseInt(String(a.token).replace(/\D/g, ''), 10);
      const numB = parseInt(String(b.token).replace(/\D/g, ''), 10);
      if (!isNaN(numA) && !isNaN(numB) && numA !== numB) {
        return numB - numA;
      }
      const timeA = new Date(a.rawVisit?.createdAt || a.rawQueue?.createdAt || 0).getTime();
      const timeB = new Date(b.rawVisit?.createdAt || b.rawQueue?.createdAt || 0).getTime();
      if (timeA && timeB && timeA !== timeB) {
        return timeB - timeA;
      }
      return 0;
    });

    return data;
  }, [queue, visits, patients, doctors, staff, payments, prescriptions, dispensings, search, stageFilter, visitTypeFilter, selectedDate, todayStr]);

  // Scheduled appointments for selected date (today or past date) awaiting Check-In to receive a token
  const todayPendingAppointments = useMemo(() => {
    if (selectedDate > todayStr) return [];
    const linkedVisitApptIds = new Set(visits.map(v => v.appointmentId).filter(Boolean));
    return appointments
      .filter((a: any) => {
        const cleanDate = String(a.date || '').split('T')[0].split(' ')[0];
        return (
          a.source !== 'CLINICAL_SITTING' &&
          cleanDate === selectedDate &&
          a.status === 'Scheduled' &&
          !linkedVisitApptIds.has(a.id)
        );
      })
      .sort((a: any, b: any) => String(a.time || '').localeCompare(String(b.time || '')));
  }, [appointments, visits, selectedDate, todayStr]);

  const filteredPendingAppointments = useMemo(() => {
    const q = awaitingCheckInSearch.trim().toLowerCase();
    if (!q) return todayPendingAppointments;
    return todayPendingAppointments.filter((a: any) => {
      const name = String(a.patientName || '').toLowerCase();
      const phone = String(a.patientPhone || '').toLowerCase();
      const type = String(a.type || '').toLowerCase();
      return name.includes(q) || phone.includes(q) || type.includes(q);
    });
  }, [todayPendingAppointments, awaitingCheckInSearch]);

  const handleQuickCheckInAppointment = async (appt: any) => {
    try {
      setCheckingInApptId(appt.id);
      const res = await confirmAppointmentArrival(
        appt.id,
        appt.type || appt.notes,
        selectedDate <= todayStr ? selectedDate : undefined
      );
      if (res.success) {
        await refreshClinicOperations();
        toast.success(`${appt.patientName || 'Patient'} checked in and token issued!`);
      } else {
        toast.error(res.error || 'Failed to check in appointment');
      }
    } catch (err: any) {
      toast.error(err?.message || 'Failed to check in appointment');
    } finally {
      setCheckingInApptId(null);
    }
  };

  const columns: ColumnDef<any>[] = [
    {
      id: 'select',
      header: () => {
        const waitingPatients = unifiedData.filter(d => d.stage === 'Waiting');
        const isAllSelected = waitingPatients.length > 0 && waitingPatients.every(d => selectedWaitingIds.includes(d.visitId));
        const isSomeSelected = waitingPatients.some(d => selectedWaitingIds.includes(d.visitId));

        if (selectedDate !== todayStr) return null;

        return (
          <div className="flex justify-center items-center">
            <Checkbox
              checked={isAllSelected ? true : isSomeSelected ? 'indeterminate' : false}
              disabled={waitingPatients.length === 0}
              onCheckedChange={(checked) => {
                if (checked) {
                  setSelectedWaitingIds(waitingPatients.map(d => d.visitId));
                } else {
                  setSelectedWaitingIds([]);
                }
              }}
              aria-label="Select all waiting patients"
              title="Select all waiting patients to transfer"
            />
          </div>
        );
      },
      cell: ({ row }) => {
        const isWaiting = row.original.stage === 'Waiting';
        const visitId = row.original.visitId;

        if (selectedDate !== todayStr || !visitId) return null;

        return (
          <div className="flex justify-center items-center p-1 -m-1 min-h-[32px] min-w-[32px] cursor-pointer">
            <Checkbox
              className="h-4 w-4 data-[state=checked]:bg-teal-600 cursor-pointer"
              checked={selectedWaitingIds.includes(visitId)}
              disabled={!isWaiting}
              onCheckedChange={(checked) => {
                if (checked) {
                  setSelectedWaitingIds(prev => [...prev, visitId]);
                } else {
                  setSelectedWaitingIds(prev => prev.filter(id => id !== visitId));
                }
              }}
              aria-label={`Select patient ${row.original.patientName}`}
              title={isWaiting ? "Select to transfer to next day" : "Only waiting patients can be transferred"}
            />
          </div>
        );
      }
    },
    {
      accessorKey: 'token',
      header: () => <div className="text-center font-semibold text-slate-600">Token No.</div>,
      cell: ({ row }) => (
        <div className="text-center">
          <span className="font-semibold text-slate-700 bg-slate-100 px-2 py-1 rounded-md">
            #{row.original.token}
          </span>
        </div>
      )
    },
    {
      accessorKey: 'patientName',
      header: () => <div className="text-center font-semibold text-slate-600">Patient Name</div>,
      cell: ({ row }) => (
        <div className="flex justify-center">
          <div
            className="font-medium text-slate-900 truncate max-w-[150px] text-center"
            title={row.original.patientName}
          >
            {row.original.patientName}
          </div>
        </div>
      )
    },
    {
      accessorKey: 'doctor',
      header: () => <div className="text-center font-semibold text-slate-600">Doctor Name</div>,
      cell: ({ row }) => (
        <div className="flex justify-center">
          <div
            className="text-slate-600 truncate max-w-[120px] text-center"
            title={row.original.doctor === '-' ? '' : row.original.doctor}
          >
            {row.original.doctor === '-' ? '—' : row.original.doctor}
          </div>
        </div>
      )
    },
    {
      accessorKey: 'paymentStatus',
      header: () => <div className="text-center font-semibold text-slate-600">Payment Status</div>,
      cell: ({ row }) => {
        const s = row.original.paymentStatus;
        let badge = <span className="text-slate-400">—</span>;
        if (s === 'Handled by Doctor') badge = <Badge className={getPaymentStatusBadgeClass(s)}>Payment Not Required</Badge>;
        else if (s && s !== '—') badge = <Badge className={getPaymentStatusBadgeClass(s)}>{s}</Badge>;

        return <div className="text-center">{badge}</div>;
      }
    },
    {
      accessorKey: 'stage',
      header: () => <div className="text-center font-semibold text-slate-600">Status</div>,
      cell: ({ row }) => {
        const s = row.original.stage;
        let badge = <Badge variant="outline" className="whitespace-nowrap">{s}</Badge>;
        if (s === 'Waiting') badge = <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100 whitespace-nowrap">🟡 Waiting</Badge>;
        else if (s === 'With Doctor') badge = <Badge className="bg-blue-100 text-blue-800 hover:bg-blue-100 whitespace-nowrap">🔵 With Doctor</Badge>;
        else if (s === 'Next Day') badge = <Badge className="bg-purple-100 text-purple-800 border-purple-200 hover:bg-purple-100 whitespace-nowrap">📅 Next Day</Badge>;
        else if (s === 'Transferred') badge = <Badge className="bg-indigo-100 text-indigo-800 border-indigo-200 hover:bg-indigo-100 whitespace-nowrap">🔄 Transferred</Badge>;
        else if (s === 'Ready at Reception') badge = <Badge className="bg-emerald-100 text-emerald-800 hover:bg-emerald-100 whitespace-nowrap">🟢 Ready at Reception</Badge>;
        else if (s === 'Completed') badge = <Badge className="bg-slate-100 text-slate-800 hover:bg-slate-100 whitespace-nowrap">✅ Completed</Badge>;
        else if (s === 'Cancelled') badge = <Badge className="bg-slate-100 text-slate-500 hover:bg-slate-100 whitespace-nowrap">🚫 Cancelled</Badge>;

        return <div className="text-center">{badge}</div>;
      }
    },
    {
      id: 'actions',
      header: () => <div className="text-center font-semibold text-slate-600">Action</div>,
      cell: ({ row }) => {
        const stage = row.original.stage;
        const isCancelledOrCompleted = stage === 'Cancelled' || stage === 'Completed' || stage === 'Next Day';
        const isWaiting = stage === 'Waiting';
        const isReadyForReception = stage === 'Ready at Reception';

        return (
          <div className="flex items-center justify-center gap-2">
            {/* Edit Patient */}
            <Button
              size="icon"
              variant="ghost"
              className="w-8 h-8 text-teal-600 hover:bg-teal-50"
              title="Edit Patient"
              onClick={(e) => {
                e.preventDefault(); e.stopPropagation();
                const patient = patients.find(p => p.id === row.original.patientId);
                if (patient) {
                  setEditingPatientId(patient.id);
                  setEditingVisitId(row.original.visitId || null);
                  setRegData({
                    name: patient.name,
                    phone: patient.phone || '',
                    alternatePhone: (patient as any).alternatePhone || '',
                    age: patient.age != null && patient.age > 0 ? patient.age.toString() : '',
                    gender: patient.gender || 'Male',
                    address: patient.address || '',
                    reasonForVisit: row.original.reasonForVisit || row.original.rawVisit?.reasonForVisit || 'General Checkup',
                    photoUrl: patient.photoUrl || ''
                  });
                  setEditDrawerMode('edit');
                  setIsEditPatientOpen(true);
                }
              }}
            >
              <Pencil className="w-4 h-4" />
            </Button>

            {/* View Patient Details */}
            <Button
              size="icon"
              variant="ghost"
              className="w-8 h-8 text-blue-600 hover:bg-blue-50"
              title="View Patient Details"
              onClick={(e) => {
                e.preventDefault(); e.stopPropagation();
                const patient = patients.find(p => p.id === row.original.patientId);
                if (patient) {
                  setEditingPatientId(patient.id);
                  setEditingVisitId(row.original.visitId || null);
                  setRegData({
                    name: patient.name,
                    phone: patient.phone || '',
                    alternatePhone: (patient as any).alternatePhone || '',
                    age: patient.age != null && patient.age > 0 ? patient.age.toString() : '',
                    gender: patient.gender || 'Male',
                    address: patient.address || '',
                    reasonForVisit: row.original.reasonForVisit || row.original.rawVisit?.reasonForVisit || 'General Checkup',
                    photoUrl: patient.photoUrl || ''
                  });
                  setEditDrawerMode('view');
                  setIsEditPatientOpen(true);
                }
              }}
            >
              <Eye className="w-4 h-4" />
            </Button>

            {/* Send to Doctor (Share) */}
            <Button
              size="icon"
              variant="ghost"
              className={`w-8 h-8 text-indigo-600 ${isWaiting ? 'hover:bg-indigo-50 cursor-pointer' : 'cursor-not-allowed opacity-75 hover:bg-transparent'}`}
              title={isWaiting ? "Send to Doctor" : "Cannot send to doctor at this stage"}
              onClick={(e) => {
                e.preventDefault(); e.stopPropagation();
                if (isWaiting) setAssignQueueId(row.original.id);
              }}
            >
              <Send className="w-4 h-4" />
            </Button>

            {/* Process Visit / View Billing & Receipt / Dispensing */}
            {(() => {
              const canProcess = isReadyForReception || stage === 'Completed';
              return (
                <Button
                  size="icon"
                  variant="ghost"
                  className={`w-8 h-8 text-emerald-600 ${canProcess ? 'hover:bg-emerald-50 cursor-pointer' : 'cursor-not-allowed opacity-75 hover:bg-transparent'}`}
                  title={isReadyForReception ? "Process Visit" : stage === 'Completed' ? "View Billing & Receipt" : "Not ready for this stage"}
                  onClick={(e) => {
                    e.preventDefault(); e.stopPropagation();
                    if (canProcess) handleOpenProcess(row.original);
                  }}
                >
                  <CreditCard className="w-4 h-4" />
                </Button>
              );
            })()}

            {/* Cancel Visit */}
            {(() => {
              const canCancel = !(isCancelledOrCompleted || row.original.doctor !== '-');
              return (
                <Button
                  size="icon"
                  variant="ghost"
                  className={`w-8 h-8 text-rose-600 ${canCancel ? 'hover:bg-rose-50 cursor-pointer' : 'cursor-not-allowed opacity-75 hover:bg-transparent'}`}
                  title={canCancel ? "Cancel Visit" : isCancelledOrCompleted ? "Visit is already finished" : "Cannot cancel once doctor is assigned"}
                  onClick={(e) => {
                    e.preventDefault(); e.stopPropagation();
                    if (canCancel) handleCancelVisit(row.original.visitId);
                  }}
                >
                  <XCircle className="w-4 h-4" />
                </Button>
              );
            })()}
          </div>
        );
      }
    }
  ];

  const handleCancelVisit = async (visitId: string) => {
    const result = await MySwal.fire({
      title: 'Cancel this visit?',
      text: "This will cancel the patient's current visit. Patient history and records will be preserved.",
      icon: 'warning',
      showCancelButton: true,
      confirmButtonText: 'Cancel Visit',
      cancelButtonText: 'Keep Visit',
      confirmButtonColor: '#e11d48', // rose-600
      cancelButtonColor: '#94a3b8', // slate-400
      customClass: {
        popup: 'rounded-2xl',
        confirmButton: 'rounded-lg font-semibold px-6 py-2',
        cancelButton: 'rounded-lg font-semibold px-6 py-2'
      }
    });

    if (result.isConfirmed) {
      const res = await cancelVisit(visitId);
      if (res.success) {
        MySwal.fire({
          title: 'Cancelled',
          text: 'The visit has been successfully cancelled.',
          icon: 'success',
          confirmButtonColor: '#0d9488',
          customClass: { popup: 'rounded-2xl', confirmButton: 'rounded-lg font-semibold px-8 py-2' }
        });
      } else {
        MySwal.fire('Error', res.error || 'Failed to cancel the visit', 'error');
      }
    }
  };

  const handleRegister = async () => {
    let finalPatientId = selectedExistingPatientId || draftPatientId;

    // 1. Upfront Patient Validation (if new patient and not yet created)
    if (isNewPatient && !draftPatientId) {
      if (!regData.name || !regData.name.trim()) {
        toast.error("Name is required");
        return;
      }

      const cleanPhone = regData.phone ? regData.phone.replace(/\D/g, '') : '';
      if (!cleanPhone || cleanPhone.length !== 10) {
        toast.error("Valid 10-digit Phone Number is required");
        return;
      }

      const parsedAge = parseInt(regData.age as string, 10);
      if (!regData.age || isNaN(parsedAge) || parsedAge <= 0) {
        toast.error("Age is mandatory and must be greater than 0");
        return;
      }

      const normPhone = cleanPhone.slice(-10);
      const existing = patients.find(p => p.phone && p.phone.replace(/\D/g, '').slice(-10) === normPhone);
      if (existing) {
        setDuplicatePhoneWarning({ name: existing.name, phone: existing.phone });
        return;
      }
    }

    // 2. Upfront Appointment Validation (BEFORE creating patient!)
    if (regType === 'appointment') {
      if (!apptData.date || !apptData.date.trim()) {
        toast.error("Appointment date is required");
        return;
      }
      if (!apptData.time || !apptData.time.trim()) {
        toast.error("Appointment time is required");
        return;
      }
    }

    // 3. Register Patient & Create Visit/Appointment
    try {
      setIsSubmittingRegister(true);
      if (isNewPatient && !draftPatientId) {
        const cleanPhone = regData.phone.replace(/\D/g, '');
        const cleanAltPhone = regData.alternatePhone ? regData.alternatePhone.replace(/\D/g, '') : '';
        const parsedAge = parseInt(regData.age as string, 10);
        try {
          const newPatient = await addPatient({
            name: regData.name.trim(),
            phone: cleanPhone,
            alternatePhone: cleanAltPhone || null,
            age: parsedAge,
            gender: regData.gender as any,
            status: 'Active',
            address: (regData as any).address || '',
            photoUrl: (regData as any).photoUrl || ''
          });
          finalPatientId = newPatient.id;
          setDraftPatientId(newPatient.id);
        } catch (err: any) {
          const msg = err.response?.data?.details?.[0]?.message || err.response?.data?.error || "Failed to register patient";
          toast.error(msg);
          return;
        }
      }

      if (!finalPatientId) {
        toast.error("Please select or register a patient.");
        return;
      }

      let patientDetails = patients.find(p => p.id === finalPatientId);
      if (!patientDetails && isNewPatient) {
        patientDetails = { name: regData.name, phone: regData.phone } as any;
      }

      const showSuccessModal = (title: string, subtext: string) => {
        MySwal.fire({
          title: `<span class="text-2xl font-bold text-slate-800">${title}</span>`,
          html: `
            <div class="text-left bg-slate-50 p-4 rounded-xl border border-slate-100 mt-2">
              <div class="grid grid-cols-3 gap-2 text-sm">
                <div class="text-slate-500 font-medium">Patient</div>
                <div class="col-span-2 font-semibold text-slate-900">${patientDetails?.name || 'N/A'}</div>
                <div class="text-slate-500 font-medium">Phone</div>
                <div class="col-span-2 font-mono text-slate-700">${patientDetails?.phone || 'N/A'}</div>
              </div>
              <div class="mt-4 pt-3 border-t border-slate-200 text-teal-600 font-medium text-center text-sm">
                ${subtext}
              </div>
            </div>
          `,
          icon: 'success',
          confirmButtonText: 'OK',
          confirmButtonColor: '#0d9488',
          customClass: {
            popup: 'rounded-2xl',
            confirmButton: 'rounded-lg font-semibold px-8 py-2'
          }
        });
      };

      if (regType === 'walk-in') {
        const targetVisitDate = selectedDate <= todayStr ? selectedDate : undefined;
        await startVisit(finalPatientId, undefined, false, regData.reasonForVisit || 'General Consultation', targetVisitDate);
        await refreshClinicOperations();
        const dateSuffix = selectedDate < todayStr ? ` for ${selectedDate}` : '';
        showSuccessModal(
          'Registration Complete',
          isNewPatient ? `Patient registered and added to Waiting list${dateSuffix}` : `Walk-in added to Waiting list${dateSuffix}`
        );
        setIsRegisterOpen(false);
        resetRegistrationForm();
      } else {
        await addAppointment({
          patientId: finalPatientId,
          date: apptData.date,
          time: apptData.time,
          type: apptData.type || 'Consultation',
          status: 'Scheduled',
          notes: apptData.notes
        });

        await refreshClinicOperations();
        showSuccessModal(
          'Appointment Booked',
          isNewPatient ? "Patient registered and appointment created." : "Appointment scheduled successfully."
        );

        setIsRegisterOpen(false);
        resetRegistrationForm();
      }
    } catch (err: any) {
      const defaultMsg = regType === 'appointment' ? "Failed to create appointment" : "Failed to start walk-in visit";
      const msg = err.response?.data?.details?.[0]?.message || err.response?.data?.error || defaultMsg;
      toast.error(msg);
    } finally {
      setIsSubmittingRegister(false);
    }
  };

  const handleAssignDoctor = async () => {
    if (!confirmAssignData || isAssigningDoctor) return;
    setIsAssigningDoctor(true);
    try {
      const { queueId, doctorId } = confirmAssignData;
      const result = await assignDoctor(queueId, doctorId);
      if (result.success) {
        const targetQ = queue.find(q => q.id === queueId);
        const doc = staff.find(d => d.id === doctorId);
        const patient = patients.find(p => p.id === targetQ?.patientId);

        MySwal.fire({
          title: `<span class="text-2xl font-bold text-slate-800">Doctor Assigned</span>`,
          html: `
            <div class="text-left bg-slate-50 p-4 rounded-xl border border-slate-100 mt-2">
              <div class="grid grid-cols-3 gap-2 text-sm">
                <div class="text-slate-500 font-medium">Patient</div>
                <div class="col-span-2 font-semibold text-slate-900">${patient?.name || 'N/A'}</div>
                <div class="text-slate-500 font-medium">Doctor</div>
                <div class="col-span-2 font-semibold text-slate-900">${doc?.name || 'N/A'}</div>
              </div>
              <div class="mt-4 pt-3 border-t border-slate-200 text-teal-600 font-medium text-center text-sm">
                Patient sent to doctor's queue.
              </div>
            </div>
          `,
          icon: 'success',
          confirmButtonText: 'OK',
          confirmButtonColor: '#0d9488',
          customClass: {
            popup: 'rounded-2xl',
            confirmButton: 'rounded-lg font-semibold px-8 py-2'
          }
        });

        await refreshClinicOperations();
        setAssignQueueId(null);
        setConfirmAssignData(null);
      } else {
        toast.error(result.error || 'Failed to assign doctor');
      }
    } finally {
      setIsAssigningDoctor(false);
    }
  };

  const handleOpenProcess = (row: any) => {
    const rx = prescriptions.find(r => r.visitId === row.visitId && r.status === 'Finalized');
    const disp = dispensings.find(d => d.visitId === row.visitId);

    if (rx) {
      const items = rx.items.map((ri, idx) => {
        const med = medicines.find(m => m.id === ri.medicineId);
        const dItem = disp?.items.find(di => di.medicineId === ri.medicineId);
        const availableStock = med?.currentStock || 0;
        const initialDispensed = dItem !== undefined ? dItem.dispensedQuantity : ri.quantity;
        const isDispensed = dItem !== undefined ? dItem.dispensedQuantity > 0 : true;

        return {
          id: `i${idx}`,
          medicineId: ri.medicineId,
          name: med?.name || 'Unknown',
          strength: med?.unit || '',
          categoryId: med?.categoryId || 'cat1',
          prescribedQty: ri.quantity,
          isDispensed: isDispensed,
          dispensedQty: isDispensed ? initialDispensed : 0,
          availableStock,
          unitPrice: med?.unitPrice || 0
        };
      });
      setActiveItems(items);
    } else {
      setActiveItems([]);
    }

    const v = visits.find(vis => vis.id === row.visitId);
    const visitPayments = payments.filter(p => p.visitId === row.visitId);
    const totalPaid = visitPayments.reduce((sum, p) => sum + p.amount, 0);
    const rawGross = (v?.consultationFee || 0) + (v?.treatmentFee || 0) + (v?.medicineCost || 0);
    const calculatedDue = Math.max(0, rawGross - (v?.discount || 0));
    const rawDue = rawGross > 0 ? calculatedDue : (v?.amountDue || 0);
    const initialBalance = Math.max(0, Math.round(rawDue) - totalPaid);

    isPaymentManuallyEditedRef.current = false;
    setActiveMethod(null);
    setPaymentAmount(initialBalance > 0 ? initialBalance : '');
    setPaymentReason('');
    setPaymentReasonOther('');
    setAltPhone('');
    setHasPrintedReceipt(false);
    setProcessTreatmentPlan(null);
    setProcessVisitId(row.visitId);

    const pId = row.patientId || v?.patientId;
    if (pId) {
      api.get<any>(`/api/patients/${pId}/treatment-plan`)
        .then(res => setProcessTreatmentPlan(res))
        .catch(() => setProcessTreatmentPlan(null));
    }
  };

  const handleCompleteDispensing = async () => {
    if (!processVisitId) return;
    const rx = prescriptions.find(r => r.visitId === processVisitId && r.status === 'Finalized');
    if (!rx) return;

    // Validate quantities for all items
    for (const item of activeItems) {
      if (item.isDispensed) {
        if (!item.dispensedQty || item.dispensedQty < 1) {
          toast.error(`Please enter a valid quantity (at least 1) for ${item.name} or uncheck Dispense.`);
          return;
        }
        if (item.dispensedQty > item.prescribedQty) {
          toast.error(`Dispense quantity for ${item.name} cannot exceed prescribed quantity (${item.prescribedQty}).`);
          return;
        }
        if (item.dispensedQty > item.availableStock) {
          toast.error(`Insufficient stock for ${item.name}. Available: ${item.availableStock}, Requested: ${item.dispensedQty}.`);
          return;
        }
      }
    }

    const mappedItems = activeItems.map(ai => ({
      medicineId: ai.medicineId,
      prescribedQuantity: ai.prescribedQty,
      dispensedQuantity: ai.isDispensed ? Number(ai.dispensedQty) : 0
    }));

    if (isDispensing) return;
    setIsDispensing(true);
    try {
      const result = await completeDispensing(processVisitId, rx.id, mappedItems);
      if (result.success) {
        toast.success('Dispensing completed');
        const newMedCost = mappedItems.reduce((sum, item) => {
          const med = medicines.find(m => m.id === item.medicineId);
          return sum + (item.dispensedQuantity * (med?.unitPrice || 0));
        }, 0);
        const visitPayments = payments.filter(p => p.visitId === processVisitId);
        const totalPaid = visitPayments.reduce((sum, p) => sum + p.amount, 0);
        const newDue = Math.round((activeProcessVisit?.consultationFee || 0) + (activeProcessVisit?.treatmentFee || 0) + newMedCost);
        const newBalance = Math.max(0, newDue - totalPaid);
        isPaymentManuallyEditedRef.current = false;
        if (newBalance > 0) {
          setPaymentAmount(newBalance);
        }
      } else {
        toast.error(result.error || 'Failed to complete dispensing');
      }
    } finally {
      setIsDispensing(false);
    }
  };

  const handleMarkAsPaid = async () => {
    if (activeProcessVisit?.paymentOwner === 'DOCTOR') {
      toast.error('Payment for this visit is handled by Doctor');
      return;
    }
    if (!processVisitId || !activeMethod) {
      toast.error('Please select a payment method');
      return;
    }
    const amt = Number(paymentAmount);
    if (!amt || amt <= 0) {
      toast.error('Please enter a valid payment amount');
      return;
    }

    const visitPayments = payments.filter(p => p.visitId === processVisitId);
    const totalPaid = visitPayments.reduce((sum, p) => sum + p.amount, 0);
    const rawGross = (activeProcessVisit?.consultationFee || 0) + (activeProcessVisit?.treatmentFee || 0) + (activeProcessVisit?.medicineCost || 0);
    const calculatedDue = Math.max(0, rawGross - (activeProcessVisit?.discount || 0));
    const rawDue = rawGross > 0 ? calculatedDue : (activeProcessVisit?.amountDue || 0);
    const amountDue = Math.round(rawDue);
    const balance = Math.max(0, amountDue - totalPaid);

    if (amt > balance) {
      toast.error(`Payment amount cannot exceed remaining balance (₹${balance})`);
      return;
    }

    const isPartial = amt < balance;
    let finalNotes: string | undefined;

    if (isPartial) {
      if (!paymentReason) {
        toast.error('A reason is required when leaving a balance.');
        return;
      }
      if (paymentReason === 'Other' && !paymentReasonOther.trim()) {
        toast.error('Please specify the reason for partial payment.');
        return;
      }
      if (!altPhone.trim()) {
        toast.error('Please provide an alternative phone number for partial payment.');
        return;
      }
      if (altPhone.trim().length !== 10) {
        toast.error('Please enter a valid 10-digit alternative phone number.');
        return;
      }

      const reasonText = paymentReason === 'Other' ? `Other: ${paymentReasonOther.trim()}` : paymentReason;
      finalNotes = `${reasonText} | Alt Phone: ${altPhone.trim()}`;
    }

    // Set pending confirmation modal state (clean React dialog, no DOM/portal or SweetAlert backdrop issues)
    setPendingPaymentConfirmation({
      visitId: processVisitId,
      amount: amt,
      method: activeMethod as 'Cash' | 'GPay' | 'Credit Card' | 'Debit Card',
      finalNotes,
      isPartial,
      remainingBalance: balance - amt,
      reasonText: paymentReason === 'Other' ? paymentReasonOther.trim() : paymentReason,
      altPhoneText: altPhone.trim()
    });
  };

  const handleConfirmPayment = async () => {
    if (!pendingPaymentConfirmation || isRecordingPayment) return;
    setIsRecordingPayment(true);

    try {
      const { visitId, amount, method, finalNotes } = pendingPaymentConfirmation;
      const result = await recordPayment(visitId, amount, method, finalNotes);
      if (result.success) {
        toast.success(`Payment of ₹${amount} via ${method} recorded successfully!`, { duration: 4000 });
        setPendingPaymentConfirmation(null);
        isPaymentManuallyEditedRef.current = false;
        setPaymentAmount(''); // Reset for next payment if balance remains
        setPaymentReason('');
        setPaymentReasonOther('');
        setAltPhone('');
        setActiveMethod(null);
      } else {
        toast.error(result.error || 'Failed to record payment');
      }
    } catch (err) {
      console.error(err);
      toast.error('Unexpected error while recording payment');
    } finally {
      setIsRecordingPayment(false);
    }
  };

  const handlePrintDocument = async (type: 'prescription' | 'receipt' | 'invoice', paymentId?: string) => {
    const key = paymentId ? `${type}:${paymentId}` : type;
    setPrintingDocKey(key);
    try {
      const docUrl = paymentId
        ? `${API_BASE_URL}/api/documents/${type}/${processVisitId}?paymentId=${encodeURIComponent(paymentId)}`
        : `${API_BASE_URL}/api/documents/${type}/${processVisitId}`;
      const response = await fetch(docUrl, {
        method: 'GET',
        credentials: 'include'
      });
      if (!response.ok) {
        const errData = await response.json().catch(() => ({}));
        throw new Error(errData.error || `Failed to print ${type}`);
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      window.open(url, '_blank');
      setTimeout(() => window.URL.revokeObjectURL(url), 1000);

      if (type === 'receipt') {
        setHasPrintedReceipt(true);
        toast.success('Receipt generated! You can now click Done to complete checkout.');
      } else if (type === 'invoice') {
        toast.success('Tax invoice generated successfully.');
      } else if (type === 'prescription') {
        toast.success('Prescription generated successfully.');
      }
    } catch (err: any) {
      console.error(err);
      toast.error(err.message || `Failed to load ${type} document.`);
    } finally {
      setPrintingDocKey(null);
    }
  };

  const handleCloseProcessVisit = () => {
    setProcessVisitId(null);
    isPaymentManuallyEditedRef.current = false;
    setPaymentAmount('');
    setActiveMethod(null);
  };

  return (
    <div className="flex-1 bg-slate-50/50 flex flex-col min-w-0 w-full">
      <div className="h-auto py-2.5 sm:py-3 shrink-0 px-4 sm:px-6 lg:px-8 flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-200/80 bg-white/60 backdrop-blur-xs">
        {/* Left: Title & Subtitle */}
        <div className="min-w-0 shrink">
          <div className="flex items-center gap-2.5 sm:gap-3 flex-wrap">
            <h1 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight whitespace-nowrap">Reception Desk</h1>
            {selectedDate !== todayStr && (
              <Badge className={`font-semibold px-2.5 py-0.5 text-xs ${selectedDate < todayStr
                  ? 'bg-amber-100 text-amber-800 border-amber-200'
                  : 'bg-purple-100 text-purple-800 border-purple-200 animate-pulse'
                }`}>
                Viewing: {selectedDate === tomorrowStr ? 'Tomorrow' : selectedDate === yesterdayStr ? 'Yesterday' : selectedDate}
              </Badge>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-500 truncate max-w-xs sm:max-w-md xl:max-w-xl">
            {selectedDate === todayStr
              ? "Register patients, manage today's visits, and complete reception tasks."
              : selectedDate < todayStr
                ? `Viewing & recording clinic visits and payments for ${selectedDate}.`
                : `Reviewing scheduled queue and transferred patients for ${selectedDate}.`}
          </p>
        </div>

        {/* Right: Date Switcher & Register Patient */}
        <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 sm:gap-3 w-full md:w-auto shrink-0">
          {/* Quick Date Switcher */}
          <div className="flex items-center justify-between sm:justify-start bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-semibold w-full sm:w-auto shrink-0">
            <button
              type="button"
              onClick={() => setSelectedDate(yesterdayStr)}
              className={`flex-1 sm:flex-none px-2.5 sm:px-3 py-1.5 rounded-lg transition-all text-center ${selectedDate === yesterdayStr
                ? 'bg-white text-amber-700 shadow-xs font-bold'
                : 'text-slate-600 hover:text-slate-900'
                }`}
            >
              Yesterday
            </button>
            <button
              type="button"
              onClick={() => setSelectedDate(todayStr)}
              className={`flex-1 sm:flex-none px-2.5 sm:px-3 py-1.5 rounded-lg transition-all text-center ${selectedDate === todayStr
                ? 'bg-white text-teal-700 shadow-xs font-bold'
                : 'text-slate-600 hover:text-slate-900'
                }`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => setSelectedDate(tomorrowStr)}
              className={`flex-1 sm:flex-none px-2.5 sm:px-3 py-1.5 rounded-lg transition-all text-center ${selectedDate === tomorrowStr
                ? 'bg-white text-purple-700 shadow-xs font-bold'
                : 'text-slate-600 hover:text-slate-900'
                }`}
            >
              Tomorrow
            </button>
            <div className="relative flex items-center ml-1 border-l border-slate-200 pl-1">
              <Calendar className="w-3.5 h-3.5 text-slate-500 ml-1.5 pointer-events-none absolute" />
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => {
                  if (e.target.value) setSelectedDate(e.target.value);
                }}
                className="pl-7 pr-2 py-1 bg-transparent text-slate-700 font-medium text-xs focus:outline-none cursor-pointer w-28 sm:w-auto"
                title="Choose custom date"
              />
            </div>
          </div>

          <Button
            onClick={() => {
              resetRegistrationForm();
              setIsRegisterOpen(true);
            }}
            className="w-full sm:w-auto bg-teal-600 hover:bg-teal-700 shadow-sm text-white shrink-0 font-medium h-9"
          >
            <Users className="w-4 h-4 mr-2" />
            Register Patient
          </Button>
        </div>
      </div>

      <div className="flex-1 p-4 sm:p-6 lg:p-8 min-w-0 w-full">
        <div className="max-w-7xl mx-auto space-y-6 sm:space-y-8 min-w-0 w-full">

          {/* Doctor Availability Section */}
          <section className="min-w-0 w-full">
            <h2 className="text-sm font-semibold text-slate-900 uppercase tracking-wider mb-4 flex items-center gap-2">
              <CheckCircle className="w-4 h-4 text-slate-400" />
              {selectedDate === todayStr ? 'Doctors' : `Doctors Activity for ${selectedDate}`}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              {doctors.map(doc => {
                const avail = doctorAvailability[doc.id];
                const isPastDate = selectedDate < todayStr;

                if (isPastDate) {
                  const docVisitsOnDate = visits.filter(v => (v.doctorId === doc.id) && isVisitOnDate(v, selectedDate));
                  const completedCount = docVisitsOnDate.filter(v => v.status === 'COMPLETED').length;
                  const totalCount = docVisitsOnDate.length;

                  return (
                    <div
                      key={doc.id}
                      className="rounded-xl p-4 flex flex-col justify-between transition-all border border-slate-200 bg-white shadow-xs hover:shadow-md"
                    >
                      {/* Top Row: Room info & Status Badge */}
                      <div className="flex items-center justify-between gap-2 mb-3">
                        <span className="text-xs font-bold px-2.5 py-0.5 rounded-full border bg-slate-100 text-slate-700 border-slate-200">
                          Room {doc.roomNumber || '—'}
                        </span>

                        <Badge
                          variant="outline"
                          className="shrink-0 shadow-xs border bg-slate-50 text-slate-700 border-slate-200"
                        >
                          <span className="flex items-center gap-1.5 font-medium text-xs">
                            <Calendar className="w-3.5 h-3.5 text-slate-500" />
                            {totalCount > 0 ? `${totalCount} Patient${totalCount === 1 ? '' : 's'}` : '0 Visits'}
                          </span>
                        </Badge>
                      </div>

                      {/* Middle: Doctor Information */}
                      <div className="min-w-0">
                        <h3 className="font-bold text-lg leading-tight break-words text-slate-900" title={doc.name}>
                          {doc.name}
                        </h3>
                        <p className="font-semibold text-sm mt-0.5 text-slate-500">
                          {doc.role}
                        </p>
                      </div>

                      {/* Bottom: Context indicator */}
                      <div className="mt-3 pt-2.5 border-t border-slate-100 text-xs flex items-center justify-between text-slate-600">
                        <span className="text-xs font-medium flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 text-teal-600" />
                          {totalCount > 0 ? `${completedCount} completed of ${totalCount}` : 'No visits recorded'}
                        </span>
                      </div>
                    </div>
                  );
                }

                const isLeave = avail === 'Leave';
                const isAvailable = avail === 'Available';

                const bgClass = isAvailable ? 'bg-emerald-600 border-emerald-700' : isLeave ? 'bg-slate-200 border-slate-300' : 'bg-rose-600 border-rose-700';
                const textClass = isLeave ? 'text-slate-700' : 'text-white';
                const textSubClass = isLeave ? 'text-slate-600' : 'text-white/90';
                const badgeClass = isAvailable
                  ? 'bg-white/20 text-white border-white/20'
                  : isLeave
                    ? 'bg-slate-300 text-slate-700 border-slate-400'
                    : 'bg-white/20 text-white border-white/20';

                const activeQueueItem = queue.find(q => isDoctorBusyWithEntry(q, doc.id));
                const activePatient = activeQueueItem ? patients.find(p => p.id === activeQueueItem.patientId) : null;

                return (
                  <div
                    key={doc.id}
                    className={`rounded-xl p-4 flex flex-col justify-between transition-all border shadow-md hover:shadow-lg overflow-hidden ${bgClass} ${isLeave ? 'opacity-80' : ''} ${isAvailable ? 'animate-pulse' : ''}`}
                  >
                    {/* Top Row: Room info & Status Badge */}
                    <div className="flex items-center justify-between gap-2 mb-3">
                      <span className={`text-xs font-bold px-2.5 py-0.5 rounded-full border ${badgeClass}`}>
                        Room {doc.roomNumber || '—'}
                      </span>

                      <Badge
                        variant="outline"
                        className={`shrink-0 shadow-sm border ${badgeClass}`}
                      >
                        {isAvailable ? (
                          <span className="flex items-center gap-1.5 font-medium">
                            <span className="relative flex h-2 w-2">
                              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-white opacity-75"></span>
                              <span className="relative inline-flex rounded-full h-2 w-2 bg-white"></span>
                            </span>
                            Available
                          </span>
                        ) : isLeave ? (
                          <span className="flex items-center gap-1.5 font-medium">
                            <XCircle className="w-3.5 h-3.5" />
                            Leave
                          </span>
                        ) : (
                          <span className="flex items-center gap-1.5 font-medium">
                            <Activity className="w-3.5 h-3.5 animate-pulse" />
                            With Patient
                          </span>
                        )}
                      </Badge>
                    </div>

                    {/* Middle: Doctor Information */}
                    <div className="min-w-0">
                      <h3 className={`font-bold text-lg leading-tight break-words ${textClass}`} title={doc.name}>
                        {doc.name}
                      </h3>
                      <p className={`font-bold text-sm mt-0.5 ${textSubClass}`}>
                        {doc.role}
                      </p>
                    </div>

                    {/* Bottom: Context indicator */}
                    <div className={`mt-3 pt-2.5 border-t text-xs flex items-center justify-between ${isLeave ? 'border-slate-300 text-slate-600' : 'border-white/20 text-white/90'
                      }`}>
                      {isAvailable ? (
                        <span className="text-xs font-medium flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Ready for next patient
                        </span>
                      ) : isLeave ? (
                        <span className="text-xs text-slate-500">Not in clinic today</span>
                      ) : (
                        <div className="flex items-center justify-between w-full min-w-0 gap-1.5">
                          <span className="text-xs font-bold uppercase tracking-wider text-white/80 shrink-0">In Room:</span>
                          <span className="text-xs font-bold text-white truncate text-right">
                            {activePatient?.name || 'In Consultation'}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Unified Operations Table */}
          <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden min-w-0 w-full">
            <DataTableToolbar
              searchQuery={search}
              onSearchChange={setSearch}
              searchPlaceholder="Search patients, doctors, tokens..."
              filterSlot={
                <>
                  <Select value={stageFilter} onValueChange={setStageFilter}>
                    <SelectTrigger className="h-9 w-[150px] bg-slate-50/50 border-slate-200 text-xs font-medium">
                      <SelectValue placeholder="All Stages" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Stages</SelectItem>
                      <SelectItem value="Waiting">Waiting</SelectItem>
                      <SelectItem value="With Doctor">With Doctor</SelectItem>
                      <SelectItem value="Transferred">Transferred</SelectItem>
                      <SelectItem value="Next Day">Next Day</SelectItem>
                      <SelectItem value="Ready at Reception">Ready at Reception</SelectItem>
                      <SelectItem value="Completed">Completed</SelectItem>
                      <SelectItem value="Cancelled">Cancelled</SelectItem>
                    </SelectContent>
                  </Select>

                  <Select value={visitTypeFilter} onValueChange={setVisitTypeFilter}>
                    <SelectTrigger className="h-9 w-[140px] bg-slate-50/50 border-slate-200 text-xs font-medium">
                      <SelectValue placeholder="All Types" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Types</SelectItem>
                      <SelectItem value="Walk-in">Walk-in</SelectItem>
                      <SelectItem value="Appointment">Appointment</SelectItem>
                    </SelectContent>
                  </Select>
                </>
              }
              actionSlot={
                selectedDate <= todayStr ? (
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setAwaitingCheckInSearch('');
                      setIsAwaitingCheckInOpen(true);
                    }}
                    className={`h-9 px-3 rounded-lg text-xs font-semibold gap-2 border transition-colors ${
                      todayPendingAppointments.length > 0
                        ? 'border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900'
                        : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-600'
                    }`}
                  >
                    <Calendar className={`w-3.5 h-3.5 ${todayPendingAppointments.length > 0 ? 'text-amber-600' : 'text-slate-400'}`} />
                    <span>Awaiting Check-In</span>
                    <Badge
                      variant="secondary"
                      className={`px-1.5 py-0 h-5 text-[11px] font-bold ${
                        todayPendingAppointments.length > 0
                          ? 'bg-amber-600 text-white hover:bg-amber-600'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {todayPendingAppointments.length}
                    </Badge>
                  </Button>
                ) : undefined
              }
              exportOptions={{
                pdf: true,
                excel: true,
                csv: true,
                onExport: async (format) => {
                  try {
                    const query = new URLSearchParams();
                    query.set('format', format);
                    if (selectedDate) query.set('date', selectedDate);
                    if (search) query.set('search', search);
                    if (stageFilter && stageFilter !== 'all') query.set('stage', stageFilter);
                    if (visitTypeFilter && visitTypeFilter !== 'all') query.set('visitType', visitTypeFilter);
                    const ext = format === 'pdf' ? 'pdf' : format === 'xlsx' ? 'xlsx' : 'csv';
                    await api.download(`/api/visits/export?${query.toString()}`, `reception_desk_export_${selectedDate}.${ext}`);
                    toast.success(`Exported ${format.toUpperCase()} successfully`);
                  } catch (err: any) {
                    toast.error(err.message || 'Failed to export data');
                  }
                }
              }}
            />
            {/* Multi-select Action Bar for Transferring Patients */}
            {selectedWaitingIds.length > 0 && selectedDate === todayStr && (
              <div className="bg-purple-50 border-b border-purple-200 px-6 py-3 flex items-center justify-between flex-wrap gap-3 animate-in fade-in slide-in-from-top-2 duration-200">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg bg-purple-600 text-white flex items-center justify-center font-bold text-sm">
                    {selectedWaitingIds.length}
                  </div>
                  <div>
                    <h4 className="font-bold text-purple-950 text-sm">
                      {selectedWaitingIds.length} Waiting Patient{selectedWaitingIds.length > 1 ? 's' : ''} Selected
                    </h4>
                    <p className="text-xs text-purple-700">
                      Unserved at closing? Transfer them directly to tomorrow's queue with allotted tokens.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-purple-700 hover:bg-purple-100 font-medium text-xs"
                    onClick={() => setSelectedWaitingIds([])}
                  >
                    Clear Selection
                  </Button>
                  <Button
                    size="sm"
                    className="bg-purple-600 hover:bg-purple-700 text-white font-semibold text-xs shadow-sm flex items-center gap-1.5"
                    onClick={() => setIsTransferDialogOpen(true)}
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5" />
                    Transfer to Next Day
                  </Button>
                </div>
              </div>
            )}

            <div className="p-2 sm:p-4 min-w-0 w-full overflow-hidden">
              <DataTable
                columns={columns}
                data={unifiedData}
                totalRecords={unifiedData.length}
              />
            </div>
          </section>

        </div>
      </div>

      {/* Today's Appointments Awaiting Check-In Modal */}
      <Dialog open={isAwaitingCheckInOpen} onOpenChange={setIsAwaitingCheckInOpen}>
        <DialogContent className="sm:max-w-[680px]">
          <DialogHeader>
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <Calendar className="w-5 h-5" />
              </div>
              <div>
                <DialogTitle className="text-lg font-bold text-slate-900">
                  Awaiting Check-In ({todayPendingAppointments.length})
                </DialogTitle>
                <DialogDescription className="text-xs text-slate-500 mt-0.5">
                  Scheduled appointments for today. Click &ldquo;Check In&rdquo; when a patient arrives to allot a Token No.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="space-y-3 py-1">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={awaitingCheckInSearch}
                onChange={(e) => setAwaitingCheckInSearch(e.target.value)}
                placeholder="Search by patient name, phone number, or visit type..."
                className="pl-9 h-9 text-sm"
              />
            </div>

            <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
              <div className="max-h-[52vh] overflow-y-auto divide-y divide-slate-100">
                {filteredPendingAppointments.length === 0 ? (
                  <div className="py-10 px-4 text-center text-sm text-slate-500">
                    {todayPendingAppointments.length === 0
                      ? 'All scheduled appointments for today have already been checked in.'
                      : 'No awaiting appointments match your search.'}
                  </div>
                ) : (
                  filteredPendingAppointments.map((appt: any) => (
                    <div
                      key={appt.id}
                      className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50/80 transition-colors"
                    >
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-sm text-slate-900 truncate">
                            {appt.patientName || 'Patient'}
                          </span>
                          <Badge variant="outline" className="font-mono text-[11px] bg-slate-50 text-slate-700 border-slate-200">
                            {appt.time || '10:00'}
                          </Badge>
                          {appt.type && (
                            <Badge variant="secondary" className="text-[11px] bg-teal-50 text-teal-800 hover:bg-teal-50">
                              {appt.type}
                            </Badge>
                          )}
                        </div>
                        <div className="text-xs text-slate-500">
                          Phone: <span className="font-mono text-slate-700">{appt.patientPhone || '—'}</span>
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        disabled={checkingInApptId === appt.id}
                        onClick={() => handleQuickCheckInAppointment(appt)}
                        className="h-8 px-3.5 text-xs bg-teal-600 hover:bg-teal-700 text-white font-semibold shrink-0"
                      >
                        {checkingInApptId === appt.id ? 'Checking In...' : 'Check In'}
                      </Button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <DialogFooter className="flex items-center justify-between sm:justify-between gap-2 pt-1">
            <span className="text-xs text-slate-500">
              Showing {filteredPendingAppointments.length} of {todayPendingAppointments.length} scheduled
            </span>
            <Button type="button" variant="outline" onClick={() => setIsAwaitingCheckInOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Transfer to Next Day Dialog */}
      <Dialog open={isTransferDialogOpen} onOpenChange={open => !open && !isTransferring && setIsTransferDialogOpen(false)}>
        <DialogContent className="sm:max-w-[480px]">
          <DialogHeader>
            <div className="w-10 h-10 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center mb-2">
              <ArrowRightLeft className="w-5 h-5" />
            </div>
            <DialogTitle className="text-lg font-bold text-slate-900">
              Transfer Patients to Next Day Queue
            </DialogTitle>
            <DialogDescription className="text-sm text-slate-500">
              Selected waiting patients will be transferred directly into tomorrow's queue with tokens allotted (no check-in needed).
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-3">
            {/* Selected Patients List */}
            <div className="bg-slate-50 rounded-xl p-3 border border-slate-200">
              <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 block mb-2">
                Patients to Transfer ({selectedWaitingIds.length})
              </label>
              <div className="max-h-[140px] overflow-y-auto space-y-1.5 pr-1">
                {selectedWaitingIds.map((visitId, idx) => {
                  const item = unifiedData.find(d => d.visitId === visitId);
                  return (
                    <div key={visitId} className="flex items-center justify-between text-xs bg-white p-2 rounded-lg border border-slate-200/70">
                      <div className="flex items-center gap-2">
                        <span className="w-5 h-5 rounded-full bg-purple-100 text-purple-700 font-bold flex items-center justify-center text-[10px]">
                          {idx + 1}
                        </span>
                        <span className="font-semibold text-slate-800">{item?.patientName || 'Patient'}</span>
                        <span className="text-slate-400">({item?.patientPhone})</span>
                      </div>
                      <span className="text-slate-500 font-medium">{item?.doctor || 'Any Doctor'}</span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Target Date Picker */}
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                Target Date *
              </label>
              <Input
                type="date"
                min={tomorrowStr}
                value={transferTargetDate}
                onChange={(e) => setTransferTargetDate(e.target.value)}
                className="w-full"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Defaults to tomorrow ({tomorrowStr}). You can pick another date if needed.
              </p>
            </div>

            {/* Reason */}
            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                Transfer Reason
              </label>
              <Input
                value={transferReason}
                onChange={(e) => setTransferReason(e.target.value)}
                placeholder="Reason for transferring patients"
                className="w-full text-xs"
              />
            </div>

            {/* Notice / Priority Highlight */}
            <div className="bg-purple-50/70 border border-purple-200/80 rounded-lg p-3 text-xs text-purple-900 flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-purple-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-semibold">Priority Booking Enabled:</span> These patients will appear at the top of tomorrow's queue with priority tags so they are served first without waiting again.
              </div>
            </div>
          </div>

          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setIsTransferDialogOpen(false)}
              disabled={isTransferring}
            >
              Cancel
            </Button>
            <Button
              type="button"
              className="bg-purple-600 hover:bg-purple-700 text-white font-semibold flex items-center gap-1.5"
              disabled={isTransferring || selectedWaitingIds.length === 0}
              onClick={async () => {
                if (!transferTargetDate) {
                  toast.error('Please choose a target date');
                  return;
                }
                setIsTransferring(true);
                try {
                  const res = await transferVisitsToNextDay(
                    selectedWaitingIds,
                    transferTargetDate,
                    transferReason,
                    true
                  );

                  if (res.success) {
                    toast.success(res.message || 'Transferred patients to next day successfully!');
                    setSelectedWaitingIds([]);
                    setIsTransferDialogOpen(false);

                    // Ask receptionist if they want to view tomorrow's queue
                    const checkTomorrow = await MySwal.fire({
                      title: 'Transferred Successfully!',
                      text: `${res.transferredCount || selectedWaitingIds.length} patients transferred to ${transferTargetDate}. Would you like to view that day's list now?`,
                      icon: 'success',
                      showCancelButton: true,
                      confirmButtonText: 'View Tomorrow',
                      cancelButtonText: 'Stay on Today',
                      confirmButtonColor: '#9333ea', // purple-600
                      cancelButtonColor: '#94a3b8',
                      customClass: {
                        popup: 'rounded-2xl',
                        confirmButton: 'rounded-lg font-semibold px-6 py-2',
                        cancelButton: 'rounded-lg font-semibold px-6 py-2'
                      }
                    });

                    if (checkTomorrow.isConfirmed) {
                      setSelectedDate(transferTargetDate);
                    }
                  } else {
                    toast.error(res.error || 'Failed to transfer patients');
                  }
                } catch (err: any) {
                  toast.error(err.message || 'Error occurred while transferring');
                } finally {
                  setIsTransferring(false);
                }
              }}
            >
              {isTransferring ? 'Transferring...' : `Transfer ${selectedWaitingIds.length} Patients`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Doctor Assignment Modal */}
      <Dialog open={!!assignQueueId && !confirmAssignData} onOpenChange={open => !open && setAssignQueueId(null)}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>Send to Doctor</DialogTitle>
            <DialogDescription>Select an available doctor for this patient.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-4">
            {doctors.map(doc => {
              const avail = doctorAvailability[doc.id];
              const isBackdatedView = selectedDate < todayStr;
              const isAvail = isBackdatedView ? true : avail === 'Available';
              const isLeave = isBackdatedView ? false : avail === 'Leave';

              return (
                <div key={doc.id} className={`flex items-center justify-between p-3 rounded-lg border transition-all ${isAvail ? 'border-emerald-200 bg-emerald-50' : isLeave ? 'border-slate-200 bg-slate-50 opacity-60' : 'border-red-200 bg-red-50 opacity-70'}`}>
                  <div>
                    <h4 className={`font-medium ${isAvail ? 'text-emerald-900' : isLeave ? 'text-slate-600' : 'text-red-900'}`}>
                      {doc.name} {isLeave && <span className="text-xs font-normal ml-2">(On Leave)</span>}
                    </h4>
                    <span className={`text-xs ${isAvail ? 'text-emerald-600' : isLeave ? 'text-slate-500' : 'text-red-600'}`}>Room {doc.roomNumber || '—'}</span>
                  </div>
                  <Button
                    size="sm"
                    variant={isAvail ? "default" : "secondary"}
                    disabled={!isAvail}
                    onClick={() => setConfirmAssignData({ queueId: assignQueueId!, doctorId: doc.id, doctorName: doc.name })}
                    className={isAvail ? 'bg-teal-600 hover:bg-teal-700' : ''}
                  >
                    Send
                  </Button>
                </div>
              );
            })}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAssignQueueId(null)}>Cancel</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Payment Confirmation Modal */}
      <Dialog open={!!pendingPaymentConfirmation} onOpenChange={open => {
        if (!open && !isRecordingPayment) setPendingPaymentConfirmation(null);
      }}>
        <DialogContent className="sm:max-w-[440px] p-6">
          <DialogHeader className="text-center pb-2">
            <div className="w-12 h-12 rounded-full bg-teal-50 border border-teal-200 text-teal-600 flex items-center justify-center mx-auto mb-3">
              <CreditCard className="w-6 h-6" />
            </div>
            <DialogTitle className="text-lg font-bold text-slate-900">Confirm Payment</DialogTitle>
            <DialogDescription className="text-sm text-slate-500">
              Are you sure you want to record the following payment?
            </DialogDescription>
          </DialogHeader>

          {pendingPaymentConfirmation && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-3 my-2 text-sm">
              <div className="flex justify-between items-center">
                <span className="text-slate-500 font-medium">Amount:</span>
                <strong className="text-slate-900 text-lg font-bold">₹{pendingPaymentConfirmation.amount}</strong>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-500 font-medium">Payment Method:</span>
                <Badge className="bg-teal-100 text-teal-800 border-teal-200 font-semibold px-2.5 py-0.5">
                  {pendingPaymentConfirmation.method}
                </Badge>
              </div>
              {pendingPaymentConfirmation.isPartial && (
                <>
                  <div className="border-t border-dashed border-slate-200 pt-2.5 flex justify-between items-center">
                    <span className="text-amber-700 font-medium">Remaining Balance:</span>
                    <strong className="text-amber-700 font-bold">₹{pendingPaymentConfirmation.remainingBalance}</strong>
                  </div>
                  <div className="text-xs text-slate-500 space-y-1 pt-1 bg-amber-50/50 p-2.5 rounded-lg border border-amber-200/60">
                    <div><span className="font-semibold text-slate-700">Reason:</span> {pendingPaymentConfirmation.reasonText}</div>
                    <div><span className="font-semibold text-slate-700">Alt Phone:</span> {pendingPaymentConfirmation.altPhoneText}</div>
                  </div>
                </>
              )}
            </div>
          )}

          <DialogFooter className="mt-3 flex sm:justify-between gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setPendingPaymentConfirmation(null)}
              disabled={isRecordingPayment}
              className="flex-1"
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleConfirmPayment}
              disabled={isRecordingPayment}
              className="flex-1 bg-teal-600 hover:bg-teal-700 text-white font-semibold"
            >
              {isRecordingPayment ? 'Recording...' : 'Yes, Record Payment'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirmation Modals */}
      <Dialog open={!!confirmAssignData} onOpenChange={open => !open && setConfirmAssignData(null)}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle>Confirm Assignment</DialogTitle>
            <DialogDescription>Are you sure you want to assign this patient to {confirmAssignData?.doctorName}?</DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-4">
            <Button variant="outline" onClick={() => setConfirmAssignData(null)} disabled={isAssigningDoctor}>Cancel</Button>
            <Button className="bg-teal-600 hover:bg-teal-700" loading={isAssigningDoctor} loadingText="Assigning..." onClick={handleAssignDoctor}>Confirm Assignment</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={!!registrationSuccessData} onOpenChange={open => {
        if (!open) {
          setRegistrationSuccessData(null);
          setIsRegisterOpen(false);
          resetRegistrationForm();
        }
      }}>
        <DialogContent className="sm:max-w-[425px]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-emerald-600"><CheckCircle2 className="w-5 h-5" /> Registration Successful</DialogTitle>
            <DialogDescription>{registrationSuccessData?.name} has been successfully registered and added to the queue.</DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-4">
            <Button className="bg-emerald-600 hover:bg-emerald-700" onClick={() => {
              setRegistrationSuccessData(null);
              setIsRegisterOpen(false);
              resetRegistrationForm();
            }}>OK</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Duplicate Phone Number Warning Dialog */}
      <Dialog open={!!duplicatePhoneWarning} onOpenChange={open => {
        if (!open) handleDismissDuplicatePhoneWarning();
      }}>
        <DialogContent className="sm:max-w-[420px] p-6 text-center">
          <div className="w-14 h-14 rounded-full bg-amber-50 border border-amber-200 text-amber-500 flex items-center justify-center mx-auto mb-4">
            <AlertTriangle className="w-7 h-7" />
          </div>
          <DialogTitle className="text-xl font-bold text-slate-900 mb-2">Duplicate Phone Number</DialogTitle>
          <div className="text-sm text-slate-600 space-y-2">
            <p>A patient is already registered with this phone number:</p>
            <p className="font-semibold text-slate-800 text-base">{duplicatePhoneWarning?.name} ({duplicatePhoneWarning?.phone})</p>
            <p className="text-xs text-slate-500">Please search for this patient instead of registering a new one to avoid duplicate records.</p>
          </div>
          <DialogFooter className="mt-5 sm:justify-center">
            <Button
              type="button"
              className="w-full sm:w-auto px-8 bg-teal-600 hover:bg-teal-700 text-white font-semibold"
              onClick={handleDismissDuplicatePhoneWarning}
            >
              Understood
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Register Patient Sheet */}
      <Sheet open={isRegisterOpen} onOpenChange={(open) => {
        setIsRegisterOpen(open);
        if (!open) {
          resetRegistrationForm();
        }
      }}>
        <SheetContent
          side="right"
          className="w-full max-w-[100vw] sm:max-w-[540px] p-0 flex flex-col bg-slate-50 h-full"
          onInteractOutside={(e) => {
            if (isCameraOpen || duplicatePhoneWarning) e.preventDefault();
          }}
        >
          <SheetTitle className="sr-only">Register Patient</SheetTitle>
          <div className="h-16 px-6 border-b border-slate-200 bg-white flex items-center justify-between shrink-0">
            <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
              <Users className="w-5 h-5 text-teal-600" />
              Register Patient
            </h2>
            {selectedDate < todayStr && (
              <Badge className="bg-amber-100 text-amber-800 border-amber-200 text-xs font-semibold">
                Backdate: {selectedDate}
              </Badge>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-6">
            <div className="space-y-6">
              <DrawerSection title="Registration Type">
                <div className="flex gap-4">
                  <Button
                    variant={regType === 'walk-in' ? 'default' : 'outline'}
                    className={regType === 'walk-in' ? 'bg-teal-600 text-white hover:bg-teal-700' : ''}
                    onClick={() => setRegType('walk-in')}
                  >
                    Walk-in
                  </Button>
                  <Button
                    variant={regType === 'appointment' ? 'default' : 'outline'}
                    className={regType === 'appointment' ? 'bg-teal-600 text-white hover:bg-teal-700' : ''}
                    onClick={() => setRegType('appointment')}
                  >
                    Appointment
                  </Button>
                </div>
              </DrawerSection>

              <DrawerSection title="Patient Selection">
                <div className="space-y-4">
                  <div className="flex gap-4">
                    <Button
                      variant={!isNewPatient ? 'default' : 'outline'}
                      className={!isNewPatient ? 'bg-indigo-600 text-white hover:bg-indigo-700' : ''}
                      onClick={() => setIsNewPatient(false)}
                    >
                      Existing Patient
                    </Button>
                    <Button
                      variant={isNewPatient ? 'default' : 'outline'}
                      className={isNewPatient ? 'bg-indigo-600 text-white hover:bg-indigo-700' : ''}
                      onClick={() => setIsNewPatient(true)}
                    >
                      New Patient
                    </Button>
                  </div>

                  {!isNewPatient ? (
                    <div className="space-y-3">
                      <label className="text-sm font-medium text-slate-700 block">
                        Search & Select Patient *
                      </label>

                      {selectedExistingPatientId ? (
                        <div className="flex items-center justify-between p-3 border border-teal-200 bg-teal-50/50 rounded-lg shadow-sm">
                          <div>
                            <div className="font-medium text-teal-900">
                              {patients.find(p => p.id === selectedExistingPatientId)?.name}
                            </div>
                            <div className="text-sm text-teal-700">
                              {patients.find(p => p.id === selectedExistingPatientId)?.phone || 'No phone recorded'}
                            </div>
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            className="border-teal-200 text-teal-700 hover:bg-teal-100"
                            onClick={() => {
                              setSelectedExistingPatientId('');
                              setPatientSearch('');
                            }}
                          >
                            Change
                          </Button>
                        </div>
                      ) : (
                        <>
                          <div className="relative">
                            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                            <Input
                              placeholder="Search by name or phone..."
                              className="pl-9 bg-white"
                              value={patientSearch}
                              onChange={e => setPatientSearch(e.target.value)}
                            />
                          </div>

                          <div className="border border-slate-200 rounded-md bg-white max-h-48 overflow-y-auto shadow-sm">
                            {patients
                              .filter(p => {
                                const q = patientSearch.trim().toLowerCase();
                                if (!q) return true;
                                const nameMatch = (p.name || '').toLowerCase().includes(q);
                                const phoneMatch = (p.phone || '').includes(q);
                                const altPhoneMatch = (p.alternatePhone || '').includes(q);
                                const cleanQ = q.replace(/\D/g, '');
                                const cleanPhoneMatch = cleanQ.length >= 3 && p.phone ? p.phone.replace(/\D/g, '').includes(cleanQ) : false;
                                const cleanAltPhoneMatch = cleanQ.length >= 3 && p.alternatePhone ? p.alternatePhone.replace(/\D/g, '').includes(cleanQ) : false;
                                return nameMatch || phoneMatch || altPhoneMatch || cleanPhoneMatch || cleanAltPhoneMatch;
                              })
                              .map(p => (
                                <div
                                  key={p.id}
                                  onClick={() => {
                                    setSelectedExistingPatientId(p.id);
                                    setPatientSearch('');
                                  }}
                                  className="px-3 py-2 text-sm cursor-pointer hover:bg-slate-50 border-b border-slate-100 last:border-0 text-slate-700"
                                >
                                  <div className="font-medium">{p.name}</div>
                                  <div className="text-xs text-slate-500 mt-0.5">{p.phone || 'No phone recorded'}</div>
                                </div>
                              ))}
                            {patients.filter(p => {
                              const q = patientSearch.trim().toLowerCase();
                              if (!q) return true;
                              const nameMatch = (p.name || '').toLowerCase().includes(q);
                              const phoneMatch = (p.phone || '').includes(q);
                              const altPhoneMatch = (p.alternatePhone || '').includes(q);
                              const cleanQ = q.replace(/\D/g, '');
                              const cleanPhoneMatch = cleanQ.length >= 3 && p.phone ? p.phone.replace(/\D/g, '').includes(cleanQ) : false;
                              const cleanAltPhoneMatch = cleanQ.length >= 3 && p.alternatePhone ? p.alternatePhone.replace(/\D/g, '').includes(cleanQ) : false;
                              return nameMatch || phoneMatch || altPhoneMatch || cleanPhoneMatch || cleanAltPhoneMatch;
                            }).length === 0 && (
                              <div className="px-3 py-6 text-center text-sm text-slate-500">
                                No patients found.
                              </div>
                            )}
                          </div>
                        </>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-4 mt-4 border-t border-slate-100 pt-4">
                      {/* Photo Capture */}
                      <div className="mt-2 mb-4">
                        <label className="text-sm font-medium text-slate-700 mb-2 block">Patient Photo</label>

                        {isCameraOpen ? (
                          <CameraCapture
                            onCapture={(imageSrc) => {
                              setRegData({ ...regData, photoUrl: imageSrc });
                              setIsCameraOpen(false);
                            }}
                            onCancel={() => setIsCameraOpen(false)}
                          />
                        ) : (
                          <div className="flex flex-col items-center justify-center p-4 bg-slate-50 border border-slate-200 border-dashed rounded-xl">
                            {(regData as any).photoUrl ? (
                              <div className="flex flex-col items-center gap-3 mt-2 mb-2">
                                <img src={(regData as any).photoUrl} alt="Patient" className="w-24 h-24 rounded-md object-cover border-4 border-white shadow-sm" />
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setIsCameraOpen(true)}
                                  className="text-teal-600 border-teal-200 hover:bg-teal-50"
                                >
                                  <Camera className="w-4 h-4 mr-2" />
                                  Replace Photo
                                </Button>
                              </div>
                            ) : (
                              <div className="cursor-pointer flex flex-col items-center gap-2" onClick={() => setIsCameraOpen(true)}>
                                <div className="w-12 h-12 bg-slate-200 rounded-md flex items-center justify-center text-slate-500 hover:text-slate-700 hover:bg-slate-300 transition-colors shadow-inner">
                                  <Camera className="w-5 h-5" />
                                </div>
                                <span className="text-xs font-medium text-slate-600">Open Camera</span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      <div>
                        <label className="text-sm font-medium text-slate-700 mb-1 block">Full Name <span className="text-red-500">*</span></label>
                        <Input placeholder="Enter patient name" value={regData.name} onChange={e => setRegData({ ...regData, name: e.target.value })} />
                      </div>
                      <div>
                        <label className="text-sm font-medium text-slate-700 mb-1 block">Phone Number <span className="text-red-500">*</span></label>
                        <Input placeholder="10-digit mobile number" value={regData.phone} onChange={e => setRegData({ ...regData, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })} maxLength={10} />
                      </div>
                      <div>
                        <label className="text-sm font-medium text-slate-700 mb-1 block">Alternative Phone (Optional)</label>
                        <Input placeholder="Optional secondary contact number" value={regData.alternatePhone} onChange={e => setRegData({ ...regData, alternatePhone: e.target.value.replace(/\D/g, '').slice(0, 10) })} maxLength={10} />
                      </div>
                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <label className="text-sm font-medium text-slate-700 mb-1 block">Age <span className="text-red-500">*</span></label>
                          <Input placeholder="e.g. 30" value={regData.age} onChange={e => setRegData({ ...regData, age: e.target.value.replace(/\D/g, '').slice(0, 3) })} maxLength={3} />
                        </div>
                        <div>
                          <label className="text-sm font-medium text-slate-700 mb-1 block">Gender</label>
                          <Select value={regData.gender} onValueChange={(val) => setRegData({ ...regData, gender: val })}>
                            <SelectTrigger className="w-full bg-white border-slate-200">
                              <SelectValue placeholder="Select Gender" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="Male">Male</SelectItem>
                              <SelectItem value="Female">Female</SelectItem>
                              <SelectItem value="Other">Other</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                      </div>
                      <div>
                        <label className="text-sm font-medium text-slate-700 mb-1 block">Address (Optional)</label>
                        <textarea
                          placeholder="Patient address"
                          className="flex min-h-[80px] w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm ring-offset-white placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 resize-none"
                          value={(regData as any).address || ''}
                          onChange={e => setRegData({ ...regData, address: e.target.value })}
                        />
                      </div>

                    </div>
                  )}

                  {regType === 'walk-in' && (
                    <div className="mt-4 pt-4 border-t border-slate-100">
                      <ReasonForVisitSelector
                        value={regData.reasonForVisit}
                        onChange={(val) => setRegData({ ...regData, reasonForVisit: val })}
                      />
                    </div>
                  )}
                </div>
              </DrawerSection>

              {regType === 'appointment' && (
                <DrawerSection title="Appointment Details">
                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-4">
                      <div>
                        <label className="text-sm font-medium text-slate-700 mb-1 block">Date <span className="text-red-500">*</span></label>
                        <Input type="date" min={new Date().toISOString().split('T')[0]} value={apptData.date} onChange={e => setApptData({ ...apptData, date: e.target.value })} />
                      </div>
                      <div>
                        <label className="text-sm font-medium text-slate-700 mb-1 block">Time</label>
                        <Input type="time" value={apptData.time} onChange={e => setApptData({ ...apptData, time: e.target.value })} />
                      </div>
                    </div>
                    <div>
                      <ReasonForVisitSelector
                        value={apptData.type}
                        onChange={(val) => setApptData({ ...apptData, type: val })}
                      />
                    </div>
                    <div>
                      <label className="text-sm font-medium text-slate-700 mb-1 block">Notes (Optional)</label>
                      <Input placeholder="Enter any notes" value={apptData.notes} onChange={e => setApptData({ ...apptData, notes: e.target.value })} />
                    </div>
                  </div>
                </DrawerSection>
              )}
            </div>
          </div>

          <div className="border-t border-slate-200 bg-white p-4 shrink-0 flex items-center justify-end gap-3 shadow-[0_-4px_12px_rgba(0,0,0,0.02)]">
            <Button
              variant="outline"
              disabled={isSubmittingRegister}
              onClick={() => {
                setIsRegisterOpen(false);
                resetRegistrationForm();
              }}
            >
              Cancel
            </Button>
            <Button
              onClick={handleRegister}
              loading={isSubmittingRegister}
              loadingText="Processing..."
              disabled={
                (isNewPatient && (!regData.name?.trim() || !regData.phone || !regData.age)) ||
                (regType === 'appointment' && !apptData.date)
              }
              className="bg-teal-600 hover:bg-teal-700"
            >
              {regType === 'appointment' ? 'Create Appointment' : 'Register Patient'}
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      {/* Edit/View Patient Sheet */}
      <Sheet open={isEditPatientOpen} onOpenChange={setIsEditPatientOpen}>
        <SheetContent
          side="right"
          className="w-[400px] sm:w-[540px] p-0 flex flex-col bg-slate-50 h-full"
          onInteractOutside={(e) => {
            if (isCameraOpen) e.preventDefault();
          }}
        >
          <SheetTitle className="sr-only">{editDrawerMode === 'view' ? 'View Patient Details' : 'Edit Patient Details'}</SheetTitle>
          <div className="h-16 px-6 border-b border-slate-200 bg-white flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2.5">
              <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
                <Users className="w-5 h-5 text-teal-600" />
                {editDrawerMode === 'view' ? 'View Patient Details' : 'Edit Patient Details'}
              </h2>
              {(() => {
                const patVisits = visits.filter(v => v.patientId === editingPatientId && v.status !== 'CANCELLED');
                const isNew = patVisits.length <= 1;
                return (
                  <Badge
                    variant="outline"
                    className={`text-xs font-semibold px-2.5 py-0.5 rounded-full ${isNew
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                      : 'bg-blue-50 text-blue-700 border-blue-300'
                      }`}
                  >
                    {isNew ? 'New Patient' : 'Existing Patient'}
                  </Badge>
                );
              })()}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-6">
            <div className="space-y-6">
              <DrawerSection title="Patient Information">
                <div className="space-y-4">
                  <div className="flex flex-col items-center justify-center mb-6 gap-2">
                    {editDrawerMode === 'view' ? (
                      <PatientAvatar
                        photoUrl={(regData as any).photoUrl || null}
                        name={regData.name || 'Patient'}
                        size="lg"
                        showPreviewBadge={false}
                      />
                    ) : (
                      isCameraOpen ? (
                        <CameraCapture
                          onCapture={(photoUrl) => {
                            setRegData({ ...regData, photoUrl });
                            setIsCameraOpen(false);
                          }}
                          onCancel={() => setIsCameraOpen(false)}
                        />
                      ) : (
                        <div className="flex flex-col items-center justify-center p-4 bg-slate-50 border border-slate-200 border-dashed rounded-xl w-full">
                          {(regData as any).photoUrl ? (
                            <div className="flex flex-col items-center gap-3">
                              <PatientAvatar
                                photoUrl={(regData as any).photoUrl}
                                name={regData.name || 'Patient'}
                                size="lg"
                                showPreviewBadge={false}
                              />
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => setIsCameraOpen(true)}
                                className="text-teal-600 border-teal-200 hover:bg-teal-50"
                              >
                                <Camera className="w-4 h-4 mr-2" />
                                Replace Photo
                              </Button>
                            </div>
                          ) : (
                            <div className="cursor-pointer flex flex-col items-center gap-2" onClick={() => setIsCameraOpen(true)}>
                              <div className="w-16 h-16 bg-slate-200 rounded-md flex items-center justify-center text-slate-500 hover:text-slate-700 hover:bg-slate-300 transition-colors shadow-inner">
                                <Camera className="w-8 h-8" />
                              </div>
                              <span className="text-sm font-medium text-slate-600">Capture Photo</span>
                            </div>
                          )}
                        </div>
                      )
                    )}
                  </div>
                  <div>
                    <label className="text-sm font-medium text-slate-700 mb-1 block">Full Name <span className="text-red-500">*</span></label>
                    <Input disabled={editDrawerMode === 'view'} placeholder="e.g. John Doe" value={regData.name} onChange={e => setRegData({ ...regData, name: e.target.value })} />
                  </div>
                  <div>
                    <label className="text-sm font-medium text-slate-700 mb-1 block">Phone Number <span className="text-red-500">*</span></label>
                    <Input disabled={editDrawerMode === 'view'} placeholder="e.g. 9876543210" value={regData.phone} onChange={e => setRegData({ ...regData, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })} maxLength={10} />
                  </div>
                  <div>
                    <label className="text-sm font-medium text-slate-700 mb-1 block">Alternative Phone (Optional)</label>
                    <Input disabled={editDrawerMode === 'view'} placeholder="Optional secondary contact number" value={regData.alternatePhone} onChange={e => setRegData({ ...regData, alternatePhone: e.target.value.replace(/\D/g, '').slice(0, 10) })} maxLength={10} />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="text-sm font-medium text-slate-700 mb-1 block">Age <span className="text-red-500">*</span></label>
                      <Input disabled={editDrawerMode === 'view'} placeholder="e.g. 30" value={regData.age} onChange={e => setRegData({ ...regData, age: e.target.value.replace(/\D/g, '').slice(0, 3) })} maxLength={3} />
                    </div>
                    <div>
                      <label className="text-sm font-medium text-slate-700 mb-1 block">Gender</label>
                      <Select disabled={editDrawerMode === 'view'} value={regData.gender} onValueChange={(val) => setRegData({ ...regData, gender: val })}>
                        <SelectTrigger className="w-full bg-white border-slate-200 disabled:opacity-50 disabled:cursor-not-allowed">
                          <SelectValue placeholder="Select Gender" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="Male">Male</SelectItem>
                          <SelectItem value="Female">Female</SelectItem>
                          <SelectItem value="Other">Other</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>
                  <div>
                    <label className="text-sm font-medium text-slate-700 mb-1 block">Address (Optional)</label>
                    <textarea
                      disabled={editDrawerMode === 'view'}
                      placeholder="Patient address"
                      className="flex min-h-[80px] w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm ring-offset-white placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 resize-none"
                      value={(regData as any).address || ''}
                      onChange={e => setRegData({ ...regData, address: e.target.value })}
                    />
                  </div>
                  <div>
                    <ReasonForVisitSelector
                      disabled={editDrawerMode === 'view'}
                      value={regData.reasonForVisit}
                      onChange={(val) => setRegData({ ...regData, reasonForVisit: val })}
                    />
                  </div>
                </div>
              </DrawerSection>
            </div>
          </div>

          <div className="p-6 bg-white border-t border-slate-200 shrink-0">
            <div className="flex gap-3">
              <Button variant={editDrawerMode === 'view' ? 'default' : 'outline'} className="flex-1" onClick={() => setIsEditPatientOpen(false)}>{editDrawerMode === 'view' ? 'Close' : 'Cancel'}</Button>
              {editDrawerMode === 'edit' && (
                <Button
                  className="flex-1 bg-teal-600 hover:bg-teal-700"
                  onClick={async () => {
                    if (!regData.name || !regData.name.trim()) {
                      toast.error("Full Name is required");
                      return;
                    }
                    const cleanPhone = regData.phone ? regData.phone.replace(/\D/g, '') : '';
                    if (!cleanPhone || cleanPhone.length !== 10) {
                      toast.error("Valid 10-digit Phone Number is required");
                      return;
                    }
                    const parsedAge = parseInt(regData.age as string, 10);
                    if (!regData.age || isNaN(parsedAge) || parsedAge <= 0) {
                      toast.error("Age is mandatory and must be greater than 0");
                      return;
                    }

                    if (editingPatientId && updatePatient) {
                      try {
                        setIsSavingPatientEdit(true);
                        const cleanAltPhone = regData.alternatePhone ? regData.alternatePhone.replace(/\D/g, '') : '';
                        await updatePatient(editingPatientId, {
                          name: regData.name.trim(),
                          phone: cleanPhone,
                          alternatePhone: cleanAltPhone || null,
                          age: parsedAge,
                          gender: regData.gender as any,
                          ...((regData as any).photoUrl ? { photoUrl: (regData as any).photoUrl } : {}),
                          address: (regData as any).address
                        });
                        if (editingVisitId && updateVisit) {
                          await updateVisit(editingVisitId, {
                            reasonForVisit: regData.reasonForVisit
                          });
                        }
                        toast.success('Patient details updated successfully!');
                        setIsEditPatientOpen(false);
                      } catch (err: any) {
                        console.error("Failed to update patient:", err);
                        const msg = err.response?.data?.details?.[0]?.message || err.response?.data?.error || "Failed to update patient details";
                        toast.error(msg);
                      } finally {
                        setIsSavingPatientEdit(false);
                      }
                    }
                  }}
                  disabled={isSavingPatientEdit || !regData.name?.trim() || !regData.phone || !regData.age}
                >
                  {isSavingPatientEdit ? 'Saving...' : 'Save Details'}
                </Button>
              )}
            </div>
          </div>
        </SheetContent>
      </Sheet>

      {/* Process Visit Drawer */}
      <Sheet open={!!processVisitId} onOpenChange={open => {
        if (!open) {
          handleCloseProcessVisit();
        }
      }}>
        <SheetContent
          side="right"
          className="w-full max-w-[100vw] sm:max-w-[680px] p-0 flex flex-col bg-slate-50 h-full"
        >
          <SheetTitle className="sr-only">Checkout & Billing</SheetTitle>
          <div className="h-16 px-6 border-b border-slate-200 bg-white flex flex-col justify-center shrink-0">
            <h2 className="text-lg font-semibold text-slate-900">Checkout & Billing</h2>
            <p className="text-xs text-slate-500">
              {activeProcessPatient?.name ? `${activeProcessPatient.name} • ` : ''}Doctor: {activeProcessDoctor?.name || 'Not assigned'}
            </p>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">

            {/* Dynamic Step Calculations */}
            {(() => {
              const isDoctorHandled = activeProcessVisit?.paymentOwner === 'DOCTOR';
              const hasPrescription = Boolean(
                (activeProcessVisit as any)?.prescription ||
                prescriptions.some(p => p.visitId === processVisitId && (p.status === 'Finalized' || (p.items && p.items.length > 0)))
              );
              const hasCompletedDispensing = dispensings.some(d => d.visitId === processVisitId);
              const isDispensingStep = hasPrescription && !hasCompletedDispensing;

              const visitPayments = payments.filter(p => p.visitId === processVisitId);
              const totalPaid = visitPayments.reduce((sum, p) => sum + p.amount, 0);
              const discount = activeProcessVisit?.discount || 0;
              const rawGross = (activeProcessVisit?.consultationFee || 0) + (activeProcessVisit?.treatmentFee || 0) + (activeProcessVisit?.medicineCost || 0);
              const rawCalculatedDue = Math.max(0, rawGross - discount);
              const rawDue = rawGross > 0 ? rawCalculatedDue : (activeProcessVisit?.amountDue || 0);
              const amountDue = Math.round(rawDue);
              const balance = Math.max(0, amountDue - totalPaid);
              const roundOff = Number((amountDue - rawDue).toFixed(2));

              const hasCompletedPayment = isDoctorHandled || activeProcessVisit?.status === 'COMPLETED' || (balance <= 0 && (!hasPrescription || hasCompletedDispensing));
              // Only a step if dispensing is done AND balance is still > 0
              const isPaymentStep = !isDoctorHandled && (!hasPrescription || hasCompletedDispensing) && balance > 0;
              // Workflow is completed only when visit is COMPLETED or when both dispensing is done AND payment is completely paid (or handled by doctor)
              const isWorkflowCompleted = isDoctorHandled
                ? (!hasPrescription || hasCompletedDispensing)
                : (activeProcessVisit?.status === 'COMPLETED' || ((!hasPrescription || hasCompletedDispensing) && balance <= 0));
              const activeConsultation = consultations.find(c => c.visitId === processVisitId);

              return (
                <>
                  <DrawerSection title="Visit Details">
                    <div className="bg-white p-4 rounded-xl border border-slate-200 text-xs text-slate-700 space-y-3.5 shadow-xs">
                      {/* Key Details Grid */}
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {/* Reason for Visit */}
                        <div className="p-3 bg-slate-50/70 rounded-lg border border-slate-100 flex flex-col justify-center">
                          <span className="text-slate-400 text-[10px] font-bold uppercase tracking-wider mb-1">Reason for Visit</span>
                          <span className="text-slate-900 font-semibold text-sm truncate">
                            {activeConsultation?.reasonForVisit || activeProcessVisit?.reasonForVisit || 'Not specified'}
                          </span>
                        </div>

                        {/* Fees Breakdown */}
                        {!isDoctorHandled && (
                          <div className="p-3 bg-slate-50/70 rounded-lg border border-slate-100 flex flex-col justify-center">
                            <span className="text-slate-400 text-[10px] font-bold uppercase tracking-wider mb-1">Fees</span>
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="text-slate-600">
                                Consulting: <strong className="text-slate-900 font-semibold">₹{activeConsultation?.consultationFee || 0}</strong>
                              </span>
                              <span className="text-slate-300">•</span>
                              <span className="text-slate-600">
                                Treatment: <strong className="text-slate-900 font-semibold">₹{activeProcessVisit?.treatmentFee || 0}</strong>
                              </span>
                              {discount > 0 && (
                                <>
                                  <span className="text-slate-300">•</span>
                                  <span className="text-amber-700 font-semibold flex items-center gap-1">
                                    <Tag className="w-3 h-3 text-amber-600 inline" />
                                    Disc: -₹{discount}
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Clinical Notes */}
                      {activeConsultation?.clinicalNotes && (
                        <div className="p-3 bg-slate-50/50 rounded-lg border border-slate-100">
                          <span className="text-slate-400 block text-[10px] font-bold uppercase tracking-wider mb-1">Clinical Notes</span>
                          <p className="text-slate-700 whitespace-pre-wrap leading-relaxed text-xs">
                            {activeConsultation.clinicalNotes}
                          </p>
                        </div>
                      )}
                      {/* Treatment Plan Section (if existed for this active visit) */}
                      {processTreatmentPlan && processTreatmentPlan.items && processTreatmentPlan.items.filter((item: any) => item.completedVisitId === activeProcessVisit?.id).length > 0 && (
                        <div className="pt-2 border-t border-slate-100 space-y-2">
                          <div className="flex items-center justify-between">
                            <span className="text-slate-500 text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5">
                              <Activity className="w-3.5 h-3.5 text-indigo-500" />
                              Treatment Procedures ({processTreatmentPlan.items.filter((item: any) => item.completedVisitId === activeProcessVisit?.id).length})
                            </span>
                          </div>
                          <div className="bg-slate-50/70 border border-slate-200/80 rounded-lg divide-y divide-slate-100 overflow-hidden">
                            {processTreatmentPlan.items.filter((item: any) => item.completedVisitId === activeProcessVisit?.id).map((item: any) => (
                              <div key={item.id} className="p-2.5 px-3 flex items-center justify-between gap-3 text-xs">
                                <div className="min-w-0 flex-1">
                                  <div className="font-medium text-slate-800 truncate">
                                    {item.catalogItem?.name || item.name || 'Treatment Procedure'}
                                  </div>
                                  {item.catalogItem?.category && (
                                    <span className="text-[10px] text-slate-400">
                                      {item.catalogItem.category}
                                      {item.catalogItem.variant ? ` • ${item.catalogItem.variant}` : ''}
                                    </span>
                                  )}
                                  {item.notes && (
                                    <p className="text-[11px] text-slate-500 italic mt-0.5">{item.notes}</p>
                                  )}
                                </div>
                                <Badge
                                  variant="outline"
                                  className={
                                    item.status === 'Completed'
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px] font-medium shrink-0'
                                      : 'bg-indigo-50 text-indigo-700 border-indigo-200 text-[10px] font-medium shrink-0'
                                  }
                                >
                                  {item.status || 'Planned'}
                                </Badge>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </DrawerSection>

                  <DrawerSection title="1. Medicines">
                    {isDispensingStep ? (
                      <div className="space-y-3">
                        <div className="flex items-center justify-between">
                          <h4 className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Prescribed Items</h4>
                          <span className="text-xs text-slate-400">Review & update dispensed quantities</span>
                        </div>

                        {activeItems.length > 0 ? (
                          <div className="border border-slate-200 rounded-lg overflow-hidden bg-white shadow-xs">
                            <table className="w-full text-xs">
                              <thead className="bg-slate-50/80 border-b border-slate-200 text-slate-500">
                                <tr>
                                  <th className="py-2.5 px-3 text-left font-semibold">Medicine</th>
                                  <th className="py-2.5 px-2 text-center font-semibold w-12">Rx</th>
                                  <th className="py-2.5 px-2 text-center font-semibold w-12">Disp</th>
                                  <th className="py-2.5 px-2 text-center font-semibold w-14">Qty</th>
                                  {!isDoctorHandled && <th className="py-2.5 px-3 text-right font-semibold w-16">Cost</th>}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {activeItems.map((item, index) => {
                                  const exceedsStock = item.isDispensed && item.dispensedQty > item.availableStock;
                                  const exceedsPrescribed = item.isDispensed && item.dispensedQty > item.prescribedQty;
                                  const itemCost = item.isDispensed ? (item.dispensedQty || 0) * (item.unitPrice || 0) : 0;

                                  return (
                                    <tr key={item.id} className={item.isDispensed ? 'bg-white' : 'bg-slate-50/60 opacity-60'}>
                                      <td className="py-2.5 px-3 align-middle">
                                        <span className="font-semibold text-slate-900 line-clamp-1">{item.name}</span>
                                        <div className="text-[11px] text-slate-400">
                                          {item.strength}{!isDoctorHandled ? ` • ₹${item.unitPrice}` : ''}
                                        </div>
                                        {item.availableStock <= 5 && (
                                          <div className="mt-1 flex items-center gap-1 text-[10px] font-medium text-amber-700 bg-amber-50 border border-amber-200/80 rounded px-1.5 py-0.5 w-fit">
                                            <AlertTriangle className="w-2.5 h-2.5 text-amber-600 shrink-0" />
                                            <span>Stock: {item.availableStock}/{item.prescribedQty}</span>
                                          </div>
                                        )}
                                      </td>
                                      <td className="py-2.5 px-2 text-center align-middle whitespace-nowrap font-medium text-slate-700">
                                        {item.prescribedQty}
                                      </td>
                                      <td className="py-2.5 px-2 text-center align-middle whitespace-nowrap">
                                        <div className="flex justify-center">
                                          <Checkbox
                                            checked={item.isDispensed}
                                            onCheckedChange={(checked) => {
                                              const newItems = [...activeItems];
                                              const isChecked = !!checked;
                                              newItems[index] = {
                                                ...newItems[index],
                                                isDispensed: isChecked,
                                                dispensedQty: isChecked
                                                  ? (item.dispensedQty > 0 ? item.dispensedQty : Math.min(item.prescribedQty, item.availableStock > 0 ? item.prescribedQty : 0))
                                                  : 0
                                              };
                                              setActiveItems(newItems);
                                            }}
                                          />
                                        </div>
                                      </td>
                                      <td className="py-2.5 px-2 text-center align-middle whitespace-nowrap">
                                        {item.isDispensed ? (
                                          <div className="flex justify-center">
                                            <Input
                                              type="number"
                                              min={1}
                                              max={item.prescribedQty}
                                              value={item.dispensedQty === 0 ? '' : item.dispensedQty}
                                              onChange={(e) => {
                                                const val = e.target.value === '' ? 0 : parseInt(e.target.value, 10);
                                                const newItems = [...activeItems];
                                                newItems[index] = {
                                                  ...newItems[index],
                                                  dispensedQty: isNaN(val) ? 0 : val
                                                };
                                                setActiveItems(newItems);
                                              }}
                                              className={`h-7 w-14 text-center text-xs font-semibold px-1 py-0 ${exceedsStock || exceedsPrescribed || item.dispensedQty < 1
                                                ? 'border-rose-500 focus-visible:ring-rose-500 text-rose-600'
                                                : 'border-slate-200'
                                                }`}
                                            />
                                          </div>
                                        ) : (
                                          <span className="text-slate-400 font-mono text-xs">—</span>
                                        )}
                                      </td>
                                      {!isDoctorHandled && (
                                        <td className="py-2.5 px-3 text-right align-middle whitespace-nowrap font-semibold text-slate-900">
                                          ₹{itemCost}
                                        </td>
                                      )}
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>

                            {/* Medicine Total Summary Row */}
                            {!isDoctorHandled && (
                              <div className="bg-slate-50 border-t border-slate-200 px-3.5 py-2.5 flex justify-between items-center text-xs">
                                <span className="font-medium text-slate-600">Medicine Total</span>
                                <span className="font-bold text-slate-900 text-sm">
                                  ₹{activeItems.reduce((sum, item) => sum + (item.isDispensed ? (item.dispensedQty || 0) * (item.unitPrice || 0) : 0), 0)}
                                </span>
                              </div>
                            )}
                          </div>
                        ) : (
                          <p className="text-xs text-slate-500 p-3 text-center bg-white border border-slate-200 rounded-lg">No medicines prescribed.</p>
                        )}

                        {activeItems.some(item => item.isDispensed && (item.dispensedQty < 1 || item.dispensedQty > item.prescribedQty || item.dispensedQty > item.availableStock)) && (
                          <div className="text-xs text-rose-600 bg-rose-50 border border-rose-200 rounded-lg p-2 flex items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <span>Please resolve quantity or stock errors before completing dispensing.</span>
                          </div>
                        )}

                        <Button
                          onClick={handleCompleteDispensing}
                          loading={isDispensing}
                          loadingText="Dispensing..."
                          disabled={activeItems.some(item => item.isDispensed && (item.dispensedQty < 1 || item.dispensedQty > item.prescribedQty || item.dispensedQty > item.availableStock))}
                          className="w-full bg-teal-600 hover:bg-teal-700 h-9 font-medium text-sm"
                        >
                          Complete Dispensing
                        </Button>
                      </div>
                    ) : (
                      <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center justify-between text-emerald-800">
                        <span className="text-sm font-medium flex items-center gap-2"><CheckCircle className="w-4 h-4" /> Medicines Processed</span>
                      </div>
                    )}
                  </DrawerSection>

                  <DrawerSection title="2. Payment">
                    {isDoctorHandled ? (
                      <div className="p-4 bg-indigo-50 border border-indigo-200 rounded-lg flex items-center justify-between text-indigo-800">
                        <span className="text-sm font-medium flex items-center gap-2"><CheckCircle className="w-4 h-4 text-indigo-600" /> Payment Not Required</span>
                      </div>
                    ) : (
                      <>
                        {visitPayments.length > 0 && (
                          <div className="mb-4 space-y-2">
                            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-500">Payments</h4>
                            <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 overflow-hidden shadow-xs">
                              {visitPayments.map((p, idx) => (
                                <div key={p.id || idx} className="p-3 flex justify-between items-start gap-2">
                                  <div className="space-y-0.5 flex-1 min-w-0">
                                    <div className="flex items-center gap-2">
                                      <span className="font-semibold text-slate-800 text-sm">{p.method}</span>
                                      <span className="text-[11px] text-slate-400">
                                        {new Date(p.createdAt || p.date).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                      </span>
                                    </div>
                                    {p.notes && (
                                      <p className="text-xs text-slate-600 italic break-words">{p.notes}</p>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span className="font-bold text-slate-900 text-sm">₹{p.amount}</span>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      loading={printingDocKey === `receipt:${p.id}`}
                                      loadingText="Opening..."
                                      onClick={() => handlePrintDocument('receipt', p.id)}
                                      title="Print Receipt for this payment"
                                      className="h-7 px-2 text-teal-600 hover:bg-teal-50 text-xs flex items-center gap-1"
                                    >
                                      <Receipt className="w-3.5 h-3.5" />
                                      <span className="hidden sm:inline">Receipt</span>
                                    </Button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {isPaymentStep ? (
                          <div className="space-y-5 bg-white p-5 rounded-xl border border-slate-200 shadow-xs">
                            <div className="space-y-2 text-xs">
                              <div className="flex justify-between text-slate-600">
                                <span>Consultation Fee</span>
                                <span className="font-medium text-slate-800">₹{Number((activeProcessVisit?.consultationFee || 0).toFixed(2))}</span>
                              </div>
                              <div className="flex justify-between text-slate-600">
                                <span>Treatment Fee</span>
                                <span className="font-medium text-slate-800">₹{Number((activeProcessVisit?.treatmentFee || 0).toFixed(2))}</span>
                              </div>
                              <div className="flex justify-between text-slate-600">
                                <span>Medicine Cost</span>
                                <span className="font-medium text-slate-800">
                                  ₹{Number((activeProcessVisit?.medicineCost || 0).toFixed(2))}
                                </span>
                              </div>
                              {discount > 0 && (
                                <div className="flex justify-between items-center bg-amber-50/90 text-amber-800 border border-amber-200/80 rounded-md px-2.5 py-1.5">
                                  <div className="flex items-center gap-1.5">
                                    <Tag className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                    <span className="font-semibold text-xs">
                                      Doctor Discount
                                      {activeProcessVisit?.discountReason && (
                                        <span className="text-[11px] text-amber-700 font-normal ml-1">
                                          ({activeProcessVisit.discountReason})
                                        </span>
                                      )}
                                    </span>
                                  </div>
                                  <span className="font-bold text-amber-900 text-xs">-₹{Number(discount.toFixed(2))}</span>
                                </div>
                              )}
                              {roundOff !== 0 && (
                                <div className="flex justify-between text-slate-500 text-[11px] italic">
                                  <span>Round Off</span>
                                  <span>{roundOff > 0 ? `+₹${roundOff.toFixed(2)}` : `-₹${Math.abs(roundOff).toFixed(2)}`}</span>
                                </div>
                              )}
                              <div className="pt-2 border-t border-slate-100 flex justify-between font-semibold text-slate-900 text-sm">
                                <span>Total Due</span>
                                <span>₹{amountDue}</span>
                              </div>
                              <div className="flex justify-between font-semibold text-emerald-600 text-sm">
                                <span>Total Paid</span>
                                <span>₹{totalPaid}</span>
                              </div>
                              <div className="pt-2 border-t border-slate-100 flex justify-between font-bold text-slate-900 text-base">
                                <span>Balance</span>
                                <span>₹{balance}</span>
                              </div>
                            </div>

                            <div className="pt-4 border-t border-slate-100 space-y-4">
                              <h4 className="text-sm font-semibold text-slate-900">Add Payment</h4>
                              <div>
                                <label className="text-xs font-medium text-slate-600 block mb-1">Payment Amount (₹)</label>
                                <Input
                                  type="number"
                                  min="1"
                                  max={balance}
                                  placeholder={`Max ₹${balance}`}
                                  value={paymentAmount}
                                  onKeyDown={(e) => {
                                    if (e.key === 'ArrowUp' && Number(paymentAmount) >= balance) {
                                      e.preventDefault();
                                    }
                                  }}
                                  onChange={(e) => {
                                    isPaymentManuallyEditedRef.current = true;
                                    if (e.target.value === '') {
                                      setPaymentAmount('');
                                    } else {
                                      const num = Number(e.target.value);
                                      if (isNaN(num)) {
                                        setPaymentAmount('');
                                      } else if (balance > 0 && num > balance) {
                                        setPaymentAmount(balance);
                                      } else if (num < 0) {
                                        setPaymentAmount(0);
                                      } else {
                                        setPaymentAmount(num);
                                      }
                                    }
                                  }}
                                />
                              </div>

                              <PaymentMethodSelector value={activeMethod} onChange={setActiveMethod} />

                              {/* Dynamic Partial Payment Reason */}
                              {paymentAmount !== '' && Number(paymentAmount) > 0 && Number(paymentAmount) < balance && (
                                <div className="space-y-3 p-3 bg-amber-50/70 rounded-lg border border-amber-200">
                                  <label className="text-xs font-semibold text-amber-900 block">
                                    Reason for Partial Payment <span className="text-red-500">*</span>
                                  </label>
                                  <Select value={paymentReason} onValueChange={setPaymentReason}>
                                    <SelectTrigger className="bg-white border-amber-200 text-xs h-9">
                                      <SelectValue placeholder="Select reason..." />
                                    </SelectTrigger>
                                    <SelectContent>
                                      <SelectItem value="Patient requested partial payment">Patient requested partial payment</SelectItem>
                                      <SelectItem value="Will pay remaining amount later">Will pay remaining amount later</SelectItem>
                                      <SelectItem value="Financial difficulty">Financial difficulty</SelectItem>
                                      <SelectItem value="Insurance / reimbursement pending">Insurance / reimbursement pending</SelectItem>
                                      <SelectItem value="Other">Other</SelectItem>
                                    </SelectContent>
                                  </Select>

                                  {paymentReason === 'Other' && (
                                    <Input
                                      placeholder="Specify reason..."
                                      value={paymentReasonOther}
                                      onChange={(e) => setPaymentReasonOther(e.target.value)}
                                      className="bg-white border-amber-200 text-xs h-9"
                                    />
                                  )}

                                  <div>
                                    <label className="text-xs font-semibold text-amber-900 block mb-1">
                                      Alternative Phone Number <span className="text-red-500">*</span>
                                      <span className="text-[10px] font-normal text-amber-700 ml-1">(for pending balance follow-up)</span>
                                    </label>
                                    <Input
                                      type="tel"
                                      maxLength={10}
                                      placeholder="10-digit mobile number"
                                      value={altPhone}
                                      onChange={(e) => setAltPhone(e.target.value.replace(/\D/g, ''))}
                                      className="bg-white border-amber-200 text-xs h-9"
                                    />
                                  </div>
                                </div>
                              )}
                            </div>

                            <Button
                              onClick={handleMarkAsPaid}
                              disabled={
                                !activeMethod ||
                                paymentAmount === '' ||
                                Number(paymentAmount) <= 0 ||
                                Number(paymentAmount) > balance ||
                                (Number(paymentAmount) < balance && !paymentReason) ||
                                (Number(paymentAmount) < balance && paymentReason === 'Other' && !paymentReasonOther.trim()) ||
                                (Number(paymentAmount) < balance && altPhone.trim().length !== 10)
                              }
                              className="w-full bg-teal-600 hover:bg-teal-700 h-10 font-medium text-sm"
                            >
                              Add Payment
                            </Button>
                          </div>
                        ) : hasCompletedPayment ? (
                          <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center justify-between text-emerald-800">
                            <span className="text-sm font-medium flex items-center gap-2"><CheckCircle className="w-4 h-4" /> Payment Completed</span>
                          </div>
                        ) : (
                          <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-center text-slate-500 text-sm">
                            Complete dispensing first to unlock payment.
                          </div>
                        )}
                      </>
                    )}
                  </DrawerSection>

                  {(visitPayments.length > 0 || isWorkflowCompleted || isDoctorHandled) && (
                    <DrawerSection title="3. Documents & Print">
                      <div className="p-5 bg-white border border-slate-200 rounded-lg space-y-4">
                        <div className="flex items-center justify-between mb-4">
                          <div className="flex items-center gap-2">
                            {isWorkflowCompleted ? (
                              <>
                                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                                <span className="font-semibold text-sm text-emerald-700">Workflow Completed</span>
                              </>
                            ) : (
                              <>
                                <CheckCircle className="w-5 h-5 text-teal-600" />
                                <span className="font-semibold text-sm text-slate-800">
                                  Payment Recorded (Balance: ₹{balance})
                                </span>
                              </>
                            )}
                          </div>
                          {hasPrintedReceipt ? (
                            <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 text-xs py-0.5">
                              Receipt Printed
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="bg-teal-50 text-teal-800 border-teal-300 text-xs py-0.5">
                              Documents Ready
                            </Badge>
                          )}
                        </div>
                        <div className="flex gap-2 flex-wrap">
                          <Button
                            variant="outline"
                            loading={printingDocKey === 'invoice'}
                            loadingText="Generating..."
                            className="border-slate-300 text-slate-700 hover:bg-slate-50 font-medium shadow-xs"
                            onClick={() => handlePrintDocument('invoice')}
                            title="Print Tax Invoice"
                          >
                            <FileText className="w-4 h-4 mr-1.5 text-blue-600" />
                            Invoice
                          </Button>
                          <Button
                            variant="outline"
                            loading={printingDocKey === 'receipt'}
                            loadingText="Generating..."
                            className="border-slate-300 text-slate-700 hover:bg-slate-50 font-medium shadow-xs"
                            onClick={() => handlePrintDocument('receipt')}
                            title="Print Payment Receipt"
                          >
                            <Receipt className="w-4 h-4 mr-1.5 text-teal-600" />
                            Receipt
                          </Button>
                          <Button
                            variant="outline"
                            loading={printingDocKey === 'prescription'}
                            loadingText="Generating..."
                            className="border-slate-300 text-slate-700 hover:bg-slate-50 font-medium shadow-xs disabled:opacity-40 disabled:cursor-not-allowed"
                            onClick={() => handlePrintDocument('prescription')}
                            disabled={!hasPrescription}
                            title={hasPrescription ? "Print Prescription" : "No prescription available for this visit"}
                          >
                            <Pill className="w-4 h-4 mr-1.5 text-emerald-600" />
                            Prescription
                          </Button>
                          {activeProcessVisit && activeProcessPatient && (
                            <WhatsAppActionButton
                              type="PAYMENT_RECEIPT"
                              entityType="VISIT"
                              entityId={activeProcessVisit.id}
                              patientId={activeProcessPatient.id}
                              recipientName={activeProcessPatient.name}
                              recipientPhone={activeProcessPatient.phone}
                              paymentOwner={activeProcessVisit.paymentOwner}
                              preferredCommunicationChannel={activeProcessPatient.preferredCommunicationChannel}
                              whatsappAvailable={activeProcessPatient.whatsappAvailable}
                              variant="outline"
                              className="h-9 px-3"
                              label="Share Receipt"
                            />
                          )}
                          {activeProcessVisit && activeProcessPatient && (
                            <WhatsAppActionButton
                              type="PRESCRIPTION"
                              entityType="VISIT"
                              entityId={activeProcessVisit.id}
                              patientId={activeProcessPatient.id}
                              recipientName={activeProcessPatient.name}
                              recipientPhone={activeProcessPatient.phone}
                              preferredCommunicationChannel={activeProcessPatient.preferredCommunicationChannel}
                              whatsappAvailable={activeProcessPatient.whatsappAvailable}
                              variant="outline"
                              className="h-9 px-3"
                              label="Share Rx"
                              disabled={!hasPrescription}
                              title={hasPrescription ? "Share Prescription via WhatsApp" : "No prescription available for this visit"}
                            />
                          )}
                        </div>
                      </div>
                    </DrawerSection>
                  )}
                </>
              );
            })()}

          </div>

          <div className="border-t border-slate-200 bg-white p-4 shrink-0 flex flex-col gap-2 shadow-[0_-4px_12px_rgba(0,0,0,0.02)]">
            {(() => {
              const isDoctorHandled = activeProcessVisit?.paymentOwner === 'DOCTOR';
              const visitPayments = payments.filter(p => p.visitId === processVisitId);
              const totalPaid = visitPayments.reduce((sum, p) => sum + p.amount, 0);
              const discount = activeProcessVisit?.discount || 0;
              const rawGross = (activeProcessVisit?.consultationFee || 0) + (activeProcessVisit?.treatmentFee || 0) + (activeProcessVisit?.medicineCost || 0);
              const calculatedDue = Math.max(0, rawGross - discount);
              const rawDue = rawGross > 0 ? calculatedDue : (activeProcessVisit?.amountDue || 0);
              const amountDue = Math.round(rawDue);
              const balance = Math.max(0, amountDue - totalPaid);
              const hasPrescription = prescriptions.some(p => p.visitId === processVisitId && p.status === 'Finalized');
              const hasCompletedDispensing = dispensings.some(d => d.visitId === processVisitId);

              // Only true when payment is fully completed (or doctor handled) and dispensing is done
              const isWorkflowCompleted = isDoctorHandled
                ? (!hasPrescription || hasCompletedDispensing)
                : (activeProcessVisit?.status === 'COMPLETED' || ((!hasPrescription || hasCompletedDispensing) && balance <= 0));

              return (
                <Button
                  onClick={handleCloseProcessVisit}
                  className="w-full bg-teal-600 hover:bg-teal-700 text-white font-medium"
                >
                  {isWorkflowCompleted ? 'Done' : 'Close'}
                </Button>
              );
            })()}
          </div>
        </SheetContent>
      </Sheet>

      {/* Completed View Drawer */}
      <Sheet open={!!viewVisitId} onOpenChange={open => !open && setViewVisitId(null)}>
        <SheetContent side="right" className="w-[450px] sm:w-[700px] lg:w-[850px] p-0 flex flex-col bg-slate-50 h-full">
          <SheetTitle className="sr-only">View Visit</SheetTitle>
          <div className="h-16 px-6 border-b border-slate-200 bg-white flex flex-col justify-center shrink-0">
            <h2 className="text-lg font-semibold text-slate-900">Visit Details</h2>
          </div>

          <div className="flex-1 overflow-y-auto p-6">
            {viewVisitId && (
              <HistoricalVisitDetails
                visitId={viewVisitId}
                onViewHistory={() => {
                  const visit = visits.find(v => v.id === viewVisitId);
                  if (visit) setHistoryPatientId(visit.patientId);
                }}
              />
            )}
          </div>

          <div className="border-t border-slate-200 bg-white p-4 shrink-0">
            <Button variant="outline" onClick={() => setViewVisitId(null)} className="w-full">Close</Button>
          </div>
        </SheetContent>
      </Sheet>

      {/* Patient Details Dialog */}
      <Dialog open={!!historyPatientId} onOpenChange={open => !open && setHistoryPatientId(null)}>
        <DialogContent className="sm:max-w-[700px] h-[70vh] p-0 flex flex-col overflow-hidden bg-slate-50">
          <DialogHeader className="px-6 py-4 border-b border-slate-200 bg-white shrink-0">
            <DialogTitle>Patient Details</DialogTitle>
          </DialogHeader>
          <div className="flex-1 overflow-y-auto p-6">
            {historyPatientId && (() => {
              const patient = patients.find(p => p.id === historyPatientId);
              if (!patient) return null;

              return (
                <div className="space-y-6">
                  <PatientClinicalSummary
                    patientId={patient.id}
                    name={patient.name}
                    phone={patient.phone}
                    age={patient.age}
                    status={patient.status}
                    hideDetails={false}
                    photoUrl={patient.photoUrl}
                  />
                </div>
              );
            })()}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
