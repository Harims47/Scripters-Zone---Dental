import { useState, useEffect, useCallback, useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Search, Calendar as CalendarIcon, Clock, XCircle, FileText, CheckCircle2, Eye, Stethoscope, Smile, Scissors, Crown } from 'lucide-react'
import { DataTable } from '../components/data-table/data-table'
import type { ColumnDef, PaginationState } from '@tanstack/react-table'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { DataTableToolbar } from '../components/data-table/data-table-toolbar'
import { DataTableEmpty } from '../components/data-table/data-table'
import { Badge } from '../components/ui/badge'

import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '../components/ui/dialog'
import { DrawerFooterActions } from '../components/ui/drawer-patterns'
import {
  getAppointmentStatusBadge,
  DoctorSelector,
  PatientSelector
} from '../components/appointments/appointment-components'
import { WhatsAppActionButton } from '../components/communication/WhatsAppActionButton'
import { type AppointmentStatus } from '../lib/mock-data'
import { useClinicContext } from '../context/ClinicContext'
import { useAuth } from '../context/AuthContext'
import { api } from '../lib/api'
import type { PaginationMeta, PaginatedResponse } from '../types/domain'
import { ReasonForVisitSelector } from '../components/common/ReasonForVisitSelector'
import { PatientCompleteHistory } from '../components/history/PatientCompleteHistory'
import { formatDateDMY } from '../lib/dateFormat'

interface AppointmentRow {
  id: string
  source: 'DIRECT_BOOKING' | 'CLINICAL_SITTING'
  sourceLabel: string
  patientId: string
  patientName: string
  patientPhone: string
  date: string
  time: string
  doctorId: string | null
  doctorName?: string
  type: string
  procedureName: string
  sittingInfo: string | null
  status: AppointmentStatus | string
  notes: string
  photoUrl?: string
  preferredCommunicationChannel?: 'AUTO' | 'WHATSAPP' | 'SMS' | 'EMAIL'
  whatsappAvailable?: boolean | null
}

interface AppointmentCategorySummary {
  category: 'Endodontics' | 'Orthodontics' | 'Surgery' | 'Prosthodontics'
  total: number
  procedures: { name: string; count: number }[]
}

const CATEGORY_CARD_STYLE: Record<
  AppointmentCategorySummary['category'],
  { icon: any; bgClass: string; colorClass: string; chipActive: string }
> = {
  Endodontics: {
    icon: Stethoscope,
    bgClass: 'bg-teal-100/80',
    colorClass: 'text-teal-700',
    chipActive: 'bg-teal-600 text-white border-teal-600'
  },
  Orthodontics: {
    icon: Smile,
    bgClass: 'bg-indigo-100/80',
    colorClass: 'text-indigo-700',
    chipActive: 'bg-indigo-600 text-white border-indigo-600'
  },
  Surgery: {
    icon: Scissors,
    bgClass: 'bg-amber-100/80',
    colorClass: 'text-amber-700',
    chipActive: 'bg-amber-600 text-white border-amber-600'
  },
  Prosthodontics: {
    icon: Crown,
    bgClass: 'bg-sky-100/80',
    colorClass: 'text-sky-700',
    chipActive: 'bg-sky-600 text-white border-sky-600'
  }
}

