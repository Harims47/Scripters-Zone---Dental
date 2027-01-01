import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { useParams, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, CheckCircle2, Search, Info, Edit, Eye, FileText, Pill, Plus, Minus, Trash2, GripVertical, Printer, History, Clock, CreditCard, AlertCircle, Stethoscope, Download, Receipt } from 'lucide-react'
import { DndContext, MouseSensor, TouchSensor, KeyboardSensor, useSensor, useSensors, useDraggable, useDroppable } from '@dnd-kit/core'
import type { DragEndEvent } from '@dnd-kit/core'
import { ExternalDoctorAdviceModal } from '../components/consultation/ExternalDoctorAdviceModal'
import type { ExternalDoctorAdvice } from '../types/domain'
import { formatDateDMY } from '../lib/dateFormat'
import { getPatientPendingVisitsSummary } from '../lib/paymentStatus'

import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { Textarea } from '../components/ui/textarea'
import { Label } from '../components/ui/label'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '../components/ui/dialog'
import { Sheet, SheetContent, SheetTitle } from '../components/ui/sheet'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Badge } from '../components/ui/badge'
import { ReasonForVisitSelector } from '../components/common/ReasonForVisitSelector'
import { parseReasonForVisit } from '../constants/visitReasons'

import { TreatmentPlanUI } from '../components/consultation/TreatmentPlanUI'
import { PatientAvatar } from '../components/patients/PatientPhotoModal'
import { HistoricalVisitDetails } from '../components/history/HistoricalVisitDetails'
import { formatTeethLabel, parseTeeth } from '../lib/toothMetadata'
import type { PrescriptionLineItem } from '../components/prescription/prescription-components'
import { PaymentMethodSelector, type PaymentMethod } from '../components/payment/payment-components'
import { MEDICINE_CATEGORIES } from '../lib/medicine-categories'
import type { Medicine } from '../lib/mock-data'
import { WhatsAppActionButton } from '../components/communication/WhatsAppActionButton'

import { useClinicContext } from '../context/ClinicContext'
import { useAuth } from '../context/AuthContext'
import { api, API_BASE_URL } from '../lib/api'
import { cn } from '../lib/utils'
import Swal from 'sweetalert2'
import withReactContent from 'sweetalert2-react-content'

const MySwal = withReactContent(Swal)

// ── Inline prescription sub-components (avoids Dialog portal DnD issues) ──

function MedBadge({ categoryId }: { categoryId: string }) {
  const cat = MEDICINE_CATEGORIES[categoryId]
  if (!cat) return null
  return (
    <Badge variant="outline" className={cn(cat.bgClass, cat.textClass, cat.borderClass, 'font-medium text-[10px] uppercase tracking-wider')}>
      <span className={cn('w-1.5 h-1.5 rounded-full mr-1.5', cat.dotClass)} />
      {cat.displayName}
    </Badge>
  )
}

function DraggableMedItem({ medicine, onAdd }: { medicine: Medicine; onAdd: (med: Medicine) => void }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: medicine.id, data: medicine })
  const style = transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined
  return (
    <div
      ref={setNodeRef}
      style={style}
      {...listeners}
      {...attributes}
      className={cn(
        'flex items-center p-3 bg-white border rounded-lg shadow-sm select-none gap-2 transition-colors hover:border-indigo-300 cursor-grab active:cursor-grabbing',
        isDragging && 'opacity-50 ring-2 ring-indigo-400 z-50'
      )}
    >
      <GripVertical className="h-4 w-4 text-slate-300 shrink-0" />
      <div className="flex-1 min-w-0">
        <div className="font-semibold text-slate-900 text-sm leading-tight">{medicine.name}</div>
        <div className="text-xs text-slate-400 mt-0.5">{medicine.form} · {medicine.unit}</div>
        <div className="mt-1"><MedBadge categoryId={medicine.categoryId} /></div>
      </div>
      <Button
        variant="ghost"
        size="sm"
        className="shrink-0 h-8 text-indigo-600 hover:text-indigo-700 hover:bg-indigo-50 font-semibold"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => { e.stopPropagation(); onAdd(medicine) }}
      >
        <Plus className="h-4 w-4 mr-1" /> Add
      </Button>
    </div>
  )
}

function PrescriptionDropArea({ children }: { children: React.ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: 'rx-drop' })
  return (
    <div
      ref={setNodeRef}
      className={cn(
        'flex-1 flex flex-col rounded-xl border-2 transition-all duration-150 min-h-[300px] p-3 overflow-y-auto',
        isOver ? 'border-indigo-400 bg-indigo-50/40 border-dashed' : 'border-transparent bg-slate-50'
      )}
    >
      {children}
    </div>
  )
}

const DURATION_OPTIONS = ['1 day', '2 days', '3 days', '5 days', '7 days', '10 days', '14 days', '15 days', '20 days', '21 days', '30 days']
const INSTRUCTION_OPTIONS = [
  'Before Breakfast',
  'After Breakfast',
  'Before Lunch',
  'After Lunch',
  'Before Dinner',
  'After Dinner',
]
// Forms that show '-' for Duration and hide meal-timing pills (Instructions optional text only).
// All other dosage forms (Tablet, Capsule, Syrup, Liquid, Mouthwash, etc.) show Duration and Meal Instructions.
const NO_DURATION_AND_MEAL_FORM_REGEX = /\b(gel|ointment|cream|paste|injection|inj|tube|strip|box|other|toothbrush|tooth\s*brush|brush|toothpaste|floss)\b/i
// Liquids/bottles and non-duration items dispense as 1 unit; oral tablets/capsules/custom pill forms multiply by days × doses/day.
const NON_MULTIPLIED_QTY_FORM_REGEX = /\b(gel|ointment|cream|paste|injection|inj|tube|strip|box|other|toothbrush|tooth\s*brush|brush|toothpaste|floss|syrup|liquid|mouthwash|rinse|suspension|solution|drops?|ml)\b/i

function isNonMealItem(form?: string, dosage?: string): boolean {
  const src = `${form || ''} ${dosage || ''}`.trim()
  return Boolean(src && NO_DURATION_AND_MEAL_FORM_REGEX.test(src))
}

function isNoDurationItem(form?: string, dosage?: string): boolean {
  const src = `${form || ''} ${dosage || ''}`.trim()
  return Boolean(src && NO_DURATION_AND_MEAL_FORM_REGEX.test(src))
}

function calculatePrescriptionQuantity(
  form: string | undefined,
  dosage: string | undefined,
  duration: string | undefined,
  instructions: string | undefined
): number {
  const combinedSource = `${form || ''} ${dosage || ''}`.trim()
  if (combinedSource && NON_MULTIPLIED_QTY_FORM_REGEX.test(combinedSource)) {
    return 1
  }

  // 1. Duration in days (e.g. '20 days' -> 20, '1 day' -> 1)
  const daysMatch = duration?.match(/(\d+)/)
  const days = daysMatch ? parseInt(daysMatch[1], 10) : 1

  // 2. Doses per day from meal instructions (e.g. After Lunch + After Dinner = 2)
  const instList = instructions
    ? instructions.split(',').map(s => s.trim()).filter(Boolean)
    : []

  const mealDoses = instList.filter(i => !i.includes('SOS'))
  const dosesPerDay = mealDoses.length > 0 ? mealDoses.length : 1

  // 3. Units per dose (only match explicit pill counts like "2" or "2 Tablets", never strengths like "425mg")
  const doseText = (dosage || form || '').trim()
  let unitsPerDose = 1
  if (doseText) {
    if (/(?:^|\s)(?:½|0\.5)(?:\s|$)/.test(doseText)) {
      unitsPerDose = 0.5
    } else if (/(?:^|\s)(?:1½|1\.5)(?:\s|$)/.test(doseText)) {
      unitsPerDose = 1.5
    } else {
      const explicitUnitMatch = doseText.match(/^(\d+)\s*(?:tab|tablet|tablets|cap|capsule|capsules|sachet|unit|units)?$/i)
      if (explicitUnitMatch) {
        unitsPerDose = parseInt(explicitUnitMatch[1], 10)
      }
    }
  }

  return Math.max(1, Math.ceil(unitsPerDose * dosesPerDay * days))
}

const CLINICAL_NOTE_TAGS = [
  'Routine Examination',
  'Mild Gingivitis',
  'Deep Caries',
  'Acute Pulpitis',
  'Calculus & Plaque',
  'Tooth Mobility',
  'Sensitivity',
  'Scaling Advised',
  'RCT Advised',
  'Extraction Advised'
]

function itemNeedsInstructions(
  item: Pick<PrescriptionLineItem, 'form' | 'dosage' | 'instructions' | 'customInstructions'>
): boolean {
  return !isNonMealItem(item.form, item.dosage) && !item.instructions?.trim() && !item.customInstructions?.trim()
}

