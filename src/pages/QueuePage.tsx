import { useState, useMemo, useEffect, useRef, useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { Search, PlayCircle, Users, Tag, Edit2, Lock, Calendar, AlertCircle } from 'lucide-react'
import { DataTable } from '../components/data-table/data-table'
import { DataTableToolbar } from '../components/data-table/data-table-toolbar'
import { DataTableEmpty } from '../components/data-table/data-table'
import type { ColumnDef } from '@tanstack/react-table'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '../components/ui/dialog'
import { toast } from 'react-hot-toast'

import { useClinicContext } from '../context/ClinicContext'
import { useAuth } from '../context/AuthContext'
import { canAccessRoute } from '../lib/route-permissions'
import { api } from '../lib/api'
import { DiscountModal } from '../components/queue/DiscountModal'
import { TreatmentPlanUI } from '../components/consultation/TreatmentPlanUI'
import { parseReasonForVisit } from '../constants/visitReasons'
import { getPatientPendingVisitsSummary } from '../lib/paymentStatus'

type QueueRow = {
  id: string
  visitId: string
  patientId: string
  assignedDoctorId: string | null
  name: string
  reasonForVisit: string
  visitType: 'Walk-in' | 'Appointment'
  patientType: 'New Patient' | 'Existing Patient'
  status: string
  consultationFee: number
  treatmentFee: number
  medicineCost: number
  discount: number
  discountReason?: string | null
  amountDue?: number
  pendingTreatments?: any[]
}


export function QueuePage() {
  const { queue, patients, visits, consultations, payments, appointments, updateVisit, refreshClinicOperations } = useClinicContext()
  const { currentUser } = useAuth()
  const canManageClinical = currentUser ? canAccessRoute(currentUser.role, '/doctor') : false
  const canEditLockedFee = ['Head Doctor', 'Admin', 'Super Admin'].includes(currentUser?.role || '')
  const todayStr = new Date().toLocaleDateString('en-CA')
  const yesterdayDate = new Date()
  yesterdayDate.setDate(yesterdayDate.getDate() - 1)
  const yesterdayStr = yesterdayDate.toLocaleDateString('en-CA')

  const [selectedDate, setSelectedDate] = useState<string>(todayStr)
  const [datedQueue, setDatedQueue] = useState<any[]>([])
  const [search, setSearch] = useState('')
  const [visitTypeFilter, setVisitTypeFilter] = useState<'all' | 'Walk-in' | 'Appointment'>('all')
  const [discountModalRow, setDiscountModalRow] = useState<QueueRow | null>(null)
  const [editTreatmentRow, setEditTreatmentRow] = useState<QueueRow | null>(null)
  const editTreatmentRollbackRef = useRef<() => Promise<void>>(() => Promise.resolve())
  
  const navigate = useNavigate()

  const fetchDatedQueue = useCallback(async (dateVal: string) => {
    try {
      const res = await api.get<any>(`/api/queue?date=${encodeURIComponent(dateVal)}`)
      setDatedQueue(Array.isArray(res) ? res : res?.data || [])
    } catch (e) {
      console.error('Failed to fetch dated queue:', e)
    }
  }, [])

  // Initial sync on mount; ongoing live queue sync is handled by ClinicContext every 10s
  useEffect(() => {
    refreshClinicOperations();
  }, [refreshClinicOperations]);

  useEffect(() => {
    if (selectedDate === todayStr) return;
    fetchDatedQueue(selectedDate);
    const timer = setInterval(() => {
      if (!document.hidden) {
        fetchDatedQueue(selectedDate);
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [selectedDate, todayStr, fetchDatedQueue]);

  const activeQueueList = selectedDate === todayStr ? queue : datedQueue;

  // Map Canonical Context Data to UI view model
  const queueRows: QueueRow[] = useMemo(() => {
    return activeQueueList.map(q => {
      const v = visits.find(visit => visit.id === q.visitId)
      const p = patients.find(pt => pt.id === q.patientId) || 
                (q as any).visit?.patient || 
                (v as any)?.patient ||
                patients.find(pt => pt.id === v?.patientId)

      // Determine Visit Type: Appointment if visit is linked to appointment or appointment exists for this visit, else Walk-in
      const isAppointment = Boolean(v?.appointmentId) || appointments.some(a => a.id === v?.appointmentId)
      const visitType: 'Walk-in' | 'Appointment' = isAppointment ? 'Appointment' : 'Walk-in'

      // Calculate Patient Type
      const patientVisits = visits.filter(visit => visit.patientId === q.patientId)
      const hasPastCompletedVisit = patientVisits.some(visit => visit.id !== q.visitId && visit.status === 'COMPLETED')
      const patientType = hasPastCompletedVisit ? 'Existing Patient' : 'New Patient'

      return {
        id: q.id,
        visitId: q.visitId,
        patientId: p?.id || q.patientId,
        assignedDoctorId: q.assignedDoctorId || null,
        name: p?.name || (q as any).visit?.patient?.name || (v as any)?.patient?.name || 'Unknown Patient',
        reasonForVisit: v?.reasonForVisit || 'Not Specified',
        visitType,
        patientType,
        status: q.status,
        consultationFee: v?.consultationFee ?? (q as any).visit?.consultationFee ?? 0,
        treatmentFee: v?.treatmentFee ?? (q as any).visit?.treatmentFee ?? 0,
        medicineCost: v?.medicineCost ?? (q as any).visit?.medicineCost ?? 0,
        discount: v?.discount ?? (q as any).visit?.discount ?? 0,
        discountReason: v?.discountReason ?? (q as any).visit?.discountReason ?? null,
        amountDue: v?.amountDue ?? (q as any).visit?.amountDue ?? 0,
        pendingTreatments: (q as any).pendingTreatments || []
      }
    })
  }, [activeQueueList, patients, visits, appointments])

  const editTreatmentPendingSummary = useMemo(() => {
    if (!editTreatmentRow) {
      return { pendingBalance: 0, totalBilled: 0, totalPaid: 0, pendingVisitsCount: 0, pendingVisits: [] };
    }
    const summary = getPatientPendingVisitsSummary({
      patientId: editTreatmentRow.patientId,
      visits,
      payments,
      excludeActiveVisitId: editTreatmentRow.visitId,
    });
    const otherVisits = summary.pendingVisits.filter(pv => pv.visitId !== editTreatmentRow.visitId);
    return {
      pendingBalance: otherVisits.reduce((sum, pv) => sum + pv.balance, 0),
      totalBilled: otherVisits.reduce((sum, pv) => sum + pv.totalDue, 0),
      totalPaid: otherVisits.reduce((sum, pv) => sum + pv.totalPaid, 0),
      pendingVisitsCount: otherVisits.length,
      pendingVisits: otherVisits,
    };
  }, [editTreatmentRow, visits, payments]);

  const editTreatmentVisitConsultation = useMemo(() => {
    if (!editTreatmentRow) return undefined;
    return consultations.find(c => c.visitId === editTreatmentRow.visitId);
  }, [editTreatmentRow, consultations]);

  const handleApplyDiscount = async (discount: number, reason: string) => {
    if (!discountModalRow) return;
    try {
      const res = await updateVisit(discountModalRow.visitId, {
        discount,
        discountReason: reason
      });
      if (res.success) {
        toast.success(discount > 0 ? `₹${discount} discount saved` : 'Discount removed');
        setDiscountModalRow(null);
      } else {
        toast.error(res.error || 'Failed to update discount');
      }
    } catch (err: any) {
      toast.error(err.message || 'Error updating discount');
    }
  };

  const handleAction = async (id: string, action: 'Start') => {
    const row = queueRows.find(q => q.id === id)
    if (!row) return;

    if (action === 'Start') {
      navigate(`/doctor/patient/${row.patientId}?visitId=${row.visitId}`)
    }
  }

  const filteredQueue = useMemo(() => {
    return queueRows.filter(q => {
      // Doctors only see their own assigned patients
      if (canManageClinical && currentUser?.staffId) {
        if (q.assignedDoctorId !== currentUser.staffId) return false
      }

      // Visit Type Filter (Walk-in vs Appointment)
      if (visitTypeFilter !== 'all' && q.visitType !== visitTypeFilter) {
        return false
      }

      // Search filter
      return q.name.toLowerCase().includes(search.toLowerCase()) || 
             q.patientId.toLowerCase().includes(search.toLowerCase()) ||
             q.reasonForVisit.toLowerCase().includes(search.toLowerCase())
    })
  }, [queueRows, canManageClinical, currentUser, visitTypeFilter, search])

  const exportQueue = (format: 'pdf' | 'xlsx' | 'csv') => {
    const query = new URLSearchParams({
      format,
      ...(selectedDate !== todayStr ? { date: selectedDate } : {}),
      ...(search ? { search } : {}),
      ...(visitTypeFilter !== 'all' ? { visitType: visitTypeFilter } : {})
    }).toString();
    api.download(`/api/queue/export?${query}`, `queue_export.${format}`);
  }

  const columns: ColumnDef<QueueRow>[] = useMemo(() => [
    {
      accessorKey: "name",
      header: "Patient Name",
      cell: ({ row }) => (
        <span className="font-semibold text-slate-900 cursor-default">{row.original.name}</span>
      )
    },
    {
      accessorKey: "reasonForVisit",
      header: "Reason for Visit",
      cell: ({ row }) => {
        const { primary, sub } = parseReasonForVisit(row.original.reasonForVisit)
        return (
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-sm font-medium text-slate-700">{primary || row.original.reasonForVisit}</span>
            {sub && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-semibold bg-teal-50 text-teal-700 border border-teal-200">
                {sub}
              </span>
            )}
          </div>
        )
      }
    },
    {
      accessorKey: "visitType",
      header: "Visit Type",
      cell: ({ row }) => {
        const type = row.original.visitType
        return (
          <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
            type === 'Walk-in' 
              ? 'bg-amber-50 text-amber-700 border border-amber-200/60' 
              : 'bg-purple-50 text-purple-700 border border-purple-200/60'
          }`}>
            {type}
          </span>
        )
      }
    },
    {
      accessorKey: "patientType",
      header: "Patient Type",
      cell: ({ row }) => {
        const type = row.original.patientType
        return (
          <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${
            type === 'New Patient' ? 'bg-blue-100 text-blue-800' : 'bg-emerald-100 text-emerald-800'
          }`}>
            {type}
          </span>
        )
      }
    },
    {
      accessorKey: "discount",
      header: "Doctor Discount",
      cell: ({ row }) => {
        const item = row.original;
        const normalizedStatus = (item.status || '').toLowerCase().trim();
        const isReadyForReception = normalizedStatus === 'ready at reception' || 
                                    normalizedStatus === 'ready for reception' || 
                                    normalizedStatus === 'ready for payment' ||
                                    normalizedStatus === 'dispensing' ||
                                    normalizedStatus === 'payment';

        if (!isReadyForReception) {
          return <span className="text-slate-400 text-xs pl-4 font-medium">Nil</span>;
        }

        const discount = item.discount || 0;
        const hasDiscount = discount > 0;

        if (hasDiscount) {
          return (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setDiscountModalRow(item);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-300 hover:bg-amber-100 hover:border-amber-400 shadow-2xs cursor-pointer transition-all"
              title={`Discount: ₹${discount}${item.discountReason ? ` (${item.discountReason})` : ''} — Click to view breakup / edit`}
            >
              <Tag className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span>
                Discount: <span className="font-bold text-amber-900">₹{discount}</span>
              </span>
            </button>
          );
        }

        return (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setDiscountModalRow(item);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-amber-50 text-amber-800 border-2 border-amber-400 hover:bg-amber-100 hover:border-amber-500 shadow-2xs cursor-pointer transition-all"
            title="Add Doctor Discount & View Bill Breakup"
          >
            <Tag className="w-3.5 h-3.5 text-amber-700 shrink-0" />
            <span>+ Add Discount</span>
          </button>
        );
      }
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => {
        const item = row.original;
        const normalizedStatus = (item.status || '').toLowerCase().trim();
        const isReadyForReception = normalizedStatus === 'ready at reception' || 
                                    normalizedStatus === 'ready for reception' || 
                                    normalizedStatus === 'ready for payment' ||
                                    normalizedStatus === 'dispensing' ||
                                    normalizedStatus === 'payment';

        if (isReadyForReception) {
          return (
            <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold bg-emerald-100 text-emerald-800">
              Ready at Reception
            </span>
          );
        }

        if (item.status === 'Transferred') {
          return (
            <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold bg-amber-100 text-amber-800">
              Transferred
            </span>
          );
        }

        if (item.status === 'Paid' || item.status === 'Completed') {
          return (
            <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold bg-emerald-100 text-emerald-800">
              {item.status}
            </span>
          );
        }

        return (
          <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium bg-slate-100 text-slate-700">
            {item.status}
          </span>
        );
      }
    },
    {
      accessorKey: "action",
      header: "Action",
      cell: ({ row }) => {
        const item = row.original;
        const normalizedStatus = (item.status || '').toLowerCase().trim();
        const isReadyForReception = normalizedStatus === 'ready at reception' || 
                                    normalizedStatus === 'ready for reception' || 
                                    normalizedStatus === 'ready for payment' ||
                                    normalizedStatus === 'dispensing' ||
                                    normalizedStatus === 'payment';
        const isCompleted = normalizedStatus === 'completed' || normalizedStatus === 'paid';

        if (!canManageClinical) {
          return <span className="text-slate-400 text-xs">—</span>;
        }

        if (item.status === 'Called' || item.status === 'With Doctor' || item.status === 'Waiting' || item.status === 'In Progress' || item.status === 'Transferred') {
          const hasConsultation = consultations.some(c => c.visitId === item.visitId);
          const isResuming = item.status === 'With Doctor' || item.status === 'Transferred' || hasConsultation;
          return (
            <Button size="sm" variant="default" className="h-8 bg-indigo-600 hover:bg-indigo-700 shadow-sm text-white text-xs font-medium" onClick={() => handleAction(item.id, 'Start')}>
              <PlayCircle className="mr-1.5 h-3.5 w-3.5" /> {isResuming ? 'Resume Consulting' : 'Start Consulting'}
            </Button>
          );
        }

        if (isReadyForReception || isCompleted) {
          return (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setEditTreatmentRow(item)}
              className="h-8 px-3 text-xs font-bold border-teal-300 text-teal-700 hover:bg-teal-50 hover:text-teal-800 hover:border-teal-400 shadow-2xs flex items-center gap-1.5 cursor-pointer transition-colors"
              title="Edit procedures for this patient"
            >
              <Edit2 className="w-3.5 h-3.5 text-teal-600" />
              Edit Treatment
            </Button>
          );
        }

        return <span className="text-slate-400 text-xs">—</span>;
      }
    }
  ], [canManageClinical, consultations]);

  return (
    <div className="space-y-6 pb-8 w-full min-w-0">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">Queue</h1>
            {selectedDate !== todayStr && (
              <Badge className="bg-amber-100 text-amber-800 border-amber-200 text-xs font-semibold">
                Viewing: {selectedDate === yesterdayStr ? 'Yesterday' : selectedDate}
              </Badge>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            {selectedDate === todayStr
              ? 'Real-time consultation and clinical treatment queue'
              : `Consultation and clinical queue for ${selectedDate}`}
          </p>
        </div>

        <div className="flex items-center justify-between sm:justify-start bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-semibold w-full sm:w-auto shrink-0">
          <button
            type="button"
            onClick={() => setSelectedDate(yesterdayStr)}
            className={`flex-1 sm:flex-none px-2.5 sm:px-3 py-1.5 rounded-lg transition-all text-center ${
              selectedDate === yesterdayStr
                ? 'bg-white text-amber-700 shadow-xs font-bold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Yesterday
          </button>
          <button
            type="button"
            onClick={() => setSelectedDate(todayStr)}
            className={`flex-1 sm:flex-none px-2.5 sm:px-3 py-1.5 rounded-lg transition-all text-center ${
              selectedDate === todayStr
                ? 'bg-white text-teal-700 shadow-xs font-bold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Today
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
              title="Choose queue date"
            />
          </div>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-100/60 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.04)] overflow-hidden flex flex-col w-full min-w-0">
        <DataTableToolbar
          searchQuery={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search patient, ID or reason..."
          filterSlot={
            <div className="flex items-center gap-2">
              <Select 
                value={visitTypeFilter} 
                onValueChange={(val: 'all' | 'Walk-in' | 'Appointment') => setVisitTypeFilter(val)}
              >
                <SelectTrigger className="h-9 w-36 bg-slate-50 border-slate-200 text-xs font-medium text-slate-700">
                  <SelectValue placeholder="All Types" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Types</SelectItem>
                  <SelectItem value="Walk-in">Walk-in</SelectItem>
                  <SelectItem value="Appointment">Appointment</SelectItem>
                </SelectContent>
              </Select>
            </div>
          }
          exportOptions={{
            pdf: true,
            excel: true,
            csv: true,
            onExport: exportQueue
          }}
        />

        <div className="p-2 sm:p-4 w-full min-w-0 overflow-hidden">
          <DataTable 
            columns={columns} 
            data={filteredQueue}
            emptyState={
              search !== '' || visitTypeFilter !== 'all' ? (
                <DataTableEmpty 
                  icon={Search} 
                  title="No patients found" 
                  description={`No queue entries matching your filter criteria.`}
                />
              ) : (
                <DataTableEmpty 
                  icon={Users}
                  title="Queue is empty" 
                  description="No patients are currently in the queue." 
                />
              )
            }
          />
        </div>
      </div>

      {discountModalRow && (
        <DiscountModal
          isOpen={!!discountModalRow}
          onClose={() => setDiscountModalRow(null)}
          patientName={discountModalRow.name}
          patientId={discountModalRow.patientId}
          visitId={discountModalRow.visitId}
          consultationFee={discountModalRow.consultationFee}
          treatmentFee={discountModalRow.treatmentFee}
          medicineCost={discountModalRow.medicineCost}
          currentDiscount={discountModalRow.discount}
          currentDiscountReason={discountModalRow.discountReason}
          onApplyDiscount={handleApplyDiscount}
        />
      )}

      {/* Edit Treatment Modal (Opened directly from Queue when patient is at Reception) */}
      {editTreatmentRow && (
        <Dialog open={!!editTreatmentRow} onOpenChange={async (open) => {
          if (!open) {
            await editTreatmentRollbackRef.current();
            setEditTreatmentRow(null);
          }
        }}>
          <DialogContent className="max-w-7xl w-[96vw] max-w-full max-h-[96vh] flex flex-col p-0 gap-0 bg-slate-50 overflow-hidden">
            <DialogHeader className="px-3.5 sm:px-5 py-2.5 bg-white border-b border-slate-100 shrink-0 pr-12">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="space-y-0.5">
                  <DialogTitle className="text-base font-bold text-slate-800 flex items-center gap-2">
                    <span>Edit Treatment Plan — {editTreatmentRow.name}</span>
                    {canEditLockedFee ? (
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                        Head Doctor / Admin Fee Edit
                      </span>
                    ) : (
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 flex items-center gap-1">
                        <Lock className="w-3 h-3 text-amber-700" />
                        {editTreatmentRow.status === 'Completed' || editTreatmentRow.status === 'Paid'
                          ? 'Fee Locked (Completed Visit)'
                          : 'Fee Locked (Patient at Reception)'}
                      </span>
                    )}
                  </DialogTitle>
                  <DialogDescription className="text-xs text-slate-500">
                    {canEditLockedFee
                      ? 'Add or update clinical procedures and modify the total treatment fee if required.'
                      : 'Add or update clinical procedures. Total treatment fee is locked and cannot be modified here.'}
                  </DialogDescription>
                </div>

                {editTreatmentPendingSummary.pendingBalance > 0 && (
                  <div
                    className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-50 border border-amber-300 text-amber-900 shadow-2xs"
                    title="Unpaid balance from previous visits (collected at Reception)"
                  >
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span className="text-xs font-bold">
                      Pending Balance: ₹{editTreatmentPendingSummary.pendingBalance.toLocaleString('en-IN')}
                    </span>
                    <span className="text-[11px] font-medium text-amber-700 hidden sm:inline">
                      (Paid ₹{editTreatmentPendingSummary.totalPaid.toLocaleString('en-IN')} of ₹{editTreatmentPendingSummary.totalBilled.toLocaleString('en-IN')})
                    </span>
                  </div>
                )}
              </div>
            </DialogHeader>
            <div className="p-2 sm:p-3 overflow-y-auto overflow-x-hidden flex-1 w-full min-w-0 [scrollbar-gutter:stable]">
              <TreatmentPlanUI
                key={`${editTreatmentRow.patientId}-${editTreatmentRow.visitId}`}
                patientId={editTreatmentRow.patientId}
                currentVisitId={editTreatmentRow.visitId}
                treatmentFee={editTreatmentRow.treatmentFee}
                previousPendingBalance={editTreatmentPendingSummary.pendingBalance}
                initialTreatmentZeroReason={editTreatmentVisitConsultation?.treatmentWaiverReason || undefined}
                isFeeLocked={!canEditLockedFee}
                isAdminFeeEditable={canEditLockedFee}
                initialEdit={true}
                onSaveTreatmentFee={canEditLockedFee ? async (newFee) => {
                  const res = await updateVisit(editTreatmentRow.visitId, { treatmentFee: newFee });
                  if (res && !res.success) {
                    toast.error(res.error || 'Failed to update treatment fee');
                    throw new Error(res.error || 'Failed to update treatment fee');
                  }
                } : undefined}
                onRegisterRollback={(fn) => { editTreatmentRollbackRef.current = fn; }}
                onDone={async () => {
                  setEditTreatmentRow(null);
                  await refreshClinicOperations();
                  toast.success('Treatment procedures updated');
                }}
                onCancel={async () => {
                  await editTreatmentRollbackRef.current();
                  setEditTreatmentRow(null);
                }}
              />
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