export function AppointmentsPage() {
  const { currentUser } = useAuth()
  const { patients, visits, staff, addAppointment, updateAppointment, confirmAppointmentArrival } = useClinicContext()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()

  const isDutyDoctor = currentUser?.role === 'Duty Doctor'

  // Resolve current doctor ID for the logged in user
  const myDoctorId = useMemo(() => {
    if (!currentUser) return ''
    if (currentUser.staffId) return currentUser.staffId
    if (currentUser.staff?.id) return currentUser.staff.id
    const match = (staff || []).find(
      (s: any) =>
        s.id === currentUser.staffId ||
        s.name?.toLowerCase() === currentUser.name?.toLowerCase() ||
        s.name?.toLowerCase() === currentUser.username?.toLowerCase()
    )
    return match?.id || currentUser.id || currentUser.name || currentUser.username || ''
  }, [currentUser, staff])

  const defaultDoctorFilter = useMemo(() => {
    if (isDutyDoctor) {
      return myDoctorId || currentUser?.staffId || currentUser?.staff?.id || currentUser?.name || currentUser?.username || 'all-doctors'
    }
    return 'all-doctors'
  }, [isDutyDoctor, myDoctorId, currentUser])

  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [filterSource, setFilterSource] = useState<'all' | 'direct' | 'sitting'>('all')
  const [filterCategory, setFilterCategory] = useState('all')
  const [filterProcedure, setFilterProcedure] = useState('all-procedures')
  const [filterDoctor, setFilterDoctor] = useState<string>(defaultDoctorFilter)
  const todayStr = new Date().toLocaleDateString('en-CA')
  const [filterDate, setFilterDate] = useState(() => {
    const urlDate = searchParams.get('date')
    return urlDate && ['today', 'tomorrow', 'next-7-days'].includes(urlDate) ? urlDate : 'all-dates'
  })
  const [customStartDate, setCustomStartDate] = useState(todayStr)
  const [customEndDate, setCustomEndDate] = useState(todayStr)
  const [catalogProcedures, setCatalogProcedures] = useState<string[]>([])

  // Auto-prefill doctor filter for Duty Doctor once resolved
  useEffect(() => {
    if (isDutyDoctor && defaultDoctorFilter !== 'all-doctors' && filterDoctor === 'all-doctors') {
      setFilterDoctor(defaultDoctorFilter)
    }
  }, [isDutyDoctor, defaultDoctorFilter, filterDoctor])

  const [data, setData] = useState<AppointmentRow[]>([])
  const [categorySummary, setCategorySummary] = useState<AppointmentCategorySummary[]>([])
  const [meta, setMeta] = useState<PaginationMeta>({ currentPage: 1, pageSize: 10, totalRecords: 0, totalPages: 0 })
  const [isLoading, setIsLoading] = useState(false)
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 })

  useEffect(() => {
    api.get<any[]>('/api/treatments/catalog').then(res => {
      if (Array.isArray(res)) {
        const names = Array.from(new Set(res.map((r: any) => r.name).filter(Boolean))).sort() as string[]
        setCatalogProcedures(names)
      }
    }).catch(console.error)
  }, [])

  const availableProcedures = useMemo(() => {
    const set = new Set(catalogProcedures)
    data.forEach(d => {
      if (d.procedureName) {
        const clean = d.procedureName.replace(/\s*\(#.*?\)\s*/, '').trim()
        if (clean) set.add(clean)
      }
      if (d.type) set.add(d.type)
    })
    return Array.from(set).sort()
  }, [catalogProcedures, data])

  const availableDoctors = useMemo(() => {
    const map = new Map<string, string>();
    (staff || []).filter((s: any) => ['Head Doctor', 'Duty Doctor'].includes(s.role)).forEach((s: any) => {
      map.set(s.id, s.name);
    });
    data.forEach((d) => {
      if (d.doctorId && d.doctorName && d.doctorName !== 'Unassigned Doctor') {
        map.set(d.doctorId, d.doctorName);
      }
    });
    // Ensure current doctor is included in availableDoctors list
    if (myDoctorId && (currentUser?.name || currentUser?.staff?.name)) {
      if (!map.has(myDoctorId)) {
        map.set(myDoctorId, currentUser.name || currentUser.staff?.name || 'My Profile');
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [staff, data, myDoctorId, currentUser])

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search), 300)
    return () => clearTimeout(timer)
  }, [search])

  useEffect(() => {
    setPagination(prev => ({ ...prev, pageIndex: 0 }))
  }, [debouncedSearch, filterSource, filterCategory, filterProcedure, filterDoctor, filterDate, customStartDate, customEndDate])

  const fetchAppointments = useCallback(async (page: number, limit: number, query: string, fSource: string, fCategory: string, fProcedure: string, fDate: string, fDoctor: string, fStart?: string, fEnd?: string) => {
    setIsLoading(true)
    try {
      const dateParams = fDate === 'custom'
        ? `&startDate=${encodeURIComponent(fStart || '')}&endDate=${encodeURIComponent(fEnd || '')}`
        : ''
      const catParam = fCategory && fCategory !== 'all' ? `&category=${encodeURIComponent(fCategory)}` : ''
      const res = await api.get<PaginatedResponse<any>>(`/api/appointments?page=${page}&limit=${limit}&search=${encodeURIComponent(query)}&source=${fSource}${catParam}&procedure=${encodeURIComponent(fProcedure)}&date=${fDate}&doctor=${encodeURIComponent(fDoctor)}${dateParams}`)
      const payload = res as any
      if (payload.data && payload.meta) {
        const mappedData: AppointmentRow[] = payload.data.map((a: any) => ({
          id: a.id,
          source: a.source || 'DIRECT_BOOKING',
          sourceLabel: a.sourceLabel || (a.source === 'CLINICAL_SITTING' ? 'Consultation Sitting' : 'Registration / Direct Booking'),
          patientId: a.patientId,
          patientName: a.patientName || a.patient?.name || 'Unknown',
          patientPhone: a.patientPhone || a.patient?.phone || '-',
          date: a.date,
          time: a.source === 'CLINICAL_SITTING' ? '' : (a.time || ''),
          doctorId: a.doctorId || a.providerId || null,
          doctorName: a.doctorName || '',
          type: a.type || 'Consultation',
          procedureName: a.procedureName || a.type || 'Consultation',
          sittingInfo: a.sittingInfo || null,
          status: a.status as AppointmentStatus,
          notes: a.notes || '',
          preferredCommunicationChannel: a.patient?.preferredCommunicationChannel,
          whatsappAvailable: a.patient?.whatsappAvailable
        }))
        setData(mappedData)
        setCategorySummary(payload.categorySummary || [])
        setMeta(payload.meta)
      }
    } catch (e) {
      console.error(e)
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    fetchAppointments(pagination.pageIndex + 1, pagination.pageSize, debouncedSearch, filterSource, filterCategory, filterProcedure, filterDate, filterDoctor, customStartDate, customEndDate)
  }, [pagination.pageIndex, pagination.pageSize, debouncedSearch, filterSource, filterCategory, filterProcedure, filterDate, filterDoctor, customStartDate, customEndDate, fetchAppointments])

  // Drawer state
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerMode, setDrawerMode] = useState<'create' | 'view' | 'edit'>('create')

  // Edit/Create form state
  const [activeItem, setActiveItem] = useState<Partial<AppointmentRow>>({})

  // Modal states
  const [checkInModalOpen, setCheckInModalOpen] = useState(false)
  const [checkInTarget, setCheckInTarget] = useState<AppointmentRow | null>(null)

  const [cancelModalOpen, setCancelModalOpen] = useState(false)
  const [cancelTarget, setCancelTarget] = useState<AppointmentRow | null>(null)
  const [historyPatientId, setHistoryPatientId] = useState<string | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [isCancelling, setIsCancelling] = useState(false)
  const [isCheckingIn, setIsCheckingIn] = useState(false)

  const handleSave = async () => {
    if (isSaving) return
    setIsSaving(true)
    try {
      if (drawerMode === 'create') {
        await addAppointment({
          patientId: activeItem.patientId || '',
          providerId: activeItem.doctorId || '',
          date: activeItem.date || '',
          time: activeItem.time || '',
          type: (activeItem.type as any) || 'Consultation',
          status: (activeItem.status as AppointmentStatus) || 'Scheduled',
          notes: activeItem.notes || ''
        })
      } else if (drawerMode === 'edit') {
        await updateAppointment({
          id: activeItem.id,
          patientId: activeItem.patientId,
          providerId: activeItem.doctorId || undefined,
          date: activeItem.date,
          time: activeItem.time,
          type: activeItem.type as any,
          status: activeItem.status as AppointmentStatus,
          notes: activeItem.notes
        })
      }
      setDrawerOpen(false)
    } catch (err: any) {
      console.error(err)
      alert(err.message || 'Failed to save appointment')
    } finally {
      setIsSaving(false)
    }
  }

  const initiateCancel = (row: Partial<AppointmentRow>) => {
    setCancelTarget(row as AppointmentRow)
    setCancelModalOpen(true)
  }

  const handleDelete = async () => {
    if (cancelTarget && !isCancelling) {
      setIsCancelling(true)
      try {
        await updateAppointment({ id: cancelTarget.id, status: 'Cancelled' })
        setCancelModalOpen(false)
        setCancelTarget(null)
        setDrawerOpen(false)
      } catch (err: any) {
        console.error(err)
        alert(err.message || 'Failed to cancel appointment')
      } finally {
        setIsCancelling(false)
      }
    }
  }

  const initiateCheckIn = (row: AppointmentRow) => {
    setCheckInTarget(row)
    setCheckInModalOpen(true)
  }

  const handleConfirmArrival = async () => {
    if (checkInTarget && !isCheckingIn) {
      setIsCheckingIn(true)
      try {
        await confirmAppointmentArrival(checkInTarget.id)
        setCheckInModalOpen(false)
        setCheckInTarget(null)
      } catch (err: any) {
        console.error(err)
        alert(err.message || 'Failed to check in appointment')
      } finally {
        setIsCheckingIn(false)
      }
    }
  }

  const columns: ColumnDef<AppointmentRow>[] = [
    {
      header: "Patient",
      accessorKey: "patientName",
      cell: ({ row }) => (
        <div>
          <span className="font-semibold text-slate-900 block">{row.original.patientName}</span>
          {row.original.patientPhone && row.original.patientPhone !== '-' && (
            <span className="text-xs text-slate-500 font-normal">{row.original.patientPhone}</span>
          )}
        </div>
      )
    },
    {
      header: "Date",
      accessorKey: "date",
      cell: ({ row }) => {
        const isSitting = row.original.source === 'CLINICAL_SITTING';
        const cleanDate = (row.original.date || '').split('T')[0].split(' ')[0];
        const displayTime = (!isSitting && row.original.time && row.original.time.trim() !== '' && row.original.time !== '-')
          ? row.original.time
          : null;
        if (!cleanDate) {
          return (
            <div>
              <div className="text-slate-400 font-medium">—</div>
              <div className="text-[11px] text-slate-400">Date not fixed</div>
            </div>
          );
        }
        return (
          <div>
            <div className="text-slate-900 font-medium">{formatDateDMY(cleanDate)}</div>
            {displayTime && (
              <div className="text-xs text-slate-500">{displayTime}</div>
            )}
          </div>
        );
      }
    },
    {
      header: "Doctor",
      accessorKey: "doctorId",
      cell: ({ row }) => {
        const doc = (staff || []).find((d: any) => d.id === row.original.doctorId);
        const name = (row.original.doctorName && !['Attending Doctor', 'Assigned Doctor'].includes(row.original.doctorName))
          ? row.original.doctorName
          : doc?.name || row.original.doctorName || 'Unassigned Doctor';
        return (
          <span className="text-sm font-medium text-slate-700">{name}</span>
        );
      }
    },
    {
      header: "Procedure",
      accessorKey: "procedureName",
      cell: ({ row }) => (
        <div>
          <span className="text-slate-800 font-medium block">{row.original.procedureName || row.original.type}</span>
          {row.original.sittingInfo && (
            <Badge variant="outline" className="mt-1 bg-amber-50 text-amber-700 border-amber-200 text-[11px] py-0 px-1.5 font-normal">
              {row.original.sittingInfo}
            </Badge>
          )}
        </div>
      )
    },
    {
      header: "Status",
      accessorKey: "status",
      cell: ({ row }) => {
        const hasActiveVisit = visits.some(v => v.patientId === row.original.patientId && ['IN_PROGRESS', 'WAITING', 'READY_FOR_PAYMENT'].includes(v.status));
        if (hasActiveVisit && ['Scheduled'].includes(row.original.status)) {
          return <Badge variant="statusActive">In Clinic</Badge>
        }
        return getAppointmentStatusBadge(row.original.status as AppointmentStatus)
      }
    },
    {
      id: "actions",
      header: () => <div className="text-right">Actions</div>,
      cell: ({ row }) => (
        <div className="flex items-center justify-end gap-1.5">
          {row.original.patientId ? (
            <Button
              size="icon"
              variant="ghost"
              className="h-8 w-8 rounded-lg text-blue-600 hover:text-blue-700 hover:bg-blue-50 transition-colors cursor-pointer"
              onClick={(e) => {
                e.stopPropagation();
                setHistoryPatientId(row.original.patientId);
              }}
              title="View Complete Patient History & Treatment Progress"
              aria-label="View patient history"
            >
              <Eye className="w-4 h-4" />
            </Button>
          ) : (
            <span className="text-slate-300 text-xs">—</span>
          )}
        </div>
      )
    }
  ]

  // Derived for drawer header
  const isEditing = drawerMode === 'edit'
  const isCreating = drawerMode === 'create'

  const drawerPatient = patients.find(p => p.id === activeItem.patientId) ||
    (isCreating ? undefined : { name: activeItem.patientName || '', id: activeItem.patientId || '', phone: activeItem.patientPhone || '' })

  const relatedVisit = activeItem.id ? visits.find(v => v.appointmentId === activeItem.id) : undefined

  return (
    <div className="h-full flex flex-col gap-6 max-w-[1400px] mx-auto pb-8 w-full min-w-0">

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">Appointments</h1>
          <p className="text-slate-500 mt-1">Manage scheduled patient appointments and doctors.</p>
        </div>
      </div>

      {/* Category & Procedure Breakdown Dashboard Cards (2 per row) */}
      {categorySummary.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {categorySummary.map((card) => {
            const theme = CATEGORY_CARD_STYLE[card.category]
            const CardIcon = theme.icon
            return (
              <div
                key={card.category}
                className="bg-slate-100/80 rounded-2xl border border-slate-200/80 p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.04)] flex flex-col relative group overflow-hidden transition-all duration-200"
              >
                <div className={`absolute top-0 right-0 w-24 h-24 rounded-bl-full -mr-4 -mt-4 opacity-40 group-hover:scale-110 transition-transform duration-500 ${theme.bgClass}`} />

                <div className="flex items-start justify-between gap-4 relative z-10 mb-3.5">
                  <div className="flex items-center gap-3">
                    <div className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 shadow-sm ${theme.bgClass} ${theme.colorClass}`}>
                      <CardIcon className="h-5 w-5" />
                    </div>
                    <div>
                      <h3 className="text-slate-600 text-xs font-semibold uppercase tracking-wider">
                        {card.category}
                      </h3>
                      <div className="text-3xl font-extrabold text-slate-900 tracking-tight leading-none mt-1">
                        {card.total}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Split-up counts per procedure */}
                <div className="flex flex-wrap gap-1.5 relative z-10 pt-3 border-t border-slate-200/70">
                  {card.procedures.map((proc) => {
                    const isSelected =
                      filterProcedure.toLowerCase() === proc.name.toLowerCase() &&
                      (filterCategory === 'all' || filterCategory.toLowerCase() === card.category.toLowerCase())
                    return (
                      <button
                        key={proc.name}
                        type="button"
                        onClick={() => {
                          if (isSelected) {
                            setFilterProcedure('all-procedures')
                            setFilterCategory('all')
                          } else {
                            setFilterProcedure(proc.name)
                            setFilterCategory(card.category)
                          }
                        }}
                        title={isSelected ? `Clear ${proc.name} filter` : `Filter appointments by ${proc.name}`}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                          isSelected
                            ? theme.chipActive
                            : proc.count > 0
                            ? 'bg-white hover:bg-slate-50 text-slate-800 border-slate-200 shadow-2xs'
                            : 'bg-white/70 hover:bg-white text-slate-400 border-slate-200/70'
                        }`}
                      >
                        <span>{proc.name}</span>
                        <span
                          className={`px-1.5 py-0.2 rounded-md text-[11px] font-bold ${
                            isSelected
                              ? 'bg-white/20 text-white'
                              : proc.count > 0
                              ? `${theme.bgClass} ${theme.colorClass}`
                              : 'bg-slate-100 text-slate-400'
                          }`}
                        >
                          {proc.count}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}

      <DataTableToolbar
        searchQuery={search}
        onSearchChange={setSearch}
        searchPlaceholder="Search patient or phone..."
        exportOptions={{
          pdf: true,
          excel: true,
          csv: true,
          onExport: (format) => {
            const query = new URLSearchParams({
              format,
              ...(search ? { search } : {}),
              source: filterSource,
              ...(filterCategory !== 'all' ? { category: filterCategory } : {}),
              procedure: filterProcedure,
              doctor: filterDoctor,
              date: filterDate,
              ...(filterDate === 'custom' ? { startDate: customStartDate, endDate: customEndDate } : {})
            }).toString();
            api.download(`/api/appointments/export?${query}`, `appointments_export.${format}`);
          }
        }}
        filterSlot={
          <>
            <select
              value={filterSource}
              onChange={e => setFilterSource(e.target.value as any)}
              className="flex h-9 w-[160px] items-center justify-between rounded-md border border-input bg-slate-50/50 hover:bg-slate-50 px-3 py-2 text-sm shadow-sm ring-offset-background placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50 font-medium text-slate-700"
            >
              <option value="all">All Sources</option>
              <option value="direct">Direct Bookings</option>
              <option value="sitting">Consulting Sittings</option>
            </select>
            <select
              value={filterDoctor}
              onChange={e => setFilterDoctor(e.target.value)}
              className="flex h-9 w-[190px] items-center justify-between rounded-md border border-input bg-slate-50/50 hover:bg-slate-50 px-3 py-2 text-sm shadow-sm ring-offset-background placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50 font-medium text-slate-700"
            >
              <option value="all-doctors">All Doctors</option>
              {availableDoctors.map((doc) => (
                <option key={doc.id} value={doc.id}>
                  {doc.name}{doc.id === myDoctorId ? ' (Me)' : ''}
                </option>
              ))}
            </select>
            <select
              value={filterProcedure}
              onChange={e => {
                setFilterProcedure(e.target.value)
                setFilterCategory('all')
              }}
              className="flex h-9 w-[190px] items-center justify-between rounded-md border border-input bg-slate-50/50 hover:bg-slate-50 px-3 py-2 text-sm shadow-sm ring-offset-background placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50 font-medium text-slate-700"
            >
              <option value="all-procedures">All Procedures</option>
              {availableProcedures.map((proc) => (
                <option key={proc} value={proc}>{proc}</option>
              ))}
            </select>
            <select
              value={filterDate}
              onChange={e => setFilterDate(e.target.value)}
              className="flex h-9 w-[140px] items-center justify-between rounded-md border border-input bg-slate-50/50 hover:bg-slate-50 px-3 py-2 text-sm shadow-sm ring-offset-background placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50 font-medium text-slate-700"
            >
              <option value="all-dates">All Dates</option>
              <option value="today">Today</option>
              <option value="tomorrow">Tomorrow</option>
              <option value="next-7-days">Next 7 Days</option>
              <option value="custom">Custom Date</option>
            </select>
            {filterDate === 'custom' && (
              <div className="flex items-center gap-1.5 flex-wrap">
                <input
                  type="date"
                  value={customStartDate}
                  onChange={e => {
                    const nextStart = e.target.value
                    setCustomStartDate(nextStart)
                    if (!customEndDate || customEndDate === customStartDate || customEndDate < nextStart) {
                      setCustomEndDate(nextStart)
                    }
                  }}
                  aria-label="Custom start date"
                  className="h-9 rounded-md border border-input bg-slate-50/50 hover:bg-slate-50 px-2.5 text-sm shadow-sm font-medium text-slate-700 focus:outline-none focus:ring-1 focus:ring-ring"
                />
                <span className="text-xs text-slate-400 font-medium">to</span>
                <input
                  type="date"
                  value={customEndDate}
                  min={customStartDate}
                  onChange={e => setCustomEndDate(e.target.value)}
                  aria-label="Custom end date"
                  className="h-9 rounded-md border border-input bg-slate-50/50 hover:bg-slate-50 px-2.5 text-sm shadow-sm font-medium text-slate-700 focus:outline-none focus:ring-1 focus:ring-ring"
                />
              </div>
            )}
          </>
        }
      />

      {/* Data Table */}
      <div className="bg-white rounded-2xl border border-slate-100/60 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.04)] overflow-hidden flex-1 w-full min-w-0">
        <DataTable
          columns={columns}
          data={data}
          loading={isLoading}
          manualPagination={true}
          pageCount={meta.totalPages}
          totalRecords={meta.totalRecords}
          state={{ pagination }}
          onStateChange={(updater: any) => {
            if (typeof updater === 'function') {
              setPagination(updater(pagination));
            } else if (updater.pagination) {
              setPagination(updater.pagination);
            }
          }}
          emptyState={
            search !== '' ? (
              <DataTableEmpty
                icon={Search}
                title="No appointments found"
                description={`There are no appointments matching "${search}".`}
              />
            ) : (
              <DataTableEmpty
                icon={CalendarIcon}
                title="No appointments yet"
                description="No appointments scheduled for this period."
              />
            )
          }
        />
      </div>

      {/* Appointment Modal */}
      <Dialog open={drawerOpen} onOpenChange={setDrawerOpen}>
        <DialogContent className="sm:max-w-2xl bg-white p-0 gap-0 overflow-hidden">

          {/* Modal Header */}
          {isCreating ? (
            <div className="px-6 py-5 bg-white border-b border-slate-100/60 relative z-10 flex-shrink-0">
              <h2 className="text-[13px] font-bold text-slate-400 uppercase tracking-widest mt-1">New Appointment</h2>
            </div>
          ) : (
            <div className="px-6 pr-12 py-5 bg-white border-b border-slate-100/60 relative z-10 flex flex-col gap-2 flex-shrink-0">
              <div className="flex justify-between items-start">
                <h2 className="text-[11px] font-bold text-slate-400 uppercase tracking-widest">{isEditing ? 'Reschedule / Edit' : 'Appointment Details'}</h2>
                {getAppointmentStatusBadge(activeItem.status as AppointmentStatus)}
              </div>
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-full bg-slate-100 flex items-center justify-center font-semibold text-slate-600 border border-slate-200">
                  {drawerPatient?.name?.charAt(0) || '?'}
                </div>
                <div>
                  <div className="font-semibold text-slate-900">{drawerPatient?.name}</div>
                  <div className="text-sm text-slate-500">{drawerPatient?.phone}</div>
                </div>
              </div>
            </div>
          )}

          {/* Checked In Success State */}
          {drawerMode === 'view' && activeItem.status === 'Checked In' && (
            <div className="px-6 py-4 bg-teal-50 border-b border-teal-100 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-teal-600 mt-0.5" />
              <div>
                <h4 className="text-sm font-semibold text-teal-900">Patient checked in successfully</h4>
                <p className="text-sm text-teal-700 mt-1">Patient is waiting in the queue.</p>
              </div>
            </div>
          )}

          {/* Modal Body */}
          <div className="p-0 bg-slate-50 flex-1 overflow-y-auto max-h-[60vh]">
            <div className="px-6 sm:px-8 py-6 space-y-8">

              {/* Form Fields */}
              <div className="space-y-6">

                {/* Camera Capture Section for Appointments (Moved to top) */}
                {(isCreating || isEditing) && (
                  <div className="space-y-2">
                    <label className="text-sm font-semibold text-slate-700">Attachment / Photo (Optional)</label>
                    <div className="flex flex-col items-center justify-center space-y-3 p-6 bg-slate-50 border border-slate-200 border-dashed rounded-xl">
                      {activeItem.photoUrl ? (
                        <div className="relative">
                          <img src={activeItem.photoUrl} alt="Attachment" className="w-full max-w-[200px] rounded-lg object-cover border-4 border-white shadow-sm" />
                          <button
                            onClick={() => setActiveItem(prev => ({ ...prev, photoUrl: '' }))}
                            className="absolute -top-2 -right-2 bg-rose-500 text-white rounded-full p-1 shadow-sm hover:bg-rose-600"
                          >
                            <XCircle className="w-4 h-4" />
                          </button>
                          <Button variant="outline" size="sm" className="mt-4 shadow-sm w-full rounded-xl" onClick={() => setActiveItem(prev => ({ ...prev, photoUrl: '' }))}>
                            Retake Photo
                          </Button>
                        </div>
                      ) : (
                        <div className="w-full max-w-[200px] flex flex-col items-center gap-3">
                          <div className="w-32 aspect-video bg-slate-200 rounded-lg flex items-center justify-center text-slate-400 overflow-hidden relative shadow-inner">
                            <span className="text-xs font-semibold">Camera Area</span>
                          </div>
                          <Button
                            variant="secondary"
                            size="sm"
                            className="w-full bg-slate-200 hover:bg-slate-300 text-slate-700 shadow-sm rounded-xl"
                            onClick={() => setActiveItem(prev => ({ ...prev, photoUrl: 'https://images.unsplash.com/photo-1576091160399-112ba8d25d1d?w=800&auto=format&fit=crop' }))}
                          >
                            Take Photo
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Patient Selection (Only in Create Mode) */}
                {isCreating && (
                  <div className="space-y-2">
                    <label className="text-sm font-semibold text-slate-700">Patient<span className="text-rose-500 ml-1">*</span></label>
                    <PatientSelector
                      value={activeItem.patientId || ''}
                      onChange={(val) => setActiveItem(prev => ({ ...prev, patientId: val }))}
                    />
                  </div>
                )}

                <div className="space-y-2">
                  <label className="text-sm font-semibold text-slate-700">Doctor<span className="text-rose-500 ml-1">*</span></label>
                  <DoctorSelector
                    value={activeItem.doctorId || ''}
                    onChange={(val) => setActiveItem(prev => ({ ...prev, doctorId: val }))}
                    disabled={drawerMode === 'view'}
                  />
                </div>

                {activeItem.source === 'CLINICAL_SITTING' ? (
                  <div className="space-y-2">
                    <label className="text-sm font-semibold text-slate-700">Planned Date<span className="text-rose-500 ml-1">*</span></label>
                    <div className="relative">
                      <CalendarIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                      <Input
                        type="date"
                        className="pl-9 bg-white rounded-xl focus-visible:ring-teal-500"
                        value={activeItem.date || ''}
                        onChange={e => setActiveItem(prev => ({ ...prev, date: e.target.value }))}
                        readOnly={drawerMode === 'view'}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <label className="text-sm font-semibold text-slate-700">Date<span className="text-rose-500 ml-1">*</span></label>
                      <div className="relative">
                        <CalendarIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                        <Input
                          type="date"
                          className="pl-9 bg-white rounded-xl focus-visible:ring-teal-500"
                          value={activeItem.date || ''}
                          onChange={e => setActiveItem(prev => ({ ...prev, date: e.target.value }))}
                          readOnly={drawerMode === 'view'}
                          min={new Date().toISOString().split('T')[0]}
                        />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <label className="text-sm font-semibold text-slate-700">Time<span className="text-rose-500 ml-1">*</span></label>
                      <div className="relative">
                        <Clock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                        <Input
                          type="time"
                          className="pl-9 bg-white rounded-xl focus-visible:ring-teal-500"
                          value={activeItem.time ? activeItem.time.replace(/ (AM|PM)/, '') : ''} // basic mock time handling
                          onChange={e => setActiveItem(prev => ({ ...prev, time: e.target.value }))}
                          readOnly={drawerMode === 'view'}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {activeItem.source === 'CLINICAL_SITTING' ? (
                  <div className="space-y-2">
                    <label className="text-sm font-semibold text-slate-700">Clinical Sitting & Procedure</label>
                    <div className="p-3.5 bg-teal-50/60 rounded-xl border border-teal-200/70 flex flex-col gap-1">
                      <span className="font-semibold text-teal-900 text-sm">{activeItem.procedureName || activeItem.type}</span>
                      {activeItem.sittingInfo && (
                        <span className="text-xs text-teal-700 font-medium">{activeItem.sittingInfo}</span>
                      )}
                    </div>
                  </div>
                ) : (
                  <div>
                    <ReasonForVisitSelector
                      label="Appointment Type / Reason"
                      disabled={drawerMode === 'view'}
                      value={activeItem.type || ''}
                      onChange={val => setActiveItem(prev => ({ ...prev, type: val }))}
                    />
                  </div>
                )}

                <div className="space-y-2">
                  <label className="text-sm font-semibold text-slate-700">Notes / Reason</label>
                  <div className="relative">
                    <FileText className="absolute left-3 top-3 h-4 w-4 text-slate-400" />
                    <textarea
                      className="flex min-h-[100px] w-full rounded-xl border border-input bg-white px-3 py-2 pl-9 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 disabled:cursor-not-allowed disabled:opacity-50"
                      value={activeItem.notes || ''}
                      placeholder="Enter appointment notes..."
                      onChange={e => setActiveItem(prev => ({ ...prev, notes: e.target.value }))}
                      readOnly={drawerMode === 'view'}
                    />
                  </div>
                </div>

                {isEditing && (
                  <div className="space-y-2">
                    <label className="text-sm font-semibold text-slate-700">Status<span className="text-rose-500 ml-1">*</span></label>
                    <select
                      className="flex h-10 w-full rounded-xl border border-input bg-white px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
                      value={activeItem.status || 'Scheduled'}
                      onChange={e => setActiveItem(prev => ({ ...prev, status: e.target.value as AppointmentStatus }))}
                    >
                      <option value="Scheduled">Scheduled</option>

                      <option value="Checked In">Checked In</option>
                      <option value="Completed">Completed</option>
                      <option value="Cancelled">Cancelled</option>
                      <option value="No Show">No Show</option>
                    </select>
                  </div>
                )}

              </div>

            </div>
          </div>

          {/* Modal Footer */}
          <div className="bg-white border-t px-6 py-4">
            {drawerMode === 'view' ? (
              <DrawerFooterActions>
                <Button onClick={() => setDrawerOpen(false)} className="w-full sm:w-auto bg-rose-500 hover:bg-rose-600 text-white border-0">Close</Button>
                {activeItem.status === 'Checked In' && relatedVisit && (
                  <Button variant="outline" className="w-full sm:w-auto border-teal-200 text-teal-700 bg-teal-50" onClick={() => navigate('/queue')}>
                    View in Queue
                  </Button>
                )}
                {['Scheduled', 'Checked In'].includes(activeItem.status || '') && (
                  <WhatsAppActionButton
                    type={activeItem.date && activeItem.date > new Date().toISOString().split('T')[0] ? 'APPOINTMENT_REMINDER' : 'APPOINTMENT_CONFIRMATION'}
                    entityType="APPOINTMENT"
                    entityId={activeItem.id}
                    patientId={activeItem.patientId}
                    recipientName={activeItem.patientName || 'Patient'}
                    recipientPhone={activeItem.patientPhone || ''}
                    preferredCommunicationChannel={activeItem.preferredCommunicationChannel}
                    whatsappAvailable={activeItem.whatsappAvailable}
                    variant="outline"
                    className="w-full sm:w-auto"
                  />
                )}
                {activeItem.source !== 'CLINICAL_SITTING' && ['Scheduled'].includes(activeItem.status || '') && (
                  <>
                    <Button className="w-full sm:w-auto border-teal-600 bg-teal-600 hover:bg-teal-700 text-white" onClick={() => { initiateCheckIn(activeItem as AppointmentRow); }}>
                      Check In
                    </Button>
                    <Button variant="outline" className="w-full sm:w-auto text-rose-600 hover:bg-rose-50 hover:text-rose-700" onClick={() => initiateCancel(activeItem)}>
                      Cancel
                    </Button>
                    <Button className="w-full sm:w-auto bg-indigo-600 hover:bg-indigo-700 text-white border-0" onClick={() => setDrawerMode('edit')}>
                      Edit
                    </Button>
                  </>
                )}
                {activeItem.source === 'CLINICAL_SITTING' && activeItem.patientId && (
                  <Button className="w-full sm:w-auto bg-teal-600 hover:bg-teal-700 text-white" onClick={() => { setDrawerOpen(false); navigate(`/doctor/patient/${activeItem.patientId}`); }}>
                    Open Patient Chart
                  </Button>
                )}
              </DrawerFooterActions>
            ) : (
              <DrawerFooterActions>
                <Button variant="outline" onClick={() => setDrawerOpen(false)} disabled={isSaving} className="w-full sm:w-auto">Cancel</Button>
                <Button
                  className="w-full sm:w-auto"
                  onClick={handleSave}
                  disabled={isCreating && !activeItem.patientId}
                  loading={isSaving}
                  loadingText={isCreating ? 'Scheduling...' : 'Saving...'}
                >
                  {isCreating ? 'Schedule Appointment' : 'Save Changes'}
                </Button>
              </DrawerFooterActions>
            )}
          </div>

        </DialogContent>
      </Dialog>

      {/* Check In Modal */}
      <Dialog open={checkInModalOpen} onOpenChange={setCheckInModalOpen}>
        <DialogContent className="sm:max-w-md bg-white">
          <DialogHeader>
            <DialogTitle>Confirm Check In</DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <p className="text-sm text-slate-600">
              Are you sure you want to check in <span className="font-semibold text-slate-900">{checkInTarget?.patientName}</span>?
            </p>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setCheckInModalOpen(false)} disabled={isCheckingIn}>Cancel</Button>
            <Button onClick={handleConfirmArrival} loading={isCheckingIn} loadingText="Checking In..." className="bg-teal-600 hover:bg-teal-700 text-white">Confirm Check In</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Cancel Appointment Modal */}
      <Dialog open={cancelModalOpen} onOpenChange={setCancelModalOpen}>
        <DialogContent className="sm:max-w-md bg-white">
          <DialogHeader>
            <DialogTitle>Cancel Appointment</DialogTitle>
          </DialogHeader>
          <div className="py-4">
            <p className="text-sm text-slate-600">
              Are you sure you want to cancel the appointment for <span className="font-semibold text-slate-900">{cancelTarget?.patientName}</span>? This action cannot be undone.
            </p>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setCancelModalOpen(false)} disabled={isCancelling}>Back</Button>
            <Button variant="destructive" onClick={handleDelete} loading={isCancelling} loadingText="Cancelling...">Cancel Appointment</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Complete Patient History Preview Dialog */}
      <Dialog open={!!historyPatientId} onOpenChange={(open) => !open && setHistoryPatientId(null)}>
        <DialogContent className="sm:max-w-5xl w-[95vw] h-[90vh] max-h-[90vh] p-0 flex flex-col overflow-hidden bg-slate-50 border-slate-200">
          {historyPatientId && (
            <PatientCompleteHistory
              patientId={historyPatientId}
              onClose={() => setHistoryPatientId(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