function RxRow({
  item,
  showValidation = false,
  onUpdateField,
  onUpdateFields,
  onRemove
}: {
  item: PrescriptionLineItem;
  showValidation?: boolean;
  onUpdateField: (id: string, field: keyof PrescriptionLineItem, value: any) => void;
  onUpdateFields?: (id: string, updates: Partial<PrescriptionLineItem>) => void;
  onRemove: (id: string) => void
}) {
  const selectedInstructions = item.instructions
    ? item.instructions.split(',').map(s => s.trim()).filter(Boolean)
    : []

  const toggleInstruction = (inst: string) => {
    let next: string[]
    if (selectedInstructions.includes(inst)) {
      next = selectedInstructions.filter(i => i !== inst)
    } else {
      next = [...selectedInstructions, inst]
    }
    const joined = next.join(', ')

    // Automatically calculate and sync frequency based on meal instruction count
    let autoFreq = ''
    const mealCount = next.filter(i => !i.includes('SOS')).length
    if (next.some(i => i.includes('SOS'))) {
      autoFreq = mealCount > 0 ? `${mealCount === 1 ? 'Once daily' : mealCount === 2 ? 'Twice daily' : `${mealCount} times daily`} (SOS)` : 'SOS (As needed)'
    } else if (mealCount === 2) {
      autoFreq = 'Twice daily'
    } else if (mealCount === 3) {
      autoFreq = 'Three times daily'
    } else if (mealCount >= 4) {
      autoFreq = 'Four times daily'
    } else if (mealCount === 1) {
      if (next[0].includes('Dinner') || next[0].includes('Bedtime')) autoFreq = 'At bedtime'
      else autoFreq = 'Once daily'
    }

    // Auto-calculate quantity based on days and instructions
    const newQty = calculatePrescriptionQuantity(item.form, item.dosage, item.duration, joined)

    if (onUpdateFields) {
      onUpdateFields(item.id, {
        instructions: joined,
        frequency: autoFreq,
        quantity: newQty
      })
    } else {
      onUpdateField(item.id, 'instructions', joined)
      onUpdateField(item.id, 'frequency', autoFreq)
      onUpdateField(item.id, 'quantity', newQty)
    }
  }

  const hideMealInstructions = isNonMealItem(item.form, item.dosage)
  const hideDuration = isNoDurationItem(item.form, item.dosage)

  const handleDurationChange = (newDuration: string) => {
    const newQty = calculatePrescriptionQuantity(item.form, item.dosage, newDuration, item.instructions)
    if (onUpdateFields) {
      onUpdateFields(item.id, { duration: newDuration, quantity: newQty })
    } else {
      onUpdateField(item.id, 'duration', newDuration)
      onUpdateField(item.id, 'quantity', newQty)
    }
  }

  const isLowStock = item.currentStock <= (item.stockWarningLevel || 10)
  const missingRequiredInstructions = showValidation && itemNeedsInstructions(item)

  return (
    <div
      className={cn(
        'bg-white border rounded-xl p-4 shadow-sm space-y-3 transition-colors',
        missingRequiredInstructions ? 'border-rose-400 ring-1 ring-rose-200' : 'border-slate-200'
      )}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-semibold text-slate-900 text-sm">
            {item.name}
            <span className="text-slate-400 font-normal text-xs ml-1.5">
              {item.form ? `${item.form} • ` : ''}{item.unit}
            </span>
          </div>
          <div className="mt-1"><MedBadge categoryId={item.categoryId} /></div>
        </div>
        <Button variant="ghost" size="icon" className="h-7 w-7 text-slate-400 hover:text-rose-500 hover:bg-rose-50 shrink-0" onClick={() => onRemove(item.id)}>
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
      {/* Fields */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {/* Quantity */}
        <div className="space-y-1">
          <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide block">Qty</label>
          <div className="flex items-center border rounded-md overflow-hidden bg-slate-50">
            <button className="px-2 py-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors" onClick={() => onUpdateField(item.id, 'quantity', Math.max(1, item.quantity - 1))}><Minus className="h-3 w-3" /></button>
            <input
              className="w-full text-center text-sm font-semibold bg-transparent border-0 outline-none py-1.5"
              value={item.quantity}
              onChange={e => { const v = parseInt(e.target.value); if (!isNaN(v) && v >= 1) onUpdateField(item.id, 'quantity', v) }}
            />
            <button className="px-2 py-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors" onClick={() => onUpdateField(item.id, 'quantity', item.quantity + 1)}><Plus className="h-3 w-3" /></button>
          </div>
        </div>
        {/* Available Stock (Count only) */}
        <div className="space-y-1">
          <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">Available Stock</label>
          <div className={cn(
            "h-9 px-3 rounded-md border flex items-center justify-between text-xs font-semibold",
            isLowStock
              ? "bg-amber-50 text-amber-800 border-amber-200"
              : "bg-emerald-50 text-emerald-800 border-emerald-200"
          )}>
            <span className="font-bold text-sm">{item.currentStock}</span>
            <span className={cn(
              "text-[10px] uppercase font-bold px-1.5 py-0.5 rounded",
              isLowStock ? "bg-amber-100 text-amber-900" : "bg-emerald-100 text-emerald-900"
            )}>
              {isLowStock ? 'Low' : 'In Stock'}
            </span>
          </div>
        </div>
        {/* Duration */}
        <div className="space-y-1">
          <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">Duration</label>
          {hideDuration ? (
            <div className="h-9 px-3 rounded-md border bg-slate-50 border-slate-200 flex items-center justify-center text-sm font-semibold text-slate-400">
              -
            </div>
          ) : (
            <Select value={item.duration || ''} onValueChange={handleDurationChange}>
              <SelectTrigger className="h-9 bg-slate-50 text-sm">
                <SelectValue placeholder="Select..." />
              </SelectTrigger>
              <SelectContent>
                {DURATION_OPTIONS.map(o => <SelectItem key={o} value={o}>{o}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
        </div>
      </div>
      {/* Instructions (Meal-timing pills hidden for Brush / TUBE / BOX / STRIP / Injection) */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wide">
            {hideMealInstructions ? 'Instructions (Optional)' : 'Instructions (Select As Applicable)'}
          </label>
          {!hideMealInstructions && selectedInstructions.length > 0 && (
            <span className="text-[11px] text-indigo-700 font-semibold bg-indigo-50 px-2 py-0.5 rounded-full border border-indigo-100">
              {item.frequency || (selectedInstructions.length === 1 ? 'Once daily' : selectedInstructions.length === 2 ? 'Twice daily' : `${selectedInstructions.length} times daily`)}
            </span>
          )}
        </div>
        {!hideMealInstructions && (
          <div className="flex gap-1.5 flex-wrap">
            {INSTRUCTION_OPTIONS.map(o => {
              const isSelected = selectedInstructions.includes(o)
              return (
                <button
                  key={o}
                  type="button"
                  onClick={() => toggleInstruction(o)}
                  className={cn(
                    'text-xs px-2.5 py-1 rounded-full border transition-all flex items-center gap-1 font-medium cursor-pointer',
                    isSelected
                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                      : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-300 hover:text-indigo-600'
                  )}
                >
                  {isSelected && <span className="text-[10px]">✓</span>}
                  {o}
                </button>
              )
            })}
          </div>
        )}

        {/* Custom Instructions Input */}
        <div className="pt-0.5">
          <Input
            placeholder={
              hideMealInstructions
                ? 'Optional instructions (e.g. apply twice daily, stat, external use)...'
                : 'Custom instructions (e.g. take with milk, rinse after use)...'
            }
            value={item.customInstructions || ''}
            onChange={e => onUpdateField(item.id, 'customInstructions', e.target.value)}
            className="h-8 text-xs bg-slate-50 border-slate-200 placeholder:text-slate-400 focus:bg-white"
          />
        </div>
        {missingRequiredInstructions && (
          <p className="text-[11px] font-medium text-rose-600 flex items-center gap-1">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            Please select at least one timing instruction or enter custom instructions.
          </p>
        )}
      </div>
    </div>
  )
}

export function DoctorWorkspacePage() {
  const { id } = useParams<{ id: string }>()
  const patientId = id;
  const [searchParams] = useSearchParams()
  const visitId = searchParams.get('visitId')
  const navigate = useNavigate()

  const { visits, patients, consultations, prescriptions, medicines, saveConsultation, updateVisit, savePrescription, recordPayment, payments, queue, staff, assignDoctor, refreshClinicOperations, reloadInventory } = useClinicContext()
  const { currentUser } = useAuth()
  const isHeadDoctor = ['Head Doctor', 'Admin', 'Super Admin'].includes(currentUser?.role || '')

  // Canonical Entities
  const visit = visits.find(v => v.id === visitId)
  const patient = patients.find(p => p.id === (visit ? visit.patientId : patientId))
  const consultation = consultations.find(c => c.visitId === visitId)
  const prescription = prescriptions.find(p => p.visitId === visitId)
  const visitDoctor = staff.find(s => s.id === visit?.doctorId)

  const [treatmentModalOpen, setTreatmentModalOpen] = useState(false)
  const initialModalTreatmentFee = useRef<number>(0)
  const rollbackTreatmentPlan = useRef<() => Promise<void>>(() => Promise.resolve())
  const [treatmentZeroReason, setTreatmentZeroReason] = useState<string>('')
  const [treatmentModalInitialEdit, setTreatmentModalInitialEdit] = useState(false)
  const [treatmentModalInitialView, setTreatmentModalInitialView] = useState<'planning' | 'imaging' | 'sessions'>('planning')
  const [treatmentModalTargetItemId, setTreatmentModalTargetItemId] = useState<string | null>(null)
  const [treatmentModalTargetSessionId, setTreatmentModalTargetSessionId] = useState<string | null>(null)
  const [viewTreatmentModalOpen, setViewTreatmentModalOpen] = useState(false)
  const [consultationModalOpen, setConsultationModalOpen] = useState(false)
  const [viewConsultationModalOpen, setViewConsultationModalOpen] = useState(false)
  const [prescriptionModalOpen, setPrescriptionModalOpen] = useState(false)
  const [showRxValidation, setShowRxValidation] = useState(false)
  const [viewPrescriptionModalOpen, setViewPrescriptionModalOpen] = useState(false)
  const [completeModalOpen, setCompleteModalOpen] = useState(false)
  const [transferModalOpen, setTransferModalOpen] = useState(false)
  const [transferDoctorId, setTransferDoctorId] = useState<string>('')
  const [isSavingConsultation, setIsSavingConsultation] = useState(false)
  const [isSavingPrescription, setIsSavingPrescription] = useState(false)
  const [isCheckingCompletion, setIsCheckingCompletion] = useState(false)
  const [isCompletingVisit, setIsCompletingVisit] = useState(false)
  const [isTransferring, setIsTransferring] = useState(false)
  const [isPrintingRx, setIsPrintingRx] = useState(false)
  const [isDownloadingInvoice, setIsDownloadingInvoice] = useState(false)
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false)
  const [viewingHistoricalVisitId, setViewingHistoricalVisitId] = useState<string | null>(null)

  const isVisitAtReception = useMemo(() => {
    const s = (visit?.status || '').toLowerCase().trim();
    return s === 'ready at reception' ||
      s === 'ready for reception' ||
      s === 'ready for payment' ||
      s === 'completed' ||
      s === 'paid' ||
      searchParams.get('editTreatment') === 'true';
  }, [visit?.status, searchParams])

  // External Doctor Advice & Medical Clearance State
  const [externalAdviceModalOpen, setExternalAdviceModalOpen] = useState(false)
  const [externalAdvices, setExternalAdvices] = useState<ExternalDoctorAdvice[]>([])

  const fetchExternalAdvices = useCallback(async () => {
    if (!visitId) return
    try {
      const res = await api.get<ExternalDoctorAdvice[]>(`/api/external-advice/visit/${visitId}`)
      setExternalAdvices(Array.isArray(res) ? res : [])
    } catch (err) {
      console.error('Failed to load external advice:', err)
    }
  }, [visitId])

  useEffect(() => {
    fetchExternalAdvices()
  }, [fetchExternalAdvices])

  // Consultation state
  const [reason, setReason] = useState(visit?.reasonForVisit || '')
  const [notes, setNotes] = useState('')

  const plannedProceduresList = useMemo(() => {
    const list: string[] = []
    if (consultation?.reasonForVisit) list.push(consultation.reasonForVisit)
    if (reason && !list.includes(reason)) list.push(reason)
    return list
  }, [consultation?.reasonForVisit, reason])

  // Payment Ownership & Collection State
  const [paymentOwner, setPaymentOwner] = useState<'RECEPTION' | 'DOCTOR'>('RECEPTION')
  const [doctorPaymentModalOpen, setDoctorPaymentModalOpen] = useState(false)
  const [doctorPaymentMethod, setDoctorPaymentMethod] = useState<PaymentMethod>('Cash')
  const [doctorPaymentAmount, setDoctorPaymentAmount] = useState<string>('')
  const [doctorPaymentNotes, setDoctorPaymentNotes] = useState<string>('')
  const [isProcessingPayment, setIsProcessingPayment] = useState(false)

  const [consultationFee, setConsultationFee] = useState<number>(500)
  const [treatmentFee, setTreatmentFee] = useState<number>(0)
  const [consultationZeroReason, setConsultationZeroReason] = useState<string>('')
  const [consultationZeroError, setConsultationZeroError] = useState<string>('')
  const [isConsultationZeroFeeModalOpen, setIsConsultationZeroFeeModalOpen] = useState(false)

  // Audit Amount & Receipt State (Doctor Workspace Only)
  const [auditAmount, setAuditAmount] = useState<string>(() => {
    if (visit?.auditAmount && visit.auditAmount > 0) return String(visit.auditAmount);
    return visitId ? localStorage.getItem(`audit_amount_${visitId}`) || '' : '';
  })
  const [isDownloadingReceipt, setIsDownloadingReceipt] = useState(false)

  useEffect(() => {
    if (visit?.auditAmount && visit.auditAmount > 0) {
      setAuditAmount(String(visit.auditAmount));
    }
  }, [visit?.auditAmount]);

  const handleAuditAmountChange = async (val: string) => {
    setAuditAmount(val)
    if (visitId) {
      const numVal = val && !isNaN(Number(val)) && Number(val) > 0 ? Number(val) : null;
      if (numVal) {
        localStorage.setItem(`audit_amount_${visitId}`, val)
      } else {
        localStorage.removeItem(`audit_amount_${visitId}`)
      }
      try {
        await api.patch(`/api/visits/${visitId}`, { auditAmount: numVal });
      } catch (e) {
        console.error('Failed to sync auditAmount to visit:', e);
      }
    }
  }

  const patientPendingSummary = useMemo(() => {
    const summary = getPatientPendingVisitsSummary({
      patientId: patient?.id,
      visits,
      payments,
      excludeActiveVisitId: visitId,
    });
    const otherVisits = summary.pendingVisits.filter(pv => pv.visitId !== visitId);
    return {
      pendingBalance: otherVisits.reduce((sum, pv) => sum + pv.balance, 0),
      totalBilled: otherVisits.reduce((sum, pv) => sum + pv.totalDue, 0),
      totalPaid: otherVisits.reduce((sum, pv) => sum + pv.totalPaid, 0),
      pendingVisitsCount: otherVisits.length,
      pendingVisits: otherVisits,
    };
  }, [patient?.id, visitId, visits, payments])

  const handleDownloadReceipt = async (customAmt?: number) => {
    if (!visitId) {
      alert('Visit ID is missing.')
      return
    }
    const amtToUse = customAmt !== undefined ? customAmt : (auditAmount ? parseFloat(auditAmount) : undefined)
    setIsDownloadingReceipt(true)
    try {
      const url = `${API_BASE_URL}/api/documents/receipt/${visitId}${amtToUse && amtToUse > 0 ? `?auditAmount=${encodeURIComponent(amtToUse)}` : ''}`
      const response = await fetch(url, {
        method: 'GET',
        credentials: 'include'
      })
      if (!response.ok) {
        let errorMsg = 'Failed to generate receipt PDF'
        try {
          const errJson = await response.json()
          if (errJson.error) errorMsg = errJson.error
        } catch (_) {
          // not json
        }
        throw new Error(errorMsg)
      }
      const blob = await response.blob()
      const blobUrl = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = blobUrl
      a.download = amtToUse && amtToUse > 0 ? `receipt_audit_₹${amtToUse}.pdf` : `receipt_${visitId.substring(0, 8)}.pdf`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => window.URL.revokeObjectURL(blobUrl), 2000)
    } catch (err: any) {
      console.error('Error downloading receipt:', err)
      alert(err.message || 'Could not download receipt PDF')
    } finally {
      setIsDownloadingReceipt(false)
    }
  }

  const handleDownloadInvoice = async () => {
    if (!visitId) {
      alert('Visit ID is missing.')
      return
    }
    setIsDownloadingInvoice(true)
    try {
      const url = `${API_BASE_URL}/api/documents/invoice/${visitId}`
      const response = await fetch(url, {
        method: 'GET',
        credentials: 'include'
      })
      if (!response.ok) {
        let errorMsg = 'Failed to generate invoice PDF'
        try {
          const errJson = await response.json()
          if (errJson.error) errorMsg = errJson.error
        } catch (_) { }
        throw new Error(errorMsg)
      }
      const blob = await response.blob()
      const blobUrl = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = blobUrl
      a.download = `invoice_${visitId.substring(0, 8)}.pdf`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => window.URL.revokeObjectURL(blobUrl), 2000)
    } catch (err: any) {
      console.error('Error downloading invoice:', err)
      alert(err.message || 'Could not download invoice PDF')
    } finally {
      setIsDownloadingInvoice(false)
    }
  }

  // Prescription State
  const [activePrescription, setActivePrescription] = useState<PrescriptionLineItem[]>([])
  const [medSearch, setMedSearch] = useState('')

  // Local Treatment Plan State for preview
  const [treatmentPlan, setTreatmentPlan] = useState<any>(null)

  useEffect(() => {
    if (visit?.paymentOwner) {
      setPaymentOwner(visit.paymentOwner);
    }
  }, [visit?.paymentOwner]);

  useEffect(() => {
    if (patientId) {
      api.get<any>(`/api/patients/${patientId}/treatment-plan`)
        .then(res => setTreatmentPlan(res))
        .catch(console.error)
    }
  }, [patientId, treatmentModalOpen]) // Re-fetch when treatment modal closes

  // Filter treatment procedures that were completed specifically for this active visit,
  // or had treatment sessions (sittings) conducted in this visit
  const currentVisitTreatments = useMemo(() => {
    if (!treatmentPlan?.items || !visitId) return []
    const visitTime = visit?.createdAt ? new Date(visit.createdAt).getTime() - 1000 : 0
    return treatmentPlan.items.filter((item: any) =>
      item.completedVisitId === visitId ||
      (item.sessions && item.sessions.some((s: any) => s.visitId === visitId)) ||
      (visitTime > 0 && item.createdAt && new Date(item.createdAt).getTime() >= visitTime)
    )
  }, [treatmentPlan, visitId, visit?.createdAt])

  const hasTreatmentRecordForVisit = useMemo(() => {
    return (
      currentVisitTreatments.length > 0 ||
      treatmentFee > 0 ||
      Boolean(treatmentZeroReason) ||
      Boolean((consultation as any)?.treatmentWaiverReason)
    );
  }, [currentVisitTreatments.length, treatmentFee, treatmentZeroReason, consultation]);

  // Unfinished treatments with pending sittings (for Ongoing Treatment banner)
  const pendingTreatments = useMemo(() => {
    if (!treatmentPlan?.items) return []
    const list: any[] = []
    for (const item of treatmentPlan.items) {
      if (item.status === 'Completed') continue
      const completedSessions = (item.sessions || []).filter((s: any) => s.status === 'Completed')
      const pendingSessions = (item.sessions || []).filter((s: any) => s.status === 'Planned' || s.status === 'In Progress')
      if (pendingSessions.length > 0) {
        const nextSession = pendingSessions[0]
        list.push({
          item,
          itemId: item.id,
          treatmentName: item.catalogItem?.name || item.treatmentName || 'Treatment Procedure',
          variant: item.catalogItem?.variant,
          toothNumber: item.toothNumber,
          totalSittings: Math.max(item.totalSittings || 1, (item.sessions || []).length),
          completedCount: completedSessions.length,
          nextSession
        })
      }
    }
    return list
  }, [treatmentPlan])

  const handleContinueTreatment = (itemId: string, sessionId?: string) => {
    setTreatmentModalTargetItemId(itemId)
    setTreatmentModalTargetSessionId(sessionId || null)
    setTreatmentModalInitialView('sessions')
    setTreatmentModalInitialEdit(false)
    setTreatmentModalOpen(true)
  }


  useEffect(() => {
    // If the consultation modal is currently open, DO NOT overwrite the doctor's in-progress changes with background poll data!
    if (consultationModalOpen) return;

    // Priority: Registration reason on visit takes precedence so updates from registration are immediately reflected
    const effectiveReason = visit?.reasonForVisit || consultation?.reasonForVisit || '';
    setReason(effectiveReason);

    if (consultation) {
      // Clinical notes strictly contains only clinical notes - strip legacy waiver strings if present
      const rawNotes = consultation.clinicalNotes || '';
      const cleanedNotes = rawNotes
        .replace(/\n?\[Consultation Fee Waiver Reason:[^\]]*\]/gi, '')
        .replace(/\n?\[Treatment Fee Waiver Reason:[^\]]*\]/gi, '')
        .trim();
      setNotes(cleanedNotes);

      setConsultationFee(consultation.consultationFee !== undefined ? consultation.consultationFee : 500)
      const effectiveTreatmentFee = (consultation as any).treatmentFee ?? visit?.treatmentFee ?? 0;
      setTreatmentFee(Number(effectiveTreatmentFee) || 0)

      // Waiver reasons strictly as separate fields
      const legacyConsultZeroMatch = rawNotes.match(/\[Consultation Fee Waiver Reason:\s*([^\]]+)\]/i);
      const initialConsultReason = consultation.consultationWaiverReason || (legacyConsultZeroMatch ? legacyConsultZeroMatch[1].trim() : '');
      setConsultationZeroReason(initialConsultReason);

      const legacyTreatZeroMatch = rawNotes.match(/\[Treatment Fee Waiver Reason:\s*([^\]]+)\]/i);
      const initialTreatReason = (consultation as any).treatmentWaiverReason || (legacyTreatZeroMatch ? legacyTreatZeroMatch[1].trim() : '');
      setTreatmentZeroReason(initialTreatReason);
    } else if (visit) {
      // FRESH VISIT FOR THIS PATIENT: NEVER CARRY OVER PREVIOUS CONSULTATION DETAILS!
      setNotes('')
      setConsultationFee(visit.consultationFee !== undefined && visit.consultationFee !== null ? visit.consultationFee : 500)
      setTreatmentFee(Number(visit.treatmentFee) || 0)
      setConsultationZeroReason('')
      setTreatmentZeroReason('')
    } else {
      setNotes('')
      setConsultationFee(500)
      setTreatmentFee(0)
      setConsultationZeroReason('')
      setTreatmentZeroReason('')
    }
  }, [visitId, consultation?.id, consultation?.clinicalNotes, consultation?.consultationFee, consultation?.reasonForVisit, visit?.reasonForVisit, visit?.consultationFee, visit?.treatmentFee, consultationModalOpen])

  const handleOpenConsultationModal = () => {
    // Ensure form fields are fresh from visit/consultation on modal open
    const effectiveReason = visit?.reasonForVisit || consultation?.reasonForVisit || '';
    setReason(effectiveReason);

    if (consultation) {
      const rawNotes = consultation.clinicalNotes || '';
      const cleanedNotes = rawNotes
        .replace(/\n?\[Consultation Fee Waiver Reason:[^\]]*\]/gi, '')
        .replace(/\n?\[Treatment Fee Waiver Reason:[^\]]*\]/gi, '')
        .trim();
      setNotes(cleanedNotes);
      setConsultationFee(consultation.consultationFee !== undefined ? consultation.consultationFee : 500);
      const effectiveTreatmentFee = (consultation as any).treatmentFee ?? visit?.treatmentFee ?? 0;
      setTreatmentFee(Number(effectiveTreatmentFee) || 0);

      const legacyConsultZeroMatch = rawNotes.match(/\[Consultation Fee Waiver Reason:\s*([^\]]+)\]/i);
      const initialConsultReason = consultation.consultationWaiverReason || (legacyConsultZeroMatch ? legacyConsultZeroMatch[1].trim() : '');
      setConsultationZeroReason(initialConsultReason);

      const legacyTreatZeroMatch = rawNotes.match(/\[Treatment Fee Waiver Reason:\s*([^\]]+)\]/i);
      const initialTreatReason = (consultation as any).treatmentWaiverReason || (legacyTreatZeroMatch ? legacyTreatZeroMatch[1].trim() : '');
      setTreatmentZeroReason(initialTreatReason);
    } else if (visit) {
      setNotes('');
      setConsultationFee(visit.consultationFee !== undefined && visit.consultationFee !== null ? visit.consultationFee : 500);
      setTreatmentFee(Number(visit.treatmentFee) || 0);
      setConsultationZeroReason('');
      setTreatmentZeroReason('');
    }

    setConsultationModalOpen(true);
  };

  const calculatedMedicineCost = useMemo(() => {
    const rxItems = (prescription?.items && prescription.items.length > 0) ? prescription.items : activePrescription;
    const raw = rxItems.reduce((sum: number, item: any) => {
      const medId = item.medicineId || item.id;
      const med = medicines.find(m => m.id === medId);
      const unitPrice = med?.unitPrice || 0;
      return sum + (Number(item.quantity || 0) * unitPrice);
    }, 0);
    return Math.round(raw * 100) / 100;
  }, [prescription, activePrescription, medicines]);

  const totalCalculatedDue = useMemo(() => {
    const raw = (consultationFee || 0) + (treatmentFee || 0) + calculatedMedicineCost;
    return Math.round(raw);
  }, [consultationFee, treatmentFee, calculatedMedicineCost]);

  const visitPayments = useMemo(() => {
    return (payments || []).filter(p => p.visitId === visitId);
  }, [payments, visitId]);

  const totalPaid = useMemo(() => {
    return visitPayments.reduce((sum: number, p: any) => sum + p.amount, 0);
  }, [visitPayments]);

  const remainingBalance = useMemo(() => {
    const effectiveDue = totalCalculatedDue > 0 ? totalCalculatedDue : Math.round(visit?.amountDue || 0);
    return Math.max(0, effectiveDue - totalPaid);
  }, [totalCalculatedDue, visit?.amountDue, totalPaid]);


  const resetPrescriptionToSaved = useCallback(() => {
    if (prescription && prescription.items) {
      const mappedItems = prescription.items.map(item => {
        const med = medicines.find(m => m.id === item.medicineId)
        const parts = (item.instructions || '').split(' | ')
        const standardInst = parts[0] || ''
        const customInst = parts.length > 1 ? parts.slice(1).join(' | ') : ''

        return {
          id: item.medicineId,
          name: med?.name || 'Unknown',
          categoryId: med?.categoryId || 'cat1',
          form: med?.form || 'Other',
          unit: med?.unit || 'Units',
          stockWarningLevel: med?.stockWarningLevel || 0,
          currentStock: med?.currentStock || 0,
          unitPrice: med?.unitPrice || 0,
          quantity: item.quantity,
          dosage: item.dosage,
          frequency: item.frequency,
          duration: item.duration,
          instructions: standardInst,
          customInstructions: customInst
        }
      })
      setActivePrescription(mappedItems as any[])
    } else {
      setActivePrescription([])
    }
    setMedSearch('')
  }, [prescription, medicines])

  useEffect(() => {
    if (prescriptionModalOpen) return;
    resetPrescriptionToSaved()
  }, [resetPrescriptionToSaved, prescriptionModalOpen])

  const handleOpenPrescriptionModal = () => {
    reloadInventory().catch(console.error)
    resetPrescriptionToSaved()
    setShowRxValidation(false)
    setPrescriptionModalOpen(true)
  }

  const handleClosePrescriptionModal = () => {
    resetPrescriptionToSaved()
    setShowRxValidation(false)
    setPrescriptionModalOpen(false)
  }

  const handlePrintPrescription = async () => {
    setIsPrintingRx(true);
    try {
      const response = await fetch(`${API_BASE_URL}/api/documents/prescription/${visitId}`, {
        method: 'GET',
        credentials: 'include'
      });
      if (!response.ok) throw new Error('Failed to generate prescription');
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      window.open(url, '_blank');
      setTimeout(() => window.URL.revokeObjectURL(url), 1000);
    } catch (err) {
      console.error(err);
    } finally {
      setIsPrintingRx(false);
    }
  };

  const rxSensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 100, tolerance: 5 } }),
    useSensor(KeyboardSensor)
  )

  if (!patient || !visit) {
    return (
      <div className="p-8 max-w-4xl mx-auto text-center">
        <h2 className="text-xl font-bold text-slate-800">Invalid Visit Context</h2>
        <p className="text-slate-500 mt-2">Could not load the requested visit details.</p>
        <Button onClick={() => navigate('/queue')} className="mt-6">Return to Queue</Button>
      </div>
    )
  }

  const patientVisits = visits.filter(v => v.patientId === patient.id)
  const hasPastCompletedVisit = patientVisits.some(v => v.id !== visit.id && v.status === 'COMPLETED')
  const patientType = hasPastCompletedVisit ? 'Existing Patient' : 'New Patient'

  // --- Handlers ---
  const handleSaveConsultation = async () => {
    if (visitId && !isSavingConsultation) {
      if (consultationFee === 0 && !consultationZeroReason.trim()) {
        setIsConsultationZeroFeeModalOpen(true);
        return;
      }
      setIsSavingConsultation(true);
      try {
        const effectiveTreatmentFee = treatmentFee > 0 ? treatmentFee : (visit?.treatmentFee || 0);
        const res = await saveConsultation(visitId, {
          reasonForVisit: reason,
          clinicalNotes: notes.trim(),
          consultationFee,
          treatmentFee: effectiveTreatmentFee,
          consultationWaiverReason: consultationFee === 0 ? consultationZeroReason.trim() : null,
          treatmentWaiverReason: effectiveTreatmentFee === 0 ? treatmentZeroReason.trim() : null
        });
        if (res && !res.success) {
          alert(res.error || 'Failed to save consultation');
          return;
        }
        try {
          await refreshClinicOperations();
        } catch (e) {
          console.error('Failed to refresh clinic operations after consultation save:', e);
        }
        setConsultationModalOpen(false);
      } finally {
        setIsSavingConsultation(false);
      }
    }
  };

  const rxItemsMissingInstructions = activePrescription.filter(itemNeedsInstructions)

  const handleSavePrescription = async () => {
    if (!visitId || activePrescription.length === 0) {
      setPrescriptionModalOpen(false)
      return
    }
    if (rxItemsMissingInstructions.length > 0) {
      setShowRxValidation(true)
      return
    }
    if (isSavingPrescription) return
    setIsSavingPrescription(true)
    try {
      const result = await savePrescription({
        visitId,
        doctorId: visit.doctorId || '',
        status: 'Finalized',
        notes: '',
        items: activePrescription.map(item => {
          const combinedInstructions = [
            item.instructions?.trim(),
            item.customInstructions?.trim()
          ].filter(Boolean).join(' | ');

          return {
            medicineId: item.id,
            quantity: item.quantity,
            dosage: item.dosage,
            frequency: item.frequency || '',
            duration: item.duration,
            instructions: combinedInstructions || ''
          };
        })
      })
      if (result.success) {
        setShowRxValidation(false)
        setPrescriptionModalOpen(false)
      } else {
        alert('Failed to save prescription: ' + result.error)
      }
    } finally {
      setIsSavingPrescription(false)
    }
  }

  const handleComplete = async (ownerOverride?: 'RECEPTION' | 'DOCTOR') => {
    const activePaymentOwner = isHeadDoctor ? (ownerOverride || paymentOwner) : 'RECEPTION';
    if (visitId && !isCompletingVisit) {
      if (consultation && consultationFee === 0 && !consultationZeroReason.trim()) {
        setIsConsultationZeroFeeModalOpen(true);
        return;
      }
      setIsCompletingVisit(true);
      try {
        if (consultation) {
          const result = await saveConsultation(
            visitId,
            {
              reasonForVisit: reason || visit?.reasonForVisit || '',
              clinicalNotes: notes.trim(),
              consultationFee,
              treatmentFee,
              consultationWaiverReason: consultationFee === 0 ? consultationZeroReason.trim() : null,
              treatmentWaiverReason: treatmentFee === 0 ? treatmentZeroReason.trim() : null,
              auditAmount: auditAmount ? parseFloat(auditAmount) : null
            },
            true,
            activePaymentOwner
          );
          if (result.success) {
            setCompleteModalOpen(false);
            if (activePaymentOwner === 'DOCTOR') {
              const initialAmt = remainingBalance > 0 ? remainingBalance : totalCalculatedDue;
              setDoctorPaymentAmount(initialAmt > 0 ? String(initialAmt) : '');
              setDoctorPaymentModalOpen(true);
            } else {
              navigate('/queue');
            }
          } else {
            setIsCompletingVisit(false);
            setIsCheckingCompletion(false);
            alert('Failed to complete consultation: ' + result.error);
          }
        } else {
          // Complete visit without consultation (e.g. follow-up treatment sitting only)
          await api.post(`/api/consultations/visit/${visitId}/complete`, {
            paymentOwner: activePaymentOwner,
            auditAmount: auditAmount ? parseFloat(auditAmount) : null
          });
          await refreshClinicOperations();
          setCompleteModalOpen(false);
          if (activePaymentOwner === 'DOCTOR') {
            const initialAmt = remainingBalance > 0 ? remainingBalance : totalCalculatedDue;
            setDoctorPaymentAmount(initialAmt > 0 ? String(initialAmt) : '');
            setDoctorPaymentModalOpen(true);
          } else {
            navigate('/queue');
          }
        }
      } catch (err: any) {
        console.error('Error completing visit:', err);
        setIsCompletingVisit(false);
        setIsCheckingCompletion(false);
        alert(err?.response?.data?.error || err?.message || 'Failed to complete visit');
      } finally {
        setIsCompletingVisit(false);
      }
    }
  };

  const handleConfirmDoctorPayment = async () => {
    if (!visitId) return;
    const amt = parseFloat(doctorPaymentAmount);
    if (!amt || amt <= 0) {
      alert('Please enter a valid payment amount.');
      return;
    }
    const balance = remainingBalance > 0 ? remainingBalance : totalCalculatedDue;
    if (balance > 0 && amt > balance) {
      alert(`Payment amount (₹${amt}) cannot exceed remaining balance (₹${balance}).`);
      return;
    }

    const isPartial = balance > 0 && amt < balance;
    if (isPartial && !doctorPaymentNotes.trim()) {
      alert('A reason is required for partial payment.');
      return;
    }

    setIsProcessingPayment(true);
    try {
      const result = await recordPayment(
        visitId,
        amt,
        doctorPaymentMethod as 'Cash' | 'GPay' | 'Credit Card' | 'Debit Card',
        doctorPaymentNotes.trim() || undefined
      );

      if (result.success) {
        setDoctorPaymentModalOpen(false);
        try {
          await refreshClinicOperations();
        } catch (e) {
          console.error(e);
        }
        await MySwal.fire({
          title: '<span class="text-2xl font-bold text-slate-800">Payment Recorded</span>',
          html: `
            <div class="text-left bg-slate-50 p-4 rounded-xl border border-slate-200 mt-2 text-sm space-y-2">
              <div class="flex justify-between font-medium text-slate-600">
                <span>Amount Collected:</span>
                <span class="font-bold text-emerald-600">₹${amt}</span>
              </div>
              <div class="flex justify-between font-medium text-slate-600">
                <span>Method:</span>
                <span class="font-semibold text-slate-900">${doctorPaymentMethod}</span>
              </div>
              ${isPartial ? `
                <div class="flex justify-between font-medium text-amber-600 pt-2 border-t border-slate-200">
                  <span>Remaining Balance:</span>
                  <span class="font-bold">₹${balance - amt}</span>
                </div>
              ` : `
                <div class="text-center font-semibold text-emerald-600 pt-2 border-t border-slate-200">
                  Fully Paid & Completed
                </div>
              `}
            </div>
          `,
          icon: 'success',
          confirmButtonText: 'Back to Queue',
          confirmButtonColor: '#4f46e5',
          customClass: {
            popup: 'rounded-2xl',
            confirmButton: 'rounded-lg font-semibold px-6 py-2.5'
          }
        });
        navigate('/queue');
      } else {
        alert(result.error || 'Failed to record payment');
      }
    } catch (err: any) {
      console.error(err);
      alert('Failed to record payment');
    } finally {
      setIsProcessingPayment(false);
    }
  };

  const handleTransfer = async () => {
    const queueEntry = queue.find(q => q.visitId === visitId);
    if (!queueEntry) {
      alert("Queue entry not found for this visit");
      return;
    }
    if (!transferDoctorId || isTransferring) return;

    setIsTransferring(true);
    try {
      const result = await assignDoctor(queueEntry.id, transferDoctorId);
      if (result.success) {
        setTransferModalOpen(false);
        navigate('/queue');
      } else {
        alert('Failed to transfer patient: ' + result.error);
      }
    } catch (err) {
      console.error(err);
      alert('Failed to transfer patient');
    } finally {
      setIsTransferring(false);
    }
  }

  // --- Prescription Helpers ---
  const filteredMedicines = medicines.filter(med => {
    if (med.status === 'Inactive') return false
    // Clinical rule: Only medicines can be prescribed, never clinic materials or equipment
    const formLower = (med.form || '').toLowerCase()
    if (formLower.includes('material') || formLower.includes('equipment') || formLower.includes('consumable') || formLower.includes('instrument') || formLower.includes('disposable')) {
      return false
    }
    const matchesSearch = med.name.toLowerCase().includes(medSearch.toLowerCase()) ||
      med.genericName?.toLowerCase().includes(medSearch.toLowerCase())
    return matchesSearch && med.currentStock > 0
  })

  const handleRxDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    if (over && over.id === 'rx-drop') {
      const med = active.data.current as Medicine
      if (med) handleAddMedicine(med)
    }
  }

  const handleAddMedicine = (med: Medicine) => {
    if (activePrescription.some(item => item.id === med.id)) return
    const initialDosage = (med.form || '').trim() || 'Tablet'
    const initialDuration = isNoDurationItem(med.form, initialDosage) ? '' : '5 days'
    const initialInstructions = ''
    const initialQty = calculatePrescriptionQuantity(med.form, initialDosage, initialDuration, initialInstructions)

    const newItem: PrescriptionLineItem = {
      id: med.id,
      name: med.name,
      categoryId: med.categoryId,
      form: med.form,
      unit: med.unit,
      stockWarningLevel: med.stockWarningLevel,
      currentStock: med.currentStock,
      unitPrice: med.unitPrice,
      quantity: initialQty,
      dosage: initialDosage,
      frequency: '',
      duration: initialDuration,
      instructions: initialInstructions,
      customInstructions: ''
    }
    setActivePrescription(prev => [...prev, newItem])
  }

  const updateItemField = (id: string, field: keyof PrescriptionLineItem, value: any) => {
    setActivePrescription(prev => prev.map(item => item.id === id ? { ...item, [field]: value } : item))
  }
  const updateItemFields = (id: string, updates: Partial<PrescriptionLineItem>) => {
    setActivePrescription(prev => prev.map(item => item.id === id ? { ...item, ...updates } : item))
  }
  const removeItem = (id: string) => {
    setActivePrescription(prev => prev.filter(item => item.id !== id))
  }

  return (
    <div>
      <div className="max-w-5xl mx-auto space-y-6 pb-24 pt-4">
        {/* Header Back & Action Buttons */}
        <div className="mb-2 flex flex-col sm:flex-row sm:items-center justify-start gap-4">
          <Button variant="ghost" onClick={() => navigate('/queue')} className="text-slate-500 hover:text-slate-900 -ml-3 h-8">
            <ArrowLeft className="mr-2 h-4 w-4" /> Back to Queue
          </Button>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={handleOpenConsultationModal} className="h-9 shadow-sm bg-white border-slate-200">
              <FileText className="mr-2 h-4 w-4 text-blue-600" /> Consultation
            </Button>
            <Button variant="outline" size="sm" aria-label="Treatment" onClick={() => { setTreatmentModalInitialEdit(false); setTreatmentModalOpen(true); }} className="h-9 shadow-sm bg-white border-slate-200">
              <Plus className="mr-2 h-4 w-4 text-emerald-600" /> Treatment
              {treatmentPlan?.items?.filter((i: any) => i.status === 'Planned').length > 0 && (
                <span className="ml-1.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800">
                  {treatmentPlan.items.filter((i: any) => i.status === 'Planned').length} planned
                </span>
              )}
            </Button>
            <Button variant="outline" size="sm" onClick={handleOpenPrescriptionModal} className="h-9 shadow-sm bg-white border-slate-200">
              <Pill className="mr-2 h-4 w-4 text-indigo-600" /> Prescription
            </Button>
          </div>
        </div>

        {/* Patient Summary Header */}
        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-4 sm:p-6 lg:p-8">
          <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-3 mb-6">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Patient Summary</h3>
            <div className="flex flex-wrap items-center gap-3 sm:gap-6 text-sm">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-slate-900 whitespace-nowrap">Reason for Visit:</span>
                {(() => {
                  const currentReason = visit.reasonForVisit || consultation?.reasonForVisit;
                  const parsed = parseReasonForVisit(currentReason);
                  return (
                    <div className="flex items-center gap-1.5 bg-slate-50 px-2.5 py-1 rounded-md border border-slate-200 text-slate-800">
                      <span className="font-medium">{parsed.primary || 'Not specified'}</span>
                      {parsed.sub && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-semibold bg-teal-50 text-teal-700 border border-teal-200">
                          {parsed.sub}
                        </span>
                      )}
                    </div>
                  );
                })()}
              </div>
              <div className="flex items-center gap-2">
                <span className="font-semibold text-slate-900 whitespace-nowrap">Date:</span>
                <span className="whitespace-nowrap text-slate-700">{formatDateDMY(visit.createdAt || Date.now())}</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-semibold text-slate-900 whitespace-nowrap">Time:</span>
                <span className="whitespace-nowrap text-slate-700">{new Date(visit.createdAt || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
              </div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-4 sm:gap-8 items-start">
            {/* Left: Photo with Click-to-Enlarge Preview */}
            <PatientAvatar
              photoUrl={patient.photoUrl}
              name={patient.name}
              size="lg"
              className="w-20 h-20 sm:w-24 sm:h-24 rounded-md"
              fallbackClassName="w-20 h-20 sm:w-24 sm:h-24 rounded-md bg-slate-100 border border-slate-200 text-slate-400 font-medium text-2xl"
              patientInfo={{
                id: patient.id,
                age: patient.age,
                gender: patient.gender,
                phone: patient.phone
              }}
            />

            {/* Right: Details (3 Columns) */}
            <div className="flex-1 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-6 text-sm text-slate-700 min-w-0">

              {/* Column 1: Identity */}
              <div className="space-y-4">
                <div>
                  <h2 className="text-xl font-bold text-slate-900 truncate">{patient.name}</h2>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-slate-900 whitespace-nowrap">Patient ID:</span>
                  <span className="whitespace-nowrap">{patient.id.split('-')[0].toUpperCase()}</span>
                </div>
                <div className="flex flex-col gap-4">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-900 whitespace-nowrap">Location:</span>
                    <span className="text-slate-600 truncate">{patient.address || 'Not provided'}</span>
                  </div>

                </div>
              </div>

              {/* Column 2: Demographics */}
              <div className="space-y-4 pt-1">
                <div className="flex items-center gap-2"><span className="font-semibold text-slate-900 whitespace-nowrap">Age:</span> <span className="whitespace-nowrap">{patient.age}</span></div>
                <div className="flex items-center gap-2"><span className="font-semibold text-slate-900 whitespace-nowrap">Gender:</span> <span className="whitespace-nowrap">{patient.gender}</span></div>
                <div className="flex items-center gap-2"><span className="font-semibold text-slate-900 whitespace-nowrap">Phone:</span> <span className="whitespace-nowrap">{patient.phone}</span></div>
              </div>

              {/* Column 3: Encounter Details */}
              <div className="space-y-4 pt-1 flex flex-col justify-between">
                <div className="space-y-4">
                  <div className="flex items-center gap-2"><span className="font-semibold text-slate-900 whitespace-nowrap">Patient Type:</span> <span className="truncate">{patientType}</span></div>
                  <div className="flex items-center gap-2"><span className="font-semibold text-slate-900 whitespace-nowrap">Visit Type:</span> <span className="truncate">{visit.appointmentId ? 'Appointment' : 'Walk-in'}</span></div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-900 whitespace-nowrap">Assigned Doctor:</span>
                    <span className="truncate">{visitDoctor?.name || 'Unassigned'}</span>
                  </div>
                </div>
                <div className="pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setHistoryDrawerOpen(true)}
                    className="w-full sm:w-auto text-indigo-600 border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 shadow-sm font-medium flex items-center gap-2"
                  >
                    <History className="w-4 h-4" />
                    View Patient History
                  </Button>
                </div>
              </div>

            </div>
          </div>
        </div>

        {/* Compact Noticeable Ongoing Treatment Banner */}
        {pendingTreatments.length > 0 && (
          <div className="mb-6 bg-gradient-to-r from-amber-50/95 via-orange-50/60 to-amber-50/90 border border-amber-200/90 rounded-2xl p-4 sm:p-5 shadow-xs">
            <div className="flex items-center justify-between pb-3 border-b border-amber-200/60 mb-3 flex-wrap gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-amber-500/15 flex items-center justify-center text-amber-700 shrink-0">
                  <Clock className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-amber-950 uppercase tracking-wider">
                    Ongoing Treatment{pendingTreatments.length > 1 ? 's' : ''}
                  </h3>
                  <p className="text-xs text-amber-800/80">
                    Patient has unfinished treatment sittings requiring continuation.
                  </p>
                </div>
              </div>
              <Badge variant="outline" className="bg-amber-100/90 text-amber-900 border-amber-300 font-bold text-xs px-2.5 py-0.5">
                {pendingTreatments.length} Unfinished
              </Badge>
            </div>

            <div className="space-y-2.5">
              {pendingTreatments.map((pt) => {
                const nextSittingNum = pt.nextSession?.sittingNumber || (pt.completedCount + 1);
                const scheduledDate = pt.nextSession?.plannedDate
                  ? formatDateDMY(pt.nextSession.plannedDate)
                  : null;

                return (
                  <div
                    key={pt.itemId}
                    className="bg-white/95 rounded-xl border border-amber-200/80 p-3 sm:p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs hover:border-amber-300 transition-colors"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-sm text-slate-900">
                          {pt.treatmentName}
                          {pt.variant ? ` (${pt.variant})` : ''}
                        </span>
                        <span className="text-slate-400 font-normal">—</span>
                        <span className="font-bold text-xs bg-sky-100 text-sky-800 px-2 py-0.5 rounded border border-sky-200">
                          {formatTeethLabel(pt.item || pt)}
                        </span>
                      </div>

                      <div className="flex items-center gap-3 text-xs text-slate-600 flex-wrap">
                        <span className="font-medium text-slate-700">
                          <span className="font-bold text-emerald-700">{pt.completedCount}</span> of <span className="font-bold text-slate-900">{pt.totalSittings}</span> sittings completed
                        </span>
                        <span className="text-slate-300">•</span>
                        <span className="font-bold text-amber-900 bg-amber-50 px-2 py-0.5 rounded border border-amber-200/70">
                          Next: Sitting {nextSittingNum}
                          {scheduledDate ? ` • Scheduled: ${scheduledDate}` : ''}
                        </span>
                      </div>
                    </div>

                    <Button
                      type="button"
                      size="sm"
                      onClick={() => handleContinueTreatment(pt.itemId, pt.nextSession?.id)}
                      className="h-8 px-3.5 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs shrink-0 shadow-xs flex items-center gap-1.5"
                    >
                      <span>Continue Treatment</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Workspace Sections */}
        <div>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-6 min-h-[400px] content-start">

            {/* Render Saved Sections */}
            {hasTreatmentRecordForVisit && (
              <div className="md:col-span-6 space-y-4 bg-white rounded-2xl border border-slate-100 shadow-sm p-6">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                  <h3 className="text-sm font-bold text-slate-800 tracking-wider uppercase flex items-center">
                    <CheckCircle2 className="w-4 h-4 mr-2 text-emerald-500" /> Treatment Plan
                  </h3>
                  <div className="flex items-center gap-1.5">
                    <Button variant="outline" size="sm" onClick={() => setViewTreatmentModalOpen(true)} className="h-8 px-3 text-emerald-700 border-emerald-200 hover:bg-emerald-50 hover:text-emerald-800">
                      <Eye className="h-4 w-4 mr-1.5" /> View
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => { setTreatmentModalInitialEdit(true); setTreatmentModalOpen(true); }} className="h-8 px-3 text-slate-700 bg-slate-100 hover:bg-slate-200 border-0">
                      <Edit className="h-4 w-4 mr-1.5" /> Edit
                    </Button>
                  </div>
                </div>
                <div className="bg-slate-50/50 rounded-lg p-4 border border-slate-100 text-sm text-slate-700 space-y-4">
                  <div>
                    <strong className="block mb-1 text-slate-900">Procedures</strong>
                    {currentVisitTreatments.length > 0 ? (
                      <div className="space-y-2 max-h-[320px] overflow-y-auto pr-1 [scrollbar-gutter:stable]">
                        {currentVisitTreatments.map((item: any) => {
                          const procedure = item.catalogItem?.name || item.treatmentName || 'Unknown Treatment'
                          const variant = item.catalogItem?.variant ? `(${item.catalogItem.variant})` : ''
                          const category = item.catalogItem?.category || item.category
                          const notes = item.notes

                          return (
                            <div key={item.id} className="text-slate-800">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {parseTeeth(item).length > 0 && (
                                  <span className="text-xs bg-sky-100 text-sky-800 font-bold px-1.5 py-0.5 rounded">
                                    {formatTeethLabel(item)}
                                  </span>
                                )}
                                <span className="font-medium text-slate-900">{procedure} {variant}</span>
                                {category && <span className="text-xs text-slate-500 ml-1">({category})</span>}
                              </div>
                              {item.sessions && item.sessions.filter((s: any) => s.visitId === visitId).length > 0 ? (
                                <div className="mt-1 flex flex-wrap gap-1">
                                  {item.sessions.filter((s: any) => s.visitId === visitId).map((s: any) => (
                                    <span key={s.id} className="text-[11px] font-semibold bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded border border-indigo-100">
                                      Sitting {s.sittingNumber}/{item.totalSittings || 1}: {s.stage || 'Completed'}
                                      {s.workPerformed ? ` • ${s.workPerformed}` : ''}
                                    </span>
                                  ))}
                                </div>
                              ) : (item.status === 'Planned' || item.status === 'In Progress') ? (
                                <div className="mt-1 flex flex-wrap gap-1">
                                  <span className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${item.status === 'In Progress'
                                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                                    : 'bg-sky-50 text-sky-700 border-sky-200'
                                    }`}>
                                    {item.status} ({(item.sessions || []).filter((s: any) => s.status === 'Completed').length}/{item.totalSittings || 1} sittings)
                                  </span>
                                </div>
                              ) : null}
                              {notes && (
                                <div className="text-xs text-slate-600 mt-0.5 ml-1">
                                  Notes: {notes}
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    ) : (
                      <div className="p-3 bg-slate-100/70 rounded-xl border border-slate-200/60 text-xs space-y-1">
                        <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                          <Info className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                          <span>No new procedure added for this visit</span>
                        </div>
                        {(treatmentZeroReason || (consultation as any)?.treatmentWaiverReason) && (
                          <div className="text-slate-600 mt-1">
                            Clinical Reason: <span className="font-semibold text-slate-900">{treatmentZeroReason || (consultation as any)?.treatmentWaiverReason}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="pt-2 border-t border-slate-200/60 space-y-1">
                    <div><strong className="text-slate-900">Treatment Fee (New Today):</strong> ₹{treatmentFee}</div>
                    {patientPendingSummary.pendingBalance > 0 && (
                      <div className="text-xs text-amber-800 font-semibold">
                        Previous Pending Balance Due: ₹{patientPendingSummary.pendingBalance.toLocaleString('en-IN')}
                      </div>
                    )}
                  </div>

                  {/* Separate Treatment Fee Waiver Reason strictly on Treatment Plan card */}
                  {treatmentFee === 0 && (treatmentZeroReason || (consultation as any)?.treatmentWaiverReason || consultation?.clinicalNotes?.match(/\[Treatment Fee Waiver Reason:\s*([^\]]+)\]/i)) && (
                    <div className="pt-2 border-t border-slate-200/60">
                      <strong className="block mb-1 text-slate-900">Treatment Fee Waiver Reason</strong>
                      <div className="inline-flex items-center gap-1.5 text-xs text-amber-800 bg-amber-50 px-2.5 py-1 rounded-md border border-amber-200 font-medium">
                        {treatmentZeroReason || (consultation as any)?.treatmentWaiverReason || consultation?.clinicalNotes?.match(/\[Treatment Fee Waiver Reason:\s*([^\]]+)\]/i)?.[1]}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {consultation && (
              <div className="md:col-span-6 space-y-4 bg-white rounded-2xl border border-slate-100 shadow-sm p-6">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                  <h3 className="text-sm font-bold text-slate-800 tracking-wider uppercase flex items-center">
                    <CheckCircle2 className="w-4 h-4 mr-2 text-blue-500" /> Consultation
                  </h3>
                  <div className="flex items-center gap-1.5">
                    <Button variant="outline" size="sm" onClick={() => setViewConsultationModalOpen(true)} className="h-8 px-3 text-blue-700 border-blue-200 hover:bg-blue-50 hover:text-blue-800">
                      <Eye className="h-4 w-4 mr-1.5" /> View
                    </Button>
                    <Button variant="secondary" size="sm" onClick={handleOpenConsultationModal} className="h-8 px-3 text-slate-700 bg-slate-100 hover:bg-slate-200 border-0">
                      <Edit className="h-4 w-4 mr-1.5" /> Edit
                    </Button>
                  </div>
                </div>
                <div className="bg-slate-50/50 rounded-lg p-4 border border-slate-100 text-sm text-slate-700 space-y-4">
                  <div>
                    <strong className="block mb-1 text-slate-900">Reason for Visit</strong>
                    {(() => {
                      const currentReason = consultation.reasonForVisit || visit?.reasonForVisit;
                      const parsed = parseReasonForVisit(currentReason);
                      return (
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-slate-800">{parsed.primary || '—'}</span>
                          {parsed.sub && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-teal-50 text-teal-700 border border-teal-200">
                              Stage: {parsed.sub}
                            </span>
                          )}
                        </div>
                      );
                    })()}
                  </div>
                  <div>
                    <strong className="block mb-1 text-slate-900">Clinical Notes</strong>
                    <div className="whitespace-pre-wrap">
                      {consultation.clinicalNotes
                        ? consultation.clinicalNotes
                          .replace(/\n?\[Consultation Fee Waiver Reason:[^\]]*\]/gi, '')
                          .replace(/\n?\[Treatment Fee Waiver Reason:[^\]]*\]/gi, '')
                          .trim() || '—'
                        : '—'}
                    </div>
                  </div>
                  <div className="pt-2 border-t border-slate-200/60">
                    <div><strong className="text-slate-900">Consultation Fee:</strong> ₹{consultation.consultationFee}</div>
                  </div>

                  {/* Separate Fee Waiver Reason Notes */}
                  {(consultation.consultationWaiverReason || consultation.clinicalNotes?.match(/\[Consultation Fee Waiver Reason:\s*([^\]]+)\]/i)) && (
                    <div className="pt-2 border-t border-slate-200/60">
                      <strong className="block mb-1 text-slate-900">Consultation Fee Waiver Reason</strong>
                      <div className="inline-flex items-center gap-1.5 text-xs text-amber-800 bg-amber-50 px-2.5 py-1 rounded-md border border-amber-200 font-medium">
                        {consultation.consultationWaiverReason || consultation.clinicalNotes?.match(/\[Consultation Fee Waiver Reason:\s*([^\]]+)\]/i)?.[1]}
                      </div>
                    </div>
                  )}

                  {/* External Doctor Advice / Clearance Summary */}
                  {externalAdvices.length > 0 && (
                    <div className="pt-3 border-t border-slate-200/70">
                      <div className="flex items-center justify-between mb-2">
                        <strong className="text-slate-900 text-xs uppercase tracking-wider flex items-center gap-1.5">
                          <Stethoscope className="w-3.5 h-3.5 text-teal-600" />
                          External Doctor Advice / Clearance ({externalAdvices.length})
                        </strong>
                        <button
                          type="button"
                          onClick={() => setExternalAdviceModalOpen(true)}
                          className="text-xs font-semibold text-teal-700 hover:underline"
                        >
                          Manage / Update
                        </button>
                      </div>
                      <div className="space-y-1.5">
                        {externalAdvices.map((adv) => (
                          <div
                            key={adv.id}
                            className="flex items-center justify-between p-2.5 rounded-lg bg-teal-50/60 border border-teal-200/80 text-xs"
                          >
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-slate-800">Dr. {adv.doctorName}</span>
                                <span className="text-slate-500">({adv.speciality})</span>
                              </div>
                              <div className="text-[11px] text-slate-600">
                                <span>Condition: <strong>{adv.medicalCondition}</strong></span>
                              </div>
                              {adv.doctorResponse && (
                                <div className="text-[11px] text-emerald-800 font-medium">
                                  Response: {adv.doctorResponse}
                                </div>
                              )}
                            </div>
                            <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${adv.status === 'CLEARED'
                              ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                              : adv.status === 'CLEARED_WITH_PRECAUTIONS'
                                ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                : adv.status === 'CONTRAINDICATED'
                                  ? 'bg-rose-100 text-rose-800 border border-rose-300'
                                  : 'bg-sky-100 text-sky-800 border border-sky-300'
                              }`}>
                              {adv.status === 'CLEARED'
                                ? 'Cleared'
                                : adv.status === 'CLEARED_WITH_PRECAUTIONS'
                                  ? 'Cleared w/ Precautions'
                                  : adv.status === 'CONTRAINDICATED'
                                    ? 'Contraindicated'
                                    : 'Pending Advice'}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {prescription && prescription.items.length > 0 && (
              <div className="md:col-span-12 space-y-4 bg-white rounded-2xl border border-slate-100 shadow-sm p-6">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                  <h3 className="text-sm font-bold text-slate-800 tracking-wider uppercase flex items-center">
                    <CheckCircle2 className="w-4 h-4 mr-2 text-indigo-500" /> Prescription
                  </h3>
                  <div className="flex items-center gap-1.5">
                    <Button variant="outline" size="sm" onClick={() => setViewPrescriptionModalOpen(true)} className="h-8 px-3 text-indigo-700 border-indigo-200 hover:bg-indigo-50 hover:text-indigo-800">
                      <Eye className="h-4 w-4 mr-1.5" /> View
                    </Button>
                    <Button variant="secondary" size="sm" onClick={handleOpenPrescriptionModal} className="h-8 px-3 text-slate-700 bg-slate-100 hover:bg-slate-200 border-0">
                      <Edit className="h-4 w-4 mr-1.5" /> Edit
                    </Button>
                  </div>
                </div>
                <div className="bg-slate-50/50 rounded-lg p-4 border border-slate-100">
                  <table className="w-full text-sm text-left">
                    <thead className="text-xs text-slate-500 uppercase border-b border-slate-200/60">
                      <tr>
                        <th className="pb-2 font-semibold">Medicine</th>
                        <th className="pb-2 font-semibold">Type</th>
                        <th className="pb-2 font-semibold">Qty</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100/60">
                      {prescription.items.map(item => {
                        const medName = medicines.find(m => m.id === item.medicineId)?.name || 'Unknown'
                        return (
                          <tr key={item.id}>
                            <td className="py-3 font-medium text-slate-900">
                              <div>{medName}</div>
                              {item.instructions && (
                                <div className="text-xs text-indigo-600 font-normal mt-0.5">{item.instructions}</div>
                              )}
                            </td>
                            <td className="py-3 text-slate-600">{item.dosage}</td>
                            <td className="py-3 font-medium text-slate-700">{item.quantity}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {!hasTreatmentRecordForVisit && !consultation && (!prescription || prescription.items.length === 0) && (
              <div className="md:col-span-12 text-center text-slate-400 py-12 flex flex-col items-center bg-white rounded-2xl border border-slate-100 shadow-sm">
                <div className="w-16 h-16 bg-slate-50 rounded-full border border-dashed border-slate-200 flex items-center justify-center mb-4">
                  <Info className="w-6 h-6 text-slate-400" />
                </div>
                <p>No clinical records added yet for this visit.</p>
                <p className="text-sm mt-1">Use the buttons above to add a Treatment Plan, Consultation, or Prescription.</p>
              </div>
            )}

          </div>

          <div className="p-3 sm:p-4 bg-white sm:bg-slate-50/50 rounded-2xl sm:rounded-xl border border-slate-200/80 sm:border-slate-100 shadow-xs sm:shadow-none flex flex-col sm:flex-row sm:flex-wrap gap-2.5 sm:gap-3 sm:justify-end sm:items-center mt-4 sm:mt-0">
            {visit?.paymentOwner === 'DOCTOR' && totalPaid > 0 && (
              <WhatsAppActionButton
                type="PAYMENT_RECEIPT"
                entityType="VISIT"
                entityId={visit.id}
                patientId={patient.id}
                recipientName={patient.name}
                recipientPhone={patient.phone}
                paymentOwner="DOCTOR"
                preferredCommunicationChannel={patient.preferredCommunicationChannel}
                whatsappAvailable={patient.whatsappAvailable}
                variant="outline"
                size="lg"
                label="WhatsApp Receipt"
                className="w-full sm:w-auto h-11 text-xs sm:text-sm border-emerald-600 text-emerald-700 hover:bg-emerald-50 font-medium"
              />
            )}
            {visit?.paymentOwner === 'DOCTOR' && remainingBalance > 0 && (
              <Button
                size="lg"
                variant="outline"
                className="w-full sm:w-auto h-11 text-xs sm:text-sm border-emerald-600 text-emerald-700 hover:bg-emerald-50 font-medium"
                onClick={() => {
                  setDoctorPaymentAmount(String(remainingBalance));
                  setDoctorPaymentModalOpen(true);
                }}
              >
                <CreditCard className="w-4 h-4 mr-2 text-emerald-600" /> Collect Payment (₹{remainingBalance})
              </Button>
            )}

            {/* Core Action Buttons: Side-by-side on mobile, right-aligned on tablet/desktop */}
            <div className="flex flex-wrap items-center gap-2 sm:gap-3 w-full sm:w-auto">
              <Button
                size="lg"
                variant="outline"
                className="flex-1 sm:flex-initial sm:w-auto h-11 px-3 sm:px-5 text-xs sm:text-sm font-semibold text-teal-800 bg-teal-50/70 border-teal-200 hover:bg-teal-100 hover:text-teal-900 shadow-xs flex items-center justify-center gap-1.5"
                onClick={() => setExternalAdviceModalOpen(true)}
                title="Seek external physician advice / medical clearance for patient comorbidities"
              >
                <Stethoscope className="w-4 h-4 text-teal-600 shrink-0" />
                <span>External Doctor Advice</span>
                {externalAdvices.length > 0 && (
                  <span className="ml-1 px-1.5 py-0.2 rounded-full text-[10px] bg-teal-200 text-teal-900 font-bold">
                    {externalAdvices.length}
                  </span>
                )}
              </Button>

              <Button
                size="lg"
                variant="outline"
                className="flex-1 sm:flex-initial sm:w-auto h-11 px-3 sm:px-6 text-xs sm:text-sm font-semibold text-slate-700 bg-white border-slate-200 hover:bg-slate-50 shadow-xs"
                onClick={() => setTransferModalOpen(true)}
              >
                Transfer Patient
              </Button>
              <Button
                size="lg"
                loading={isCheckingCompletion || isCompletingVisit}
                loadingText={isCompletingVisit ? 'Completing...' : 'Preparing...'}
                className="flex-1 sm:flex-initial sm:w-auto h-11 px-3 sm:px-6 text-xs sm:text-sm font-semibold bg-indigo-600 hover:bg-indigo-700 text-white shadow-sm"
                onClick={async () => {
                  setIsCheckingCompletion(true);
                  try {
                    const hasMedicines = (prescription && prescription.items && prescription.items.length > 0) || activePrescription.length > 0
                    if (!hasMedicines) {
                      const res = await MySwal.fire({
                        title: 'No Medicines Prescribed',
                        text: 'You have not given any medicine for this patient. Do you still want to continue or cancel?',
                        icon: 'warning',
                        showCancelButton: true,
                        confirmButtonText: 'Yes, Continue',
                        cancelButtonText: 'Cancel & Add Medicine',
                        confirmButtonColor: '#4f46e5', // indigo-600
                        cancelButtonColor: '#94a3b8', // slate-400
                        customClass: {
                          popup: 'rounded-2xl',
                          confirmButton: 'rounded-lg font-semibold px-6 py-2.5',
                          cancelButton: 'rounded-lg font-semibold px-6 py-2.5'
                        }
                      })
                      if (!res.isConfirmed) {
                        return
                      }

                      // Ask for the clinical reason why no medicines were prescribed
                      const reasonRes = await MySwal.fire({
                        title: 'Reason for No Medication',
                        text: 'Please select why no medicines are prescribed for this visit:',
                        icon: 'question',
                        input: 'select',
                        inputOptions: {
                          'Routine checkup / No medication needed': 'Routine checkup / No medication needed',
                          'Procedure completed under local anesthesia only (No post-op meds required)': 'Procedure completed under local anesthesia only (No post-op meds required)',
                          'Patient already on existing medication': 'Patient already on existing medication',
                          'Referred to specialist / external facility': 'Referred to specialist / external facility',
                          'Diagnostic only (X-ray / Consultation / Impressions)': 'Diagnostic only (X-ray / Consultation / Impressions)',
                          'Patient declined medication': 'Patient declined medication',
                          'Other': 'Other (Clinical judgement)'
                        },
                        inputPlaceholder: 'Select a reason...',
                        showCancelButton: true,
                        confirmButtonText: 'Continue',
                        cancelButtonText: 'Cancel',
                        confirmButtonColor: '#4f46e5',
                        cancelButtonColor: '#94a3b8',
                        inputValidator: (value) => {
                          if (!value) {
                            return 'Please select a reason to proceed'
                          }
                          return null
                        },
                        customClass: {
                          popup: 'rounded-2xl',
                          confirmButton: 'rounded-lg font-semibold px-6 py-2.5',
                          cancelButton: 'rounded-lg font-semibold px-6 py-2.5',
                          input: 'rounded-lg border-slate-200 text-sm'
                        }
                      })

                      if (!reasonRes.isConfirmed || !reasonRes.value) {
                        return
                      }

                      const selectedReason = reasonRes.value === 'Other' ? 'Other clinical judgement' : reasonRes.value
                      const noMedNote = `[No Medication Prescribed: ${selectedReason}]`

                      // Update notes in state and persist to consultation record
                      const updatedNotes = notes ? (notes.includes('[No Medication Prescribed:') ? notes.replace(/\[No Medication Prescribed:[^\]]+\]/, noMedNote) : `${notes}\n\n${noMedNote}`) : noMedNote
                      setNotes(updatedNotes)

                      if (visitId && consultation) {
                        await saveConsultation(visitId, {
                          reasonForVisit: reason || visit?.reasonForVisit || '',
                          clinicalNotes: updatedNotes,
                          consultationFee,
                          treatmentFee
                        })
                      }
                    }

                    // Procedure Check: Adding a procedure is mandatory unless clinical reason provided
                    const hasProcedures = currentVisitTreatments.length > 0;
                    const hasProcReason = Boolean(
                      treatmentZeroReason?.trim() ||
                      (consultation as any)?.treatmentWaiverReason?.trim() ||
                      notes.includes('[No Procedure Added:')
                    );

                    if (!hasProcedures && !hasProcReason) {
                      const procRes = await MySwal.fire({
                        title: 'No Treatment Procedure Added',
                        text: 'Adding a procedure is mandatory. If no dental procedure was done or planned for this visit, please select a reason to proceed:',
                        icon: 'warning',
                        input: 'select',
                        inputOptions: {
                          'Consultation / Examination Only': 'Consultation / Examination Only',
                          'Diagnostic & Advice Only': 'Diagnostic & Advice Only',
                          'Prescription & Medication Only': 'Prescription & Medication Only',
                          'Patient Refused / Deferred Treatment': 'Patient Refused / Deferred Treatment',
                          'Awaiting Diagnostics (X-Ray/Lab)': 'Awaiting Diagnostics (X-Ray/Lab)',
                          'Referred to Specialist / External Facility': 'Referred to Specialist / External Facility',
                          'Routine Follow-up / Post-op Review': 'Routine Follow-up / Post-op Review',
                          'Other Clinical Judgement': 'Other Clinical Judgement'
                        },
                        inputPlaceholder: 'Select a reason...',
                        showCancelButton: true,
                        confirmButtonText: 'Continue',
                        cancelButtonText: 'Cancel & Add Procedure',
                        confirmButtonColor: '#0d9488',
                        cancelButtonColor: '#94a3b8',
                        inputValidator: (value) => {
                          if (!value) {
                            return 'Please select a reason to proceed';
                          }
                          return null;
                        },
                        customClass: {
                          popup: 'rounded-2xl',
                          confirmButton: 'rounded-lg font-semibold px-6 py-2.5',
                          cancelButton: 'rounded-lg font-semibold px-6 py-2.5',
                          input: 'rounded-lg border-slate-200 text-sm'
                        }
                      });

                      if (!procRes.isConfirmed || !procRes.value) {
                        setTreatmentModalOpen(true);
                        return;
                      }

                      const selectedProcReason = procRes.value;
                      setTreatmentZeroReason(selectedProcReason);
                      const noProcNote = `[No Procedure Added: ${selectedProcReason}]`;
                      const procUpdatedNotes = notes ? (notes.includes('[No Procedure Added:') ? notes.replace(/\[No Procedure Added:[^\]]+\]/, noProcNote) : `${notes}\n\n${noProcNote}`) : noProcNote;
                      setNotes(procUpdatedNotes);

                      if (visitId && consultation) {
                        await saveConsultation(visitId, {
                          reasonForVisit: reason || visit?.reasonForVisit || '',
                          clinicalNotes: procUpdatedNotes,
                          consultationFee,
                          treatmentFee,
                          treatmentWaiverReason: selectedProcReason
                        });
                      }
                    }

                    if (!isHeadDoctor) {
                      setPaymentOwner('RECEPTION');
                      setIsCheckingCompletion(false);
                      await handleComplete('RECEPTION');
                      return;
                    }

                    setIsCheckingCompletion(false);
                    setCompleteModalOpen(true);
                  } finally {
                    setIsCheckingCompletion(false);
                  }
                }}
              >
                Complete Consultation
              </Button>
            </div>
          </div>
        </div>

        {/* Modals */}

        {/* Treatment Plan Modal */}
        <Dialog open={treatmentModalOpen} onOpenChange={async (open) => {
          if (!open) {
            await rollbackTreatmentPlan.current();
            setTreatmentFee(initialModalTreatmentFee.current);
            setTreatmentModalOpen(false);
            setTreatmentModalInitialView('planning');
            setTreatmentModalTargetItemId(null);
            setTreatmentModalTargetSessionId(null);
            if (visitId) {
              try {
                const cRes = await api.get<any>(`/api/consultations/visit/${visitId}`);
                if (cRes?.treatmentFee !== undefined) setTreatmentFee(cRes.treatmentFee);
                if (cRes?.treatmentWaiverReason !== undefined) setTreatmentZeroReason(cRes.treatmentWaiverReason || '');
              } catch (e) { }
            }
            if (patientId) {
              try {
                const res = await api.get<any>(`/api/patients/${patientId}/treatment-plan`);
                setTreatmentPlan(res);
              } catch (e) {
                console.error(e);
              }
            }
          } else {
            initialModalTreatmentFee.current = treatmentFee;
            setTreatmentModalOpen(true);
          }
        }}>
          <DialogContent className="max-w-7xl w-[96vw] max-w-full max-h-[96vh] flex flex-col p-0 gap-0 bg-slate-50 overflow-hidden">
            <DialogHeader className="px-3.5 sm:px-5 py-2.5 bg-white border-b border-slate-100 shrink-0 pr-12">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <DialogTitle className="text-base font-bold text-slate-800">Treatment Plan</DialogTitle>
                {patientPendingSummary.pendingBalance > 0 && (
                  <div
                    className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-50 border border-amber-300 text-amber-900 shadow-2xs"
                    title="Unpaid balance from previous visits (collected at Reception)"
                  >
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span className="text-xs font-bold">
                      Pending Balance: ₹{patientPendingSummary.pendingBalance.toLocaleString('en-IN')}
                    </span>
                    <span className="text-[11px] font-medium text-amber-700 hidden sm:inline">
                      (Paid ₹{patientPendingSummary.totalPaid.toLocaleString('en-IN')} of ₹{patientPendingSummary.totalBilled.toLocaleString('en-IN')})
                    </span>
                  </div>
                )}
              </div>
            </DialogHeader>
            <div className="p-2 sm:p-3 overflow-y-auto overflow-x-hidden flex-1 w-full min-w-0 [scrollbar-gutter:stable]">
              {treatmentModalOpen && (
                <TreatmentPlanUI
                  key={`${patient.id}-${visitId || 'no-visit'}`}
                  patientId={patient.id}
                  patientAge={patient.age}
                  currentVisitId={visitId!}
                  treatmentFee={treatmentFee}
                  previousPendingBalance={patientPendingSummary.pendingBalance}
                  isFeeLocked={isVisitAtReception && !isHeadDoctor}
                  isAdminFeeEditable={isVisitAtReception && isHeadDoctor}
                  initialTreatmentZeroReason={treatmentZeroReason}
                  initialEdit={treatmentModalInitialEdit}
                  initialView={treatmentModalInitialView}
                  targetItemId={treatmentModalTargetItemId}
                  targetSessionId={treatmentModalTargetSessionId}
                  onRegisterRollback={(fn) => { rollbackTreatmentPlan.current = fn; }}
                  onSaveTreatmentFee={async (newFee, zeroReason) => {
                    if (isVisitAtReception && !isHeadDoctor) return;
                    setTreatmentFee(newFee);
                    if (zeroReason !== undefined) setTreatmentZeroReason(zeroReason);
                    if (visitId) {
                      if (isVisitAtReception && isHeadDoctor) {
                        const res = await updateVisit(visitId, {
                          treatmentFee: newFee
                        });
                        if (res && !res.success) {
                          alert(res.error || 'Failed to update treatment fee');
                          throw new Error(res.error || 'Failed to update treatment fee');
                        }
                        await refreshClinicOperations();
                      } else if (consultation) {
                        const res = await saveConsultation(visitId, {
                          reasonForVisit: reason || visit?.reasonForVisit || 'Consultation',
                          clinicalNotes: notes.trim(),
                          consultationFee: consultation.consultationFee ?? consultationFee,
                          treatmentFee: newFee,
                          consultationWaiverReason: consultation.consultationWaiverReason,
                          treatmentWaiverReason: newFee === 0 ? (zeroReason || treatmentZeroReason).trim() : null
                        });
                        if (res && !res.success) {
                          alert(res.error || 'Failed to save treatment fee');
                          throw new Error(res.error || 'Failed to save treatment fee');
                        }
                      } else {
                        await updateVisit(visitId, {
                          treatmentFee: newFee
                        });
                        await refreshClinicOperations();
                      }
                    }
                  }}
                  onDone={async (noProcedureReason, finalFee) => {
                    const currentFee = finalFee !== undefined ? finalFee : treatmentFee;
                    setTreatmentFee(currentFee);
                    setTreatmentModalOpen(false);
                    setTreatmentModalInitialView('planning');
                    setTreatmentModalTargetItemId(null);
                    setTreatmentModalTargetSessionId(null);
                    if (isVisitAtReception) {
                      // Patient is already at reception; do not alter recorded visit/consultation fees
                      if (patientId) {
                        try {
                          const res = await api.get<any>(`/api/patients/${patientId}/treatment-plan`);
                          setTreatmentPlan(res);
                        } catch (e) {
                          console.error(e);
                        }
                      }
                      await refreshClinicOperations();
                      return;
                    }
                    if (noProcedureReason) {
                      setTreatmentZeroReason(noProcedureReason);
                      const noProcNote = `[No Procedure Added: ${noProcedureReason}]`;
                      const updatedNotes = notes
                        ? (notes.includes('[No Procedure Added:')
                          ? notes.replace(/\[No Procedure Added:[^\]]+\]/, noProcNote)
                          : `${notes}\n\n${noProcNote}`)
                        : noProcNote;
                      setNotes(updatedNotes);
                      if (visitId) {
                        if (consultation) {
                          await saveConsultation(visitId, {
                            reasonForVisit: reason || visit?.reasonForVisit || 'Consultation',
                            clinicalNotes: updatedNotes,
                            consultationFee: consultation.consultationFee ?? consultationFee,
                            treatmentFee: currentFee,
                            consultationWaiverReason: consultationFee === 0 ? consultationZeroReason.trim() : null,
                            treatmentWaiverReason: currentFee === 0 ? noProcedureReason.trim() : null
                          });
                        } else {
                          await updateVisit(visitId, {
                            treatmentFee: currentFee
                          });
                          await refreshClinicOperations();
                        }
                      }
                    } else if (visitId) {
                      if (consultation) {
                        await saveConsultation(visitId, {
                          reasonForVisit: reason || visit?.reasonForVisit || 'Consultation',
                          clinicalNotes: notes.trim(),
                          consultationFee: consultation.consultationFee ?? consultationFee,
                          treatmentFee: currentFee,
                          consultationWaiverReason: consultationFee === 0 ? consultationZeroReason.trim() : null,
                          treatmentWaiverReason: currentFee === 0 ? treatmentZeroReason.trim() : null
                        });
                      } else {
                        await updateVisit(visitId, {
                          treatmentFee: currentFee
                        });
                        await refreshClinicOperations();
                      }
                    }
                    if (patientId) {
                      try {
                        const res = await api.get<any>(`/api/patients/${patientId}/treatment-plan`);
                        setTreatmentPlan(res);
                      } catch (e) {
                        console.error(e);
                      }
                    }
                    await refreshClinicOperations();
                  }}
                  onCancel={async () => {
                    await rollbackTreatmentPlan.current();
                    setTreatmentFee(initialModalTreatmentFee.current);
                    setTreatmentModalOpen(false);
                    setTreatmentModalInitialView('planning');
                    setTreatmentModalTargetItemId(null);
                    setTreatmentModalTargetSessionId(null);
                    if (visitId) {
                      try {
                        const cRes = await api.get<any>(`/api/consultations/visit/${visitId}`);
                        if (cRes?.treatmentFee !== undefined) setTreatmentFee(cRes.treatmentFee);
                        if (cRes?.treatmentWaiverReason !== undefined) setTreatmentZeroReason(cRes.treatmentWaiverReason || '');
                      } catch (e) { }
                    }
                    if (patientId) {
                      try {
                        const res = await api.get<any>(`/api/patients/${patientId}/treatment-plan`);
                        setTreatmentPlan(res);
                      } catch (e) {
                        console.error(e);
                      }
                    }
                  }}
                />
              )}
            </div>
          </DialogContent>
        </Dialog>

        {/* View Treatment Plan Modal (Read-only) */}
        <Dialog open={viewTreatmentModalOpen} onOpenChange={setViewTreatmentModalOpen}>
          <DialogContent className="sm:max-w-lg max-h-[85vh] flex flex-col p-6 overflow-hidden">
            <DialogHeader className="shrink-0 pb-2 border-b border-slate-100">
              <DialogTitle className="flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                Treatment Plan Details
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-3 overflow-y-auto flex-1 pr-1 [scrollbar-gutter:stable]">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-wider block">Planned Procedures</label>
                  {currentVisitTreatments.length > 0 && (
                    <span className="text-xs text-slate-400 font-medium">{currentVisitTreatments.length} item{currentVisitTreatments.length === 1 ? '' : 's'}</span>
                  )}
                </div>
                <div className="space-y-2 bg-slate-50 rounded-xl p-3 border border-slate-100 divide-y divide-slate-200/60">
                  {currentVisitTreatments.length > 0 ? (
                    currentVisitTreatments.map((item: any) => {
                      const procedure = item.catalogItem?.name || item.treatmentName || 'Unknown Treatment'
                      const variant = item.catalogItem?.variant ? `(${item.catalogItem.variant})` : ''
                      const category = item.catalogItem?.category || item.category
                      const notes = item.notes

                      return (
                        <div key={item.id} className="text-sm pt-2 first:pt-0">
                          <div className="font-semibold text-slate-900 flex items-center gap-1.5 flex-wrap">
                            {parseTeeth(item).length > 0 && (
                              <span className="text-xs bg-sky-100 text-sky-800 font-bold px-1.5 py-0.5 rounded">
                                {formatTeethLabel(item)}
                              </span>
                            )}
                            <span>{procedure} {variant}</span>
                            {category && <span className="text-xs font-medium text-slate-500 ml-1">({category})</span>}
                          </div>
                          {item.sessions && item.sessions.filter((s: any) => s.visitId === visitId).length > 0 ? (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {item.sessions.filter((s: any) => s.visitId === visitId).map((s: any) => (
                                <span key={s.id} className="text-[11px] font-semibold bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded border border-indigo-100">
                                  Sitting {s.sittingNumber}/{item.totalSittings || 1}: {s.stage || 'Completed'}
                                  {s.workPerformed ? ` • ${s.workPerformed}` : ''}
                                </span>
                              ))}
                            </div>
                          ) : (item.status === 'Planned' || item.status === 'In Progress') ? (
                            <div className="mt-1 flex flex-wrap gap-1">
                              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${item.status === 'In Progress'
                                ? 'bg-amber-50 text-amber-700 border-amber-200'
                                : 'bg-sky-50 text-sky-700 border-sky-200'
                                }`}>
                                {item.status} ({(item.sessions || []).filter((s: any) => s.status === 'Completed').length}/{item.totalSittings || 1} sittings)
                              </span>
                            </div>
                          ) : null}
                          {notes && (
                            <div className="text-xs text-slate-600 mt-0.5">
                              Notes: <span className="font-medium text-slate-800">{notes}</span>
                            </div>
                          )}
                        </div>
                      )
                    })
                  ) : (
                    <div className="p-3 bg-slate-100/70 rounded-xl border border-slate-200/60 text-xs space-y-1">
                      <p className="font-medium text-slate-700">No new procedure added for this visit.</p>
                      {(treatmentZeroReason || (consultation as any)?.treatmentWaiverReason) && (
                        <p className="text-slate-500">
                          Clinical Reason: <strong className="text-slate-800">{treatmentZeroReason || (consultation as any)?.treatmentWaiverReason}</strong>
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-sm">
                <span className="font-semibold text-slate-700">Treatment Fee:</span>
                <span className="font-bold text-emerald-600 text-base">₹{treatmentFee}</span>
              </div>
              {treatmentFee === 0 && (treatmentZeroReason || (consultation as any)?.treatmentWaiverReason || consultation?.clinicalNotes?.match(/\[Treatment Fee Waiver Reason:\s*([^\]]+)\]/i)) && (
                <div className="space-y-1 pt-1">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Treatment Fee Waiver Reason</label>
                  <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-sm font-medium text-amber-800">
                    {treatmentZeroReason || (consultation as any)?.treatmentWaiverReason || consultation?.clinicalNotes?.match(/\[Treatment Fee Waiver Reason:\s*([^\]]+)\]/i)?.[1]}
                  </div>
                </div>
              )}
            </div>
            <DialogFooter className="shrink-0 pt-3 border-t border-slate-100">
              <Button onClick={() => setViewTreatmentModalOpen(false)}>Close</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* View Consultation Modal (Read-only) */}
        <Dialog open={viewConsultationModalOpen} onOpenChange={setViewConsultationModalOpen}>
          <DialogContent className="sm:max-w-lg max-h-[85vh] flex flex-col p-6 overflow-hidden">
            <DialogHeader className="shrink-0 pb-2 border-b border-slate-100">
              <DialogTitle className="flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-blue-600" />
                Consultation Details
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-3 overflow-y-auto flex-1 pr-1 [scrollbar-gutter:stable]">
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Reason for Visit</label>
                {(() => {
                  const currentReason = reason || visit?.reasonForVisit || consultation?.reasonForVisit || '';
                  const parsed = parseReasonForVisit(currentReason);
                  return (
                    <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-100 text-sm font-medium text-slate-800 flex items-center justify-between">
                      <span>{parsed.primary || 'Not specified'}</span>
                      {parsed.sub && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-teal-50 text-teal-700 border border-teal-200">
                          Stage: {parsed.sub}
                        </span>
                      )}
                    </div>
                  );
                })()}
              </div>
              <div className="space-y-1">
                <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Clinical Notes</label>
                <div className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-100 text-sm text-slate-700 whitespace-pre-wrap min-h-[80px]">
                  {notes
                    ? notes
                      .replace(/\n?\[Consultation Fee Waiver Reason:[^\]]*\]/gi, '')
                      .replace(/\n?\[Treatment Fee Waiver Reason:[^\]]*\]/gi, '')
                      .trim() || 'No clinical notes recorded.'
                    : 'No clinical notes recorded.'}
                </div>
              </div>
              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-sm">
                <span className="font-semibold text-slate-700">Consultation Fee:</span>
                <span className="font-bold text-slate-900 text-base">₹{consultationFee}</span>
              </div>
              {consultationFee === 0 && consultationZeroReason && (
                <div className="space-y-1 pt-1">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Consultation Fee Waiver Reason</label>
                  <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-sm font-medium text-amber-800">
                    {consultationZeroReason}
                  </div>
                </div>
              )}
            </div>
            <DialogFooter className="shrink-0 pt-3 border-t border-slate-100">
              <Button onClick={() => setViewConsultationModalOpen(false)}>Close</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Consultation Modal */}
        <Dialog open={consultationModalOpen} onOpenChange={setConsultationModalOpen}>
          <DialogContent className="sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>Consultation Details</DialogTitle>
            </DialogHeader>
            <div className="space-y-6 py-4">
              <div className="space-y-2 p-3.5 bg-slate-50/70 rounded-xl border border-slate-200/80">
                <div className="flex items-center justify-between">
                  <Label className="text-sm font-semibold text-slate-700">Reason for Visit & Procedure Stage</Label>
                  <span className="text-[11px] text-teal-700 bg-teal-50 border border-teal-200/80 font-medium px-2 py-0.5 rounded-full">
                    Registration Synced
                  </span>
                </div>
                <ReasonForVisitSelector
                  disabled={true}
                  value={reason}
                  onChange={setReason}
                  showLabel={false}
                />
                <p className="text-[11px] text-slate-400">
                  Captured at registration — cannot be changed here.
                </p>
              </div>
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="clinicalNotes" className="text-sm font-semibold text-slate-700">Clinical Notes</Label>
                  <span className="text-[11px] text-slate-400">Click tags to add/remove or type custom notes</span>
                </div>

                {/* Predefined Quick Tags (No scrollbar, wraps cleanly to fit screen) */}
                <div className="p-2.5 bg-slate-50/80 rounded-xl border border-slate-200/80 space-y-1.5">
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                    Quick Dental Tags
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {CLINICAL_NOTE_TAGS.map((tag) => {
                      const isIncluded = notes.toLowerCase().includes(tag.toLowerCase());
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => {
                            if (isIncluded) {
                              // Remove tag from notes
                              const regex = new RegExp(`(^|\\n|,\\s*)${tag}(,\\s*|\\n|$)`, 'gi');
                              const cleaned = notes.replace(regex, '$1').replace(/(^,\s*|,\s*$)/g, '').trim();
                              setNotes(cleaned);
                            } else {
                              // Append tag with comma or newline
                              const newNotes = notes.trim() ? `${notes.trim()}, ${tag}` : tag;
                              setNotes(newNotes);
                            }
                          }}
                          className={`text-xs px-2.5 py-1 rounded-full border transition-all flex items-center gap-1 font-medium ${isIncluded
                            ? 'bg-teal-600 text-white border-teal-600 shadow-xs'
                            : 'bg-white text-slate-600 border-slate-200 hover:border-teal-400 hover:text-teal-700 hover:bg-teal-50/50'
                            }`}
                        >
                          {isIncluded && <span className="text-[10px]">✓</span>}
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <Textarea
                  id="clinicalNotes"
                  className="min-h-[110px] text-sm leading-relaxed"
                  placeholder="Enter clinical observations, diagnoses, patient symptoms, or select from the tags above..."
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                />
              </div>
              <div className="border-t border-slate-100 pt-6">
                <div className="space-y-2 max-w-xs">
                  <Label htmlFor="consultationFee" className="text-sm font-semibold text-slate-700">Consultation Fee (₹)</Label>
                  <Input
                    id="consultationFee"
                    type="number"
                    min="0"
                    step="50"
                    value={consultationFee}
                    onChange={(e) => {
                      const val = Number(e.target.value) || 0;
                      setConsultationFee(val);
                      if (val > 0) {
                        setConsultationZeroReason('');
                        setConsultationZeroError('');
                      }
                    }}
                  />
                  {consultationFee === 0 && (
                    <div className="text-xs pt-1">
                      {consultationZeroReason ? (
                        <div className="flex items-center justify-between p-2 rounded-lg bg-amber-50 border border-amber-200">
                          <div>
                            <span className="text-[10px] font-bold text-amber-800 uppercase tracking-wider block">
                              Fee Waiver Reason
                            </span>
                            <span className="text-xs font-semibold text-amber-900">
                              {consultationZeroReason}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setIsConsultationZeroFeeModalOpen(true)}
                            className="text-xs font-semibold text-amber-800 underline hover:text-amber-900 ml-2"
                          >
                            Edit
                          </button>
                        </div>
                      ) : (
                        <span className="text-amber-600 font-medium">
                          ₹0 consultation fee requires a waiver reason before saving.
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setConsultationModalOpen(false)} disabled={isSavingConsultation}>Cancel</Button>
              <Button onClick={handleSaveConsultation} loading={isSavingConsultation} loadingText="Saving...">Save Consultation</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Modal for ₹0 Consultation Fee Reason */}
        <Dialog open={isConsultationZeroFeeModalOpen} onOpenChange={setIsConsultationZeroFeeModalOpen}>
          <DialogContent className="max-w-md w-full p-5 gap-3.5 bg-white rounded-2xl shadow-xl">
            <DialogHeader className="space-y-1">
              <DialogTitle className="text-base font-bold text-slate-800 flex items-center gap-2">
                <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-amber-100 text-amber-700">
                  <AlertCircle className="w-4 h-4" />
                </span>
                Reason for ₹0 Consultation Fee
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500">
                Please specify why no consultation fee is charged for this visit. Required for clinical audit and fee waiver records.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3.5 py-1">
              {/* Quick Tags */}
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                  Select Reason Tag
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    'Free Follow-up (Within 7 Days)',
                    'Courtesy / Staff / Family',
                    'Initial Screening / Camp',
                    'Second Opinion / Enquiry Only',
                    'Doctor Discretion / Waived'
                  ].map((tag) => (
                    <button
                      type="button"
                      key={tag}
                      onClick={() => {
                        setConsultationZeroReason(tag);
                        setConsultationZeroError('');
                      }}
                      className={`text-xs px-2.5 py-1 rounded-lg border transition-all ${consultationZeroReason === tag
                        ? 'bg-amber-600 text-white border-amber-600 font-semibold shadow-xs'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-amber-50 hover:border-amber-300'
                        }`}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Reason Details / Notes <span className="text-rose-500">*</span>
                </label>
                <Textarea
                  placeholder="Enter reason for ₹0 consultation fee (e.g. Free checkup, family courtesy, camp referral)..."
                  value={consultationZeroReason}
                  onChange={(e) => {
                    setConsultationZeroReason(e.target.value);
                    if (e.target.value.trim()) setConsultationZeroError('');
                  }}
                  rows={3}
                  className={`text-xs bg-white resize-none ${consultationZeroError ? 'border-rose-500 focus-visible:ring-rose-400' : 'border-slate-200'
                    }`}
                />
                {consultationZeroError && (
                  <p className="text-[11px] text-rose-600 font-medium mt-1">{consultationZeroError}</p>
                )}
              </div>
            </div>

            <DialogFooter className="gap-2 sm:gap-0 pt-2 border-t border-slate-100">
              <Button
                variant="outline"
                size="sm"
                className="text-xs"
                onClick={() => {
                  setConsultationZeroError('');
                  setIsConsultationZeroFeeModalOpen(false);
                }}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="text-xs font-bold bg-teal-600 hover:bg-teal-700 text-white"
                onClick={() => {
                  if (!consultationZeroReason.trim()) {
                    setConsultationZeroError('Please select or provide a reason for ₹0 consultation fee.');
                    return;
                  }
                  // Close ONLY this waiver reason modal - do NOT contaminate clinical notes
                  setIsConsultationZeroFeeModalOpen(false);
                }}
              >
                Confirm Reason
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Prescription Modal — DndContext lives INSIDE the Dialog to avoid portal issues */}
        <Dialog open={prescriptionModalOpen} onOpenChange={(open) => {
          if (!open) {
            resetPrescriptionToSaved()
            setShowRxValidation(false)
          }
          setPrescriptionModalOpen(open)
        }}>
          <DialogContent className="max-w-5xl h-[90vh] flex flex-col p-0 gap-0">
            <DialogHeader className="px-6 py-4 bg-white border-b border-slate-100 shrink-0">
              <DialogTitle>Prescription</DialogTitle>
            </DialogHeader>

            <DndContext sensors={rxSensors} onDragEnd={handleRxDragEnd}>
              <div className="flex-1 overflow-hidden grid grid-cols-5 gap-0 min-h-0">

                {/* ── Left: Medicine catalog ── */}
                <div className="col-span-2 border-r border-slate-100 flex flex-col overflow-hidden">
                  <div className="p-3 border-b border-slate-100 bg-slate-50">
                    <div className="relative">
                      <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
                      <Input
                        placeholder="Search medicines..."
                        className="pl-9 h-9 text-sm bg-white"
                        value={medSearch}
                        onChange={e => setMedSearch(e.target.value)}
                        autoFocus={false}
                      />
                    </div>
                  </div>
                  <div className="flex-1 overflow-y-auto p-3 space-y-2">
                    {filteredMedicines.length === 0 ? (
                      <div className="text-center py-8 text-slate-400 text-sm">No medicines in stock.</div>
                    ) : (
                      filteredMedicines.map(med => (
                        <DraggableMedItem key={med.id} medicine={med} onAdd={handleAddMedicine} />
                      ))
                    )}
                  </div>
                </div>

                {/* ── Right: Prescription drop area ── */}
                <div className="col-span-3 flex flex-col overflow-hidden bg-slate-50/30">
                  <div className="px-4 py-2.5 border-b border-slate-100 bg-white flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Prescribed Medicines</span>
                    <span className="text-xs text-slate-400">{activePrescription.length} item{activePrescription.length !== 1 ? 's' : ''}</span>
                  </div>
                  <PrescriptionDropArea>
                    {activePrescription.length === 0 ? (
                      <div className="m-auto flex flex-col items-center text-center text-slate-400 py-12 px-4">
                        <div className="w-14 h-14 rounded-full bg-slate-100 border-2 border-dashed border-slate-200 flex items-center justify-center mb-4">
                          <Pill className="w-6 h-6 text-slate-300" />
                        </div>
                        <p className="font-medium text-slate-500 text-sm">No medicines added yet</p>
                        <p className="text-xs mt-1 text-slate-400">Drag from the catalog or click <strong>+ Add</strong></p>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {activePrescription.map(item => (
                          <RxRow
                            key={item.id}
                            item={item}
                            showValidation={showRxValidation}
                            onUpdateField={updateItemField}
                            onUpdateFields={updateItemFields}
                            onRemove={removeItem}
                          />
                        ))}
                      </div>
                    )}
                  </PrescriptionDropArea>
                </div>
              </div>
            </DndContext>

            <DialogFooter className="px-6 py-4 bg-white border-t border-slate-100 shrink-0 sm:justify-between items-center gap-3">
              <div className="flex-1 text-left">
                {showRxValidation && rxItemsMissingInstructions.length > 0 && (
                  <p className="text-xs font-medium text-rose-600 flex items-center gap-1.5">
                    <AlertCircle className="h-4 w-4 shrink-0" />
                    Select instructions for: {rxItemsMissingInstructions.map(i => i.name).join(', ')}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button variant="outline" onClick={handleClosePrescriptionModal} disabled={isSavingPrescription}>Cancel</Button>
                <Button
                  onClick={handleSavePrescription}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white"
                  disabled={activePrescription.length === 0}
                  loading={isSavingPrescription}
                  loadingText="Saving Prescription..."
                >
                  Save Prescription ({activePrescription.length})
                </Button>
              </div>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* View Prescription Modal (Read-only) */}
        <Dialog open={viewPrescriptionModalOpen} onOpenChange={setViewPrescriptionModalOpen}>
          <DialogContent className="sm:max-w-xl">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-indigo-600" />
                Prescription Details
              </DialogTitle>
            </DialogHeader>
            <div className="py-2">
              <div className="bg-slate-50 rounded-xl border border-slate-100 overflow-hidden">
                <table className="w-full text-sm text-left">
                  <thead className="text-xs text-slate-500 uppercase border-b border-slate-200/60 bg-white/70">
                    <tr>
                      <th className="px-4 py-2.5 font-semibold">Medicine</th>
                      <th className="px-3 py-2.5 font-semibold">Type</th>
                      <th className="px-3 py-2.5 font-semibold">Qty</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100/70">
                    {prescription?.items && prescription.items.length > 0 ? (
                      prescription.items.map(item => {
                        const medName = medicines.find(m => m.id === item.medicineId)?.name || 'Unknown'
                        return (
                          <tr key={item.id}>
                            <td className="px-4 py-3 font-medium text-slate-900">
                              <div>{medName}</div>
                              {item.instructions && (
                                <div className="text-xs text-indigo-600 font-normal mt-0.5">{item.instructions}</div>
                              )}
                            </td>
                            <td className="px-3 py-3 text-slate-600">{item.dosage || '-'}</td>
                            <td className="px-3 py-3 font-semibold text-slate-800">{item.quantity}</td>
                          </tr>
                        )
                      })
                    ) : (
                      <tr>
                        <td colSpan={3} className="px-4 py-6 text-center text-sm text-slate-400">
                          No medicines prescribed.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 p-3 bg-white rounded-xl border border-slate-200/80 shadow-xs flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold text-slate-800">Dr. N MOHAMED RAFI B D S</div>
                  <div className="text-[11px] text-slate-500 font-medium">Dental Surgeon • Reg. No: 1305</div>
                  <div className="text-[10px] text-slate-400">Rafi Dental Clinic</div>
                </div>
                <div className="text-right flex flex-col items-end">
                  <div className="text-[10px] text-slate-400 font-medium uppercase tracking-wider mb-0.5">Doctor Digital Signature</div>
                  <img src="/bria-rmbg3-cutout.png" alt="Doctor Signature" className="h-14 w-auto object-contain" />
                </div>
              </div>
            </div>
            <DialogFooter className="flex sm:justify-between items-center gap-2">
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={handlePrintPrescription} loading={isPrintingRx} loadingText="Opening..." className="text-indigo-600 border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700">
                  <Printer className="h-4 w-4 mr-1.5" /> Print Prescription
                </Button>
                <WhatsAppActionButton
                  type="PRESCRIPTION"
                  entityType="VISIT"
                  entityId={visit.id}
                  patientId={patient.id}
                  recipientName={patient.name}
                  recipientPhone={patient.phone}
                  preferredCommunicationChannel={patient.preferredCommunicationChannel}
                  whatsappAvailable={patient.whatsappAvailable}
                  variant="outline"
                  size="sm"
                  className="h-8 px-3"
                />
              </div>
              <Button onClick={() => setViewPrescriptionModalOpen(false)}>Close</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Complete Consultation Modal */}
        <Dialog open={completeModalOpen} onOpenChange={setCompleteModalOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Complete Consultation?</DialogTitle>
              <DialogDescription>
                {isHeadDoctor
                  ? "Select who will handle payment collection for this patient visit."
                  : "The patient will be sent to the Reception Desk for billing and payment collection."}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4 py-3">
              {isHeadDoctor ? (
                <div className="space-y-2">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-wider block">
                    Payment Collection Handled By
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <div
                      onClick={() => setPaymentOwner('RECEPTION')}
                      className={cn(
                        "cursor-pointer rounded-xl border p-3 flex flex-col justify-between transition-all select-none",
                        paymentOwner === 'RECEPTION'
                          ? "border-indigo-600 bg-indigo-50/60 ring-2 ring-indigo-600/20"
                          : "border-slate-200 bg-white hover:border-slate-300"
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-sm text-slate-900">Reception Desk</span>
                        <span className={cn(
                          "h-4 w-4 rounded-full border flex items-center justify-center",
                          paymentOwner === 'RECEPTION' ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-300"
                        )}>
                          {paymentOwner === 'RECEPTION' && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-500 mt-2">Standard reception payment collection (Default)</span>
                    </div>

                    <div
                      onClick={() => setPaymentOwner('DOCTOR')}
                      className={cn(
                        "cursor-pointer rounded-xl border p-3 flex flex-col justify-between transition-all select-none",
                        paymentOwner === 'DOCTOR'
                          ? "border-indigo-600 bg-indigo-50/60 ring-2 ring-indigo-600/20"
                          : "border-slate-200 bg-white hover:border-slate-300"
                      )}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-sm text-slate-900">Doctor</span>
                        <span className={cn(
                          "h-4 w-4 rounded-full border flex items-center justify-center",
                          paymentOwner === 'DOCTOR' ? "border-indigo-600 bg-indigo-600 text-white" : "border-slate-300"
                        )}>
                          {paymentOwner === 'DOCTOR' && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-500 mt-2">Doctor collects patient payment in workspace</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="bg-emerald-50 rounded-xl p-3 border border-emerald-200 text-xs text-emerald-800 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>Forwarding visit to Reception Desk for payment and checkout.</span>
                </div>
              )}

              {/* Payment preview for Head Doctor collecting payment */}
              {isHeadDoctor && paymentOwner === 'DOCTOR' && (
                <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200 space-y-1.5 text-xs">
                  <div className="font-semibold text-slate-500 uppercase tracking-wider text-[10px] pb-1 border-b border-slate-200">
                    Payment Calculation Preview
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Consultation Fee:</span>
                    <span className="font-semibold text-slate-900">₹{consultationFee || 0}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Treatment Fee:</span>
                    <span className="font-semibold text-slate-900">₹{treatmentFee || 0}</span>
                  </div>
                  {patientPendingSummary.pendingBalance > 0 && (
                    <div className="flex justify-between text-amber-700 font-semibold">
                      <span>Previous Pending Balance:</span>
                      <span>₹{patientPendingSummary.pendingBalance.toLocaleString('en-IN')}</span>
                    </div>
                  )}
                  {calculatedMedicineCost > 0 && (
                    <div className="flex justify-between text-slate-600">
                      <span>Medicine Cost:</span>
                      <span className="font-semibold text-slate-900">₹{calculatedMedicineCost}</span>
                    </div>
                  )}
                  <div className="pt-2 border-t border-slate-200 flex justify-between font-bold text-sm text-indigo-700">
                    <span>Total Amount Due:</span>
                    <span>₹{(totalCalculatedDue + patientPendingSummary.pendingBalance).toLocaleString('en-IN')}</span>
                  </div>
                  {remainingBalance > 0 && (
                    <div className="flex justify-between text-amber-700 font-medium pt-1 text-[11px]">
                      <span>Remaining Balance to Collect:</span>
                      <span>₹{remainingBalance}</span>
                    </div>
                  )}

                  {/* Audit Amount Field (Specialized for Doctor Workspace) */}
                  <div className="pt-2.5 mt-2 border-t border-slate-200/90 space-y-2">
                    <div className="flex items-center justify-between">
                      <Label htmlFor="auditAmountInput" className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                        <span>Audit Amount (₹)</span>
                        <span className="text-[10px] font-normal text-slate-400 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">Optional</span>
                      </Label>
                      {auditAmount && parseFloat(auditAmount) > 0 && (
                        <span className="text-[10px] text-emerald-700 font-semibold bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                          Receipt Scale: ₹{parseFloat(auditAmount).toLocaleString('en-IN')}
                        </span>
                      )}
                    </div>
                    <div className="relative">
                      <Input
                        id="auditAmountInput"
                        type="number"
                        min="1"
                        step="1"
                        placeholder="e.g. 20000 (enter to generate audit receipt)"
                        value={auditAmount}
                        onChange={(e) => handleAuditAmountChange(e.target.value)}
                        className="h-9 text-sm bg-white border-slate-300 focus:border-indigo-500 pr-8"
                      />
                      {auditAmount && (
                        <button
                          type="button"
                          onClick={() => handleAuditAmountChange('')}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs px-1 cursor-pointer"
                        >
                          ✕
                        </button>
                      )}
                    </div>
                    <p className="text-[10.5px] text-slate-500 leading-tight">
                      When provided, the downloadable receipt PDF considers only ₹{auditAmount || '...'} as the amount without altering clinic records or reception desk process visit billing.
                    </p>

                    {/* Downloadable PDF Documents */}
                    <div className="pt-1 flex flex-col gap-1.5">
                      {auditAmount && parseFloat(auditAmount) > 0 ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleDownloadReceipt(parseFloat(auditAmount))}
                          disabled={isDownloadingReceipt}
                          className="w-full h-9 bg-emerald-50 hover:bg-emerald-100 border-emerald-300 text-emerald-800 font-semibold text-xs flex items-center justify-center gap-2 shadow-xs transition-colors cursor-pointer"
                        >
                          <Download className="w-4 h-4 text-emerald-600" />
                          {isDownloadingReceipt ? 'Generating Receipt...' : `Download Audit Receipt (₹${parseFloat(auditAmount).toLocaleString('en-IN')})`}
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleDownloadReceipt()}
                          disabled={isDownloadingReceipt}
                          className="w-full h-9 bg-emerald-50 hover:bg-emerald-100 border-emerald-300 text-emerald-800 font-semibold text-xs flex items-center justify-center gap-2 shadow-xs transition-colors cursor-pointer"
                        >
                          <Receipt className="w-4 h-4 text-emerald-600" />
                          {isDownloadingReceipt ? 'Generating Receipt...' : 'Download Payment Receipt'}
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleDownloadInvoice}
                        loading={isDownloadingInvoice}
                        loadingText="Generating Invoice..."
                        className="w-full h-8 bg-blue-50/70 hover:bg-blue-100/80 border-blue-200 text-blue-700 font-medium text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer"
                      >
                        <FileText className="w-3.5 h-3.5 text-blue-600" />
                        Download Tax Invoice
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              {/* Billing Summary for Duty Doctor forwarding to Reception */}
              {!isHeadDoctor && (
                <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200 space-y-1.5 text-xs">
                  <div className="font-semibold text-slate-500 uppercase tracking-wider text-[10px] pb-1 border-b border-slate-200">
                    Billing Summary
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Consultation Fee:</span>
                    <span className="font-semibold text-slate-900">₹{consultationFee || 0}</span>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Treatment Fee:</span>
                    <span className="font-semibold text-slate-900">₹{treatmentFee || 0}</span>
                  </div>
                  {patientPendingSummary.pendingBalance > 0 && (
                    <div className="flex justify-between text-amber-700 font-semibold">
                      <span>Previous Pending Balance:</span>
                      <span>₹{patientPendingSummary.pendingBalance.toLocaleString('en-IN')}</span>
                    </div>
                  )}
                  {calculatedMedicineCost > 0 && (
                    <div className="flex justify-between text-slate-600">
                      <span>Medicine Cost:</span>
                      <span className="font-semibold text-slate-900">₹{calculatedMedicineCost}</span>
                    </div>
                  )}
                  <div className="pt-2 border-t border-slate-200 flex justify-between font-bold text-sm text-indigo-700">
                    <span>Total Amount Due:</span>
                    <span>₹{(totalCalculatedDue + patientPendingSummary.pendingBalance).toLocaleString('en-IN')}</span>
                  </div>
                </div>
              )}
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => setCompleteModalOpen(false)} disabled={isCompletingVisit}>Cancel</Button>
              <Button
                onClick={() => handleComplete()}
                loading={isCompletingVisit}
                loadingText={paymentOwner === 'DOCTOR' ? 'Completing...' : 'Completing Visit...'}
                className="bg-indigo-600 hover:bg-indigo-700 text-white font-medium"
              >
                {paymentOwner === 'DOCTOR' ? 'Complete & Collect Payment' : 'Complete Consultation'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Doctor Payment Modal */}
        <Dialog open={doctorPaymentModalOpen} onOpenChange={setDoctorPaymentModalOpen}>
          <DialogContent className="sm:max-w-md max-h-[90vh] flex flex-col p-0 overflow-hidden">
            <DialogHeader className="px-5 py-4 border-b border-slate-100 bg-white shrink-0">
              <DialogTitle className="flex items-center gap-2 text-base">
                <CreditCard className="w-4 h-4 text-indigo-600" />
                Collect Patient Payment
              </DialogTitle>
              <DialogDescription className="text-xs">
                Process payment directly as the attending doctor for {patient?.name}.
              </DialogDescription>
            </DialogHeader>

            <div className="p-5 space-y-3.5 overflow-y-auto flex-1">
              {/* Fee Breakdown Summary */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1.5 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>Consulting: <strong className="text-slate-900">₹{consultationFee || 0}</strong></span>
                  <span>Treatment: <strong className="text-slate-900">₹{treatmentFee || 0}</strong></span>
                  {calculatedMedicineCost > 0 && (
                    <span>Medicine: <strong className="text-slate-900">₹{calculatedMedicineCost}</strong></span>
                  )}
                </div>
                <div className="pt-2 border-t border-slate-200 flex justify-between font-bold text-sm text-slate-900">
                  <span>Total Due:</span>
                  <span className="text-indigo-700">₹{totalCalculatedDue}</span>
                </div>
                {totalPaid > 0 && (
                  <div className="flex justify-between text-xs text-emerald-600 font-semibold">
                    <span>Already Paid:</span>
                    <span>₹{totalPaid}</span>
                  </div>
                )}
                <div className="flex justify-between text-xs text-amber-700 font-bold pt-1 border-t border-dashed border-slate-200">
                  <span>Remaining Balance:</span>
                  <span>₹{remainingBalance}</span>
                </div>
              </div>

              {/* Audit Receipt & Invoice in Doctor Payment Dialog */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-700 text-xs">Documents Ready for Download</span>
                  {auditAmount && parseFloat(auditAmount) > 0 && (
                    <span className="text-[10px] text-emerald-700 font-medium bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">
                      Audit: ₹{parseFloat(auditAmount).toLocaleString('en-IN')}
                    </span>
                  )}
                </div>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleDownloadReceipt(auditAmount ? parseFloat(auditAmount) : undefined)}
                    disabled={isDownloadingReceipt}
                    className="flex-1 h-8 bg-white border-emerald-300 text-emerald-700 hover:bg-emerald-50 font-medium text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Receipt className="w-3.5 h-3.5 text-emerald-600" />
                    Receipt
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleDownloadInvoice}
                    loading={isDownloadingInvoice}
                    loadingText="Generating..."
                    className="flex-1 h-8 bg-white border-blue-300 text-blue-700 hover:bg-blue-50 font-medium text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5 text-blue-600" />
                    Invoice
                  </Button>
                </div>
              </div>

              {/* Payment Method Selector */}
              <PaymentMethodSelector
                value={doctorPaymentMethod}
                onChange={setDoctorPaymentMethod}
                compact
              />

              {/* Payment Amount */}
              <div className="space-y-1">
                <Label htmlFor="docPayAmount" className="text-xs font-semibold text-slate-700">
                  Payment Amount to Collect (₹)
                </Label>
                <Input
                  id="docPayAmount"
                  type="number"
                  min="1"
                  step="1"
                  value={doctorPaymentAmount}
                  onChange={e => setDoctorPaymentAmount(e.target.value)}
                  placeholder="Enter amount"
                  className="h-9 text-sm"
                />
              </div>

              {/* Notes for Partial Payment */}
              {parseFloat(doctorPaymentAmount) < remainingBalance && (
                <div className="space-y-1">
                  <Label htmlFor="docPayNotes" className="text-xs font-semibold text-amber-700">
                    Partial Payment Reason (Required)
                  </Label>
                  <Input
                    id="docPayNotes"
                    value={doctorPaymentNotes}
                    onChange={e => setDoctorPaymentNotes(e.target.value)}
                    placeholder="e.g. Patient will pay remaining balance on next visit"
                    className="h-9 text-xs"
                  />
                </div>
              )}
            </div>

            <DialogFooter className="px-5 py-3 border-t border-slate-100 bg-slate-50/50 shrink-0 flex sm:justify-between items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setDoctorPaymentModalOpen(false);
                  navigate('/queue');
                }}
                disabled={isProcessingPayment}
              >
                Skip / Back to Queue
              </Button>
              <Button
                size="sm"
                onClick={handleConfirmDoctorPayment}
                disabled={!doctorPaymentMethod || !doctorPaymentAmount}
                loading={isProcessingPayment}
                loadingText="Processing..."
                className="bg-indigo-600 hover:bg-indigo-700 text-white font-medium"
              >
                Confirm & Record Payment
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Transfer Modal */}
        <Dialog open={transferModalOpen} onOpenChange={setTransferModalOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Transfer Patient</DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <p className="text-sm text-slate-500">
                Select another doctor to transfer this patient to. They will be placed in the selected doctor's queue.
              </p>
              <div className="space-y-2">
                <label className="text-sm font-semibold text-slate-700">Select Doctor</label>
                <Select value={transferDoctorId} onValueChange={setTransferDoctorId}>
                  <SelectTrigger className="bg-white">
                    <SelectValue placeholder="Choose a doctor" />
                  </SelectTrigger>
                  <SelectContent className="z-[9999]">
                    {staff.filter(s => ['Head Doctor', 'Duty Doctor'].includes(s.role) && s.status === 'Active').map(d => (
                      <SelectItem key={d.id} value={d.id}>{d.name} ({d.role})</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setTransferModalOpen(false)} disabled={isTransferring}>Cancel</Button>
              <Button onClick={handleTransfer} disabled={!transferDoctorId} loading={isTransferring} loadingText="Transferring...">Transfer Patient</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* External Doctor Advice & Medical Clearance Modal */}
        {patient && visitId && (
          <ExternalDoctorAdviceModal
            open={externalAdviceModalOpen}
            onOpenChange={setExternalAdviceModalOpen}
            visitId={visitId}
            patient={patient}
            doctorId={visit?.doctorId || undefined}
            initialReason={consultation?.reasonForVisit || reason || ''}
            plannedProcedures={plannedProceduresList}
            onAdviceUpdated={fetchExternalAdvices}
          />
        )}

        {/* Patient History Drawer */}
        <Sheet open={historyDrawerOpen} onOpenChange={setHistoryDrawerOpen}>
          <SheetContent side="right" className="w-[450px] sm:w-[580px] p-0 flex flex-col bg-slate-50 h-full">
            <SheetTitle className="sr-only">Patient History</SheetTitle>

            {/* Drawer Header */}
            <div className="h-16 pl-6 pr-14 border-b border-slate-200 bg-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <History className="w-5 h-5 text-indigo-600" />
                <h2 className="text-lg font-semibold text-slate-900">Patient History</h2>
              </div>
              <Badge variant="outline" className="bg-slate-100 text-slate-600 text-xs font-mono font-medium">
                {patient.id.split('-')[0].toUpperCase()}
              </Badge>
            </div>

            {/* Current Patient Header Bar */}
            <div className="px-6 py-4 bg-white border-b border-slate-100 shadow-xs">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-bold text-slate-900 text-base">{patient.name}</h3>
                  <div className="flex items-center gap-3 text-xs text-slate-500 mt-1">
                    <span>{patient.age} Yrs, {patient.gender}</span>
                    <span>•</span>
                    <span>{patient.phone}</span>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider block">Current Visit</span>
                  <Badge variant="secondary" className="mt-0.5 text-xs bg-indigo-50 text-indigo-700 border-indigo-100">
                    Active in Workspace
                  </Badge>
                </div>
              </div>
            </div>

            {/* Previous Visits List */}
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              <div className="flex items-center justify-between mb-2">
                <h4 className="text-xs font-bold text-slate-500 uppercase tracking-wider">Previous Visits</h4>
                <span className="text-xs text-slate-400 font-medium">
                  {patientVisits.filter(v => v.id !== visit.id).length} previous record{patientVisits.filter(v => v.id !== visit.id).length !== 1 ? 's' : ''}
                </span>
              </div>

              {(() => {
                const previousVisits = patientVisits
                  .filter(v => v.id !== visit.id)
                  .sort((a, b) => new Date(b.createdAt || Date.now()).getTime() - new Date(a.createdAt || Date.now()).getTime());

                if (previousVisits.length === 0) {
                  return (
                    <div className="bg-white rounded-xl border border-slate-200/80 p-8 text-center text-slate-400">
                      <div className="w-12 h-12 bg-slate-50 rounded-full border border-dashed border-slate-200 flex items-center justify-center mx-auto mb-3">
                        <Clock className="w-5 h-5 text-slate-400" />
                      </div>
                      <p className="font-medium text-slate-600 text-sm">No previous visit history.</p>
                      <p className="text-xs text-slate-400 mt-1">This is the patient's first documented visit at DentalCore.</p>
                    </div>
                  );
                }

                return (
                  <div className="space-y-3">
                    {previousVisits.map((prevVisit) => {
                      const prevDoctor = staff.find((s: any) => s.id === prevVisit.doctorId);
                      const isCompleted = prevVisit.status === 'COMPLETED';
                      const isCancelled = prevVisit.status === 'CANCELLED';

                      return (
                        <div
                          key={prevVisit.id}
                          className="bg-white rounded-xl border border-slate-200/80 p-4 shadow-2xs hover:border-indigo-200 transition-colors"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="space-y-1.5 flex-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-semibold text-slate-900 text-sm">
                                  {formatDateDMY(prevVisit.createdAt || Date.now())}
                                </span>
                                <span className="text-xs text-slate-400">
                                  {new Date(prevVisit.createdAt || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                </span>
                                <Badge
                                  className={cn(
                                    "text-[10px] px-2 py-0.5",
                                    isCompleted ? "bg-emerald-50 text-emerald-700 border-emerald-200" :
                                      isCancelled ? "bg-rose-50 text-rose-700 border-rose-200" :
                                        "bg-slate-100 text-slate-700 border-slate-200"
                                  )}
                                >
                                  {prevVisit.status}
                                </Badge>
                              </div>

                              <div className="text-xs text-slate-600 flex items-center gap-1.5">
                                <span className="font-medium text-slate-700">Doctor:</span>
                                <span>{prevDoctor?.name || 'Unassigned Doctor'}</span>
                              </div>

                              <div className="text-xs text-slate-600 flex items-center gap-1.5">
                                <span className="font-medium text-slate-700">Type:</span>
                                <span>{prevVisit.appointmentId ? 'Appointment' : 'Walk-in'}</span>
                              </div>

                              <div className="text-xs text-slate-600 flex items-center gap-1.5 flex-wrap">
                                <span className="font-medium text-slate-700">Reason: </span>
                                {(() => {
                                  const parsed = parseReasonForVisit(prevVisit.reasonForVisit);
                                  return (
                                    <div className="inline-flex items-center gap-1">
                                      <span className="text-slate-800 font-medium">{parsed.primary || 'General Consultation'}</span>
                                      {parsed.sub && (
                                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-teal-50 text-teal-700 border border-teal-200">
                                          {parsed.sub}
                                        </span>
                                      )}
                                    </div>
                                  );
                                })()}
                              </div>
                            </div>

                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => setViewingHistoricalVisitId(prevVisit.id)}
                              className="text-indigo-600 border-indigo-200 hover:bg-indigo-50 hover:text-indigo-700 shrink-0 text-xs px-3 h-8 shadow-2xs"
                            >
                              View
                            </Button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>

            {/* Drawer Footer */}
            <div className="p-4 bg-white border-t border-slate-200 shrink-0">
              <Button
                variant="outline"
                onClick={() => setHistoryDrawerOpen(false)}
                className="w-full text-slate-700"
              >
                Close
              </Button>
            </div>
          </SheetContent>
        </Sheet>

        {/* Read-only Historical Visit Details Dialog */}
        <Dialog open={!!viewingHistoricalVisitId} onOpenChange={(open) => !open && setViewingHistoricalVisitId(null)}>
          <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto p-0">
            <DialogHeader className="p-6 pb-4 border-b border-slate-200 bg-white">
              <DialogTitle className="flex items-center gap-2 text-slate-900">
                <History className="w-5 h-5 text-indigo-600" />
                Historical Visit Records
              </DialogTitle>
              <DialogDescription>
                Review the read-only clinical records for this completed visit.
              </DialogDescription>
            </DialogHeader>
            <div className="p-0">
              {viewingHistoricalVisitId && (
                <HistoricalVisitDetails
                  visitId={viewingHistoricalVisitId}
                />
              )}
            </div>
            <DialogFooter className="p-4 bg-white border-t border-slate-200">
              <Button variant="outline" onClick={() => setViewingHistoricalVisitId(null)} className="w-full sm:w-auto">
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

      </div>
    </div>
  )
}
