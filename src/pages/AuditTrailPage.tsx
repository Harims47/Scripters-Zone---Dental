import { useState, useEffect, useCallback } from 'react'
import {
  ShieldCheck,
  Search,
  Users,
  IndianRupee,
  FileText,
  Receipt,
  ArrowLeft,
  Save,
  RotateCcw,
  Calendar,
  User,
  CheckCircle2,
  Download,
  RefreshCw,
  Stethoscope,
  Pill
} from 'lucide-react'
import toast from 'react-hot-toast'
import { api, API_BASE_URL } from '../lib/api'
import { formatDateDMY } from '../lib/dateFormat'
import { KpiCard } from '../components/dashboard/dashboard-components'
import { DataTable, DataTableEmpty } from '../components/data-table/data-table'
import { Badge } from '../components/ui/badge'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { ReportDateRange, type DateRangeState, computeDatesForPreset } from '../components/reports/ReportDateRange'
import type { ColumnDef, PaginationState } from '@tanstack/react-table'

interface AuditTrailPatientSummaryRow {
  patientId: string
  name: string
  phone: string
  age: number | null
  gender: string
  registeredDate: string
  lastVisitDate: string
  totalVisits: number
  actualBilled: number
  actualPaid: number
  auditConfiguredCount: number
  auditTotal: number
}

interface AuditTrailPatientsResponse {
  summary: {
    totalPatients: number
    totalVisits: number
    actualBilledTotal: number
    actualPaidTotal: number
    auditConfiguredVisits: number
    auditTotalAmount: number
  }
  data: AuditTrailPatientSummaryRow[]
  pagination: {
    currentPage: number
    pageSize: number
    totalRecords: number
    totalPages: number
  }
}

interface AuditVisitItem {
  id: string
  visitNumber: number
  visitDate: string
  status: string
  visitType: string
  doctorName: string
  reasonForVisit: string
  clinicalNotes: string
  consultationFee: number
  treatmentFee: number
  medicineCost: number
  discount: number
  discountReason: string | null
  amountDue: number
  totalPaid: number
  balance: number
  auditAmount: number | null
  effectiveAuditAmount: number
  treatments: Array<{ name: string; category: string; teeth?: string | null }>
  medicines: Array<{ name: string; quantity: number; unitPrice: number; total: number }>
  payments: Array<{
    id: string
    receiptNo: string
    amount: number
    method: string
    date: string
    notes: string | null
    isCrossVisitCollection: boolean
  }>
  canDownloadReceipt: boolean
}

interface AuditTrailPatientDetailResponse {
  patient: {
    id: string
    name: string
    phone: string
    age: number | null
    gender: string
    address: string
    registeredDate: string
    totalVisits: number
    actualBilledTotal: number
    actualPaidTotal: number
    auditTotal: number
    hasCustomAudit?: boolean
  }
  visits: AuditVisitItem[]
}

export function AuditTrailPage() {
  const [dateRange, setDateRange] = useState<DateRangeState>(() => {
    const dates = computeDatesForPreset('all_time', '', '')
    return {
      preset: 'all_time',
      ...dates,
      customStart: '',
      customEnd: ''
    }
  })

  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 15 })
  const [loadingList, setLoadingList] = useState(true)
  const [patientsResp, setPatientsResp] = useState<AuditTrailPatientsResponse | null>(null)

  const [selectedPatientId, setSelectedPatientId] = useState<string | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [patientDetail, setPatientDetail] = useState<AuditTrailPatientDetailResponse | null>(null)

  // Single overall Audit Total draft for the selected patient
  const [overallAuditDraft, setOverallAuditDraft] = useState<string>('')
  const [savingPatientAudit, setSavingPatientAudit] = useState<boolean>(false)
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null)

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search)
      setPagination(prev => ({ ...prev, pageIndex: 0 }))
    }, 300)
    return () => clearTimeout(timer)
  }, [search])

  const fetchPatientsList = useCallback(async () => {
    setLoadingList(true)
    try {
      const params = new URLSearchParams()
      params.set('page', String(pagination.pageIndex + 1))
      params.set('limit', String(pagination.pageSize))
      if (debouncedSearch.trim()) params.set('search', debouncedSearch.trim())
      if (dateRange.startDate) params.set('startDate', dateRange.startDate)
      if (dateRange.endDate) params.set('endDate', dateRange.endDate)

      const res = await api.get<AuditTrailPatientsResponse>(`/api/audit-trail/patients?${params.toString()}`)
      setPatientsResp(res)
    } catch (err: any) {
      toast.error(err.message || 'Failed to load Audit Trail patients')
    } finally {
      setLoadingList(false)
    }
  }, [pagination.pageIndex, pagination.pageSize, debouncedSearch, dateRange.startDate, dateRange.endDate])

  useEffect(() => {
    fetchPatientsList()
  }, [fetchPatientsList])

  const fetchPatientDetail = useCallback(async (patientId: string) => {
    setDetailLoading(true)
    try {
      const res = await api.get<AuditTrailPatientDetailResponse>(`/api/audit-trail/patients/${patientId}`)
      setPatientDetail(res)
      const hasCustom = res.patient.hasCustomAudit ?? res.visits.some(v => v.auditAmount !== null && v.auditAmount > 0)
      setOverallAuditDraft(hasCustom ? String(res.patient.auditTotal) : '')
    } catch (err: any) {
      toast.error(err.message || 'Failed to load patient audit history')
    } finally {
      setDetailLoading(false)
    }
  }, [])

  const openPatientDetail = (patientId: string) => {
    setSelectedPatientId(patientId)
    fetchPatientDetail(patientId)
  }

  const handleSavePatientAuditTotal = async (overrideValue?: string | null) => {
    if (!selectedPatientId || !patientDetail) return false
    const rawStr = overrideValue !== undefined ? overrideValue : overallAuditDraft
    let payloadAmt: number | null = null

    if (rawStr !== null && rawStr.trim() !== '') {
      const parsed = Number(rawStr)
      if (isNaN(parsed) || parsed < 0) {
        toast.error('Please enter a valid non-negative Overall Audit Total')
        return false
      }
      payloadAmt = parsed > 0 ? Math.round(parsed * 100) / 100 : null
    }

    setSavingPatientAudit(true)
    try {
      await api.patch(`/api/audit-trail/patients/${selectedPatientId}/audit-total`, { auditTotal: payloadAmt })
      toast.success(
        payloadAmt !== null
          ? `Overall Audit Total ₹${payloadAmt.toLocaleString()} saved across all visits`
          : 'Overall Audit Total reset to actual billing'
      )
      await Promise.all([fetchPatientDetail(selectedPatientId), fetchPatientsList()])
      return true
    } catch (err: any) {
      toast.error(err.message || 'Failed to update overall audit total')
      return false
    } finally {
      setSavingPatientAudit(false)
    }
  }

  const handleDownloadVisitPDF = async (visit: AuditVisitItem, docType: 'receipt' | 'invoice') => {
    const key = `${docType}-${visit.id}`
    if (patientDetail) {
      const hasCustom = Boolean(
        patientDetail.patient.hasCustomAudit ??
        patientDetail.visits.some(v => v.auditAmount !== null && v.auditAmount > 0)
      )
      const savedOverallStr = hasCustom ? String(patientDetail.patient.auditTotal) : ''
      if (overallAuditDraft.trim() !== savedOverallStr) {
        const ok = await handleSavePatientAuditTotal(overallAuditDraft)
        if (!ok) return
      }
    }

    setDownloadingKey(key)
    try {
      const url = `${API_BASE_URL}/api/documents/${docType}/${visit.id}?audit=1`
      const res = await fetch(url, { method: 'GET', credentials: 'include' })
      if (!res.ok) {
        let msg = `Failed to download ${docType} PDF`
        try {
          const j = await res.json()
          if (j.error) msg = j.error
        } catch {
          // ignore non-JSON
        }
        throw new Error(msg)
      }
      const blob = await res.blob()
      const blobUrl = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = blobUrl
      const safeName = (patientDetail?.patient.name || 'patient').replace(/\s+/g, '_')
      a.download = `${safeName}_visit${visit.visitNumber}_${docType}.pdf`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => window.URL.revokeObjectURL(blobUrl), 2000)
      toast.success(`Downloaded ${docType === 'receipt' ? 'Receipt' : 'Invoice'} PDF`)
    } catch (err: any) {
      toast.error(err.message || `Failed to download ${docType} PDF`)
    } finally {
      setDownloadingKey(null)
    }
  }

  const handleDownloadOverallAuditPDF = async () => {
    if (!selectedPatientId || !patientDetail) return
    const hasCustom = Boolean(
      patientDetail.patient.hasCustomAudit ??
      patientDetail.visits.some(v => v.auditAmount !== null && v.auditAmount > 0)
    )
    const savedOverallStr = hasCustom ? String(patientDetail.patient.auditTotal) : ''
    if (overallAuditDraft.trim() !== savedOverallStr) {
      const ok = await handleSavePatientAuditTotal(overallAuditDraft)
      if (!ok) return
    }

    setDownloadingKey('overall-patient-pdf')
    try {
      const url = `${API_BASE_URL}/api/audit-trail/patients/${selectedPatientId}/pdf`
      const res = await fetch(url, { method: 'GET', credentials: 'include' })
      if (!res.ok) {
        let msg = 'Failed to download Overall Audit PDF'
        try {
          const j = await res.json()
          if (j.error) msg = j.error
        } catch {
          // ignore non-JSON
        }
        throw new Error(msg)
      }
      const blob = await res.blob()
      const blobUrl = window.URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = blobUrl
      const safeName = patientDetail.patient.name.replace(/\s+/g, '_')
      a.download = `${safeName}_overall_audit_statement.pdf`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => window.URL.revokeObjectURL(blobUrl), 2000)
      toast.success('Downloaded Overall Audit PDF')
    } catch (err: any) {
      toast.error(err.message || 'Failed to download Overall Audit PDF')
    } finally {
      setDownloadingKey(null)
    }
  }

  const columns: ColumnDef<AuditTrailPatientSummaryRow>[] = [
    {
      header: () => <div className="text-left font-semibold text-slate-600">Patient</div>,
      accessorKey: 'name',
      cell: ({ row }) => (
        <div>
          <div className="font-bold text-slate-900 text-xs">{row.original.name}</div>
          <div className="text-[11px] font-mono text-slate-400">
            {row.original.phone}
            {row.original.age ? ` • ${row.original.age} yrs` : ''}
            {row.original.gender && row.original.gender !== '—' ? ` • ${row.original.gender}` : ''}
          </div>
        </div>
      )
    },
    {
      header: () => <div className="text-center font-semibold text-slate-600">Total Visits</div>,
      accessorKey: 'totalVisits',
      cell: ({ row }) => (
        <div className="text-center">
          <Badge className="bg-slate-100 text-slate-800 border-slate-200 font-mono text-xs">
            {row.original.totalVisits} {row.original.totalVisits === 1 ? 'visit' : 'visits'}
          </Badge>
        </div>
      )
    },
    {
      header: () => <div className="text-center font-semibold text-slate-600">Last Visit</div>,
      accessorKey: 'lastVisitDate',
      cell: ({ row }) => (
        <div className="text-center font-mono text-xs text-slate-600 whitespace-nowrap">
          {formatDateDMY(row.original.lastVisitDate)}
        </div>
      )
    },
    {
      header: () => <div className="text-right font-semibold text-slate-600">Actual Billed</div>,
      accessorKey: 'actualBilled',
      cell: ({ row }) => (
        <div className="text-right font-mono font-semibold text-slate-800 text-xs whitespace-nowrap">
          ₹{row.original.actualBilled.toLocaleString()}
        </div>
      )
    },
    {
      header: () => <div className="text-right font-semibold text-slate-600">Actual Paid</div>,
      accessorKey: 'actualPaid',
      cell: ({ row }) => (
        <div className="text-right font-mono font-semibold text-emerald-600 text-xs whitespace-nowrap">
          ₹{row.original.actualPaid.toLocaleString()}
        </div>
      )
    },
    {
      header: () => <div className="text-right font-semibold text-slate-600">Audit Total</div>,
      accessorKey: 'auditTotal',
      cell: ({ row }) => (
        <div className="text-right whitespace-nowrap">
          <span className="font-mono font-bold text-indigo-700 text-xs">
            ₹{row.original.auditTotal.toLocaleString()}
          </span>
          {row.original.auditConfiguredCount > 0 && (
            <span className="block text-[10px] font-semibold text-indigo-600">
              {row.original.auditConfiguredCount} visit{row.original.auditConfiguredCount > 1 ? 's' : ''} edited
            </span>
          )}
        </div>
      )
    },
    {
      id: 'actions',
      header: () => <div className="text-right font-semibold text-slate-600">Action</div>,
      cell: ({ row }) => (
        <div className="text-right">
          <Button
            size="sm"
            variant="outline"
            onClick={() => openPatientDetail(row.original.patientId)}
            className="h-8 px-3 text-xs font-semibold border-indigo-200 text-indigo-700 hover:bg-indigo-50"
          >
            <FileText className="w-3.5 h-3.5 mr-1.5" /> Manage Audit
          </Button>
        </div>
      )
    }
  ]

  const s = patientsResp?.summary

  return (
    <div className="p-4 sm:p-6 max-w-[1440px] mx-auto space-y-6">
      {/* Header Banner */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.04)] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-2xl font-extrabold text-slate-900 tracking-tight flex items-center gap-2">
              <ShieldCheck className="w-6 h-6 text-indigo-600 shrink-0" />
              Audit Trail
            </h1>
            <Badge className="bg-indigo-50 text-indigo-700 border-indigo-200 text-[11px] font-bold">
              Head Doctor Only
            </Badge>
          </div>
          <p className="text-xs text-slate-500">
            Review patient visit history & receipts, set an Overall Audit Total per patient without altering Reception balances, and download overall or per-visit PDFs.
          </p>
        </div>

        {!selectedPatientId ? (
          <div className="shrink-0">
            <ReportDateRange value={dateRange} onChange={setDateRange} />
          </div>
        ) : (
          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant="outline"
              size="sm"
              onClick={() => selectedPatientId && fetchPatientDetail(selectedPatientId)}
              disabled={detailLoading}
              className="h-9 text-xs font-semibold whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 mr-1.5 ${detailLoading ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setSelectedPatientId(null)
                setPatientDetail(null)
              }}
              className="h-9 text-xs font-semibold border-slate-200 whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5 mr-1.5" />
              All Patients
            </Button>
          </div>
        )}
      </div>

      {/* Master View: Patients Directory */}
      {!selectedPatientId && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <KpiCard
              title="Patients with Visits"
              value={loadingList ? '...' : (s?.totalPatients ?? 0)}
              icon={Users}
              colorClass="text-slate-700"
              bgClass="bg-slate-100"
              trendLabel={`${s?.totalVisits ?? 0} total visits`}
            />
            <KpiCard
              title="Actual Billed"
              value={loadingList ? '...' : `₹${(s?.actualBilledTotal ?? 0).toLocaleString()}`}
              icon={IndianRupee}
              colorClass="text-teal-600"
              bgClass="bg-teal-100"
              trendLabel="Reception ledger total"
            />
            <KpiCard
              title="Actual Paid"
              value={loadingList ? '...' : `₹${(s?.actualPaidTotal ?? 0).toLocaleString()}`}
              icon={CheckCircle2}
              colorClass="text-emerald-600"
              bgClass="bg-emerald-100"
              trendLabel="Collected Cash + UPI"
            />
            <KpiCard
              title="Audit Configured Total"
              value={loadingList ? '...' : `₹${(s?.auditTotalAmount ?? 0).toLocaleString()}`}
              icon={ShieldCheck}
              colorClass="text-indigo-600"
              bgClass="bg-indigo-100"
              trendLabel={`${s?.auditConfiguredVisits ?? 0} visits customized`}
            />
          </div>

          <div className="bg-white rounded-2xl border border-slate-100 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.04)] overflow-hidden">
            <div className="p-5 border-b border-slate-100 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">Patient Audit Directory</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Select a patient to view all visits, receipts, and customize individual visit Audit PDF amounts.
                </p>
              </div>
              <div className="relative w-full sm:w-80">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search patient name, phone, ID..."
                  className="pl-9 h-9 text-xs bg-white border-slate-200"
                />
              </div>
            </div>

            <div className="p-4">
              <DataTable
                columns={columns}
                data={patientsResp?.data || []}
                loading={loadingList}
                manualPagination={true}
                pageCount={patientsResp?.pagination.totalPages || 0}
                totalRecords={patientsResp?.pagination.totalRecords || 0}
                state={{ pagination }}
                onStateChange={(updater: any) => {
                  if (typeof updater === 'function') setPagination(updater(pagination))
                  else if (updater.pagination) setPagination(updater.pagination)
                }}
                emptyState={
                  <DataTableEmpty
                    icon={Users}
                    title="No patients found"
                    description="No patient visits match your search or selected period."
                  />
                }
              />
            </div>
          </div>
        </>
      )}

      {/* Drill-Down View: Selected Patient's Full Visit Timeline & Per-Visit Audit Controls */}
      {selectedPatientId && (
        <div className="space-y-5">
          {detailLoading && !patientDetail ? (
            <div className="bg-white rounded-2xl border border-slate-100 p-12 text-center text-sm text-slate-500">
              Loading complete patient visit history & receipts...
            </div>
          ) : patientDetail ? (
            <>
              {/* Patient Summary & Overall Audit Total Control Card */}
              <div className="bg-white rounded-2xl border border-indigo-100 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.04)] p-5 space-y-4">
                {/* Row 1: Patient Info + Totals */}
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div className="w-12 h-12 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                      <User className="w-6 h-6" />
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h2 className="text-lg font-extrabold text-slate-900">{patientDetail.patient.name}</h2>
                        <Badge className="bg-slate-100 text-slate-700 border-slate-200 text-[11px] font-mono">
                          {patientDetail.patient.totalVisits} {patientDetail.patient.totalVisits === 1 ? 'Visit' : 'Visits'}
                        </Badge>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-slate-500 font-mono">
                        <span className="whitespace-nowrap">Ph: {patientDetail.patient.phone}</span>
                        {patientDetail.patient.age && (
                          <span className="whitespace-nowrap">• {patientDetail.patient.age} yrs</span>
                        )}
                        {patientDetail.patient.gender && patientDetail.patient.gender !== '—' && (
                          <span className="whitespace-nowrap">• {patientDetail.patient.gender}</span>
                        )}
                        <span className="whitespace-nowrap">
                          • Registered {formatDateDMY(patientDetail.patient.registeredDate)}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-4 sm:gap-6 bg-slate-50 rounded-xl border border-slate-200/80 px-5 py-3 shrink-0">
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 whitespace-nowrap">Actual Billed</div>
                      <div className="text-sm sm:text-base font-extrabold font-mono text-slate-900 whitespace-nowrap mt-0.5">
                        ₹{patientDetail.patient.actualBilledTotal.toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 whitespace-nowrap">Actual Paid</div>
                      <div className="text-sm sm:text-base font-extrabold font-mono text-emerald-600 whitespace-nowrap mt-0.5">
                        ₹{patientDetail.patient.actualPaidTotal.toLocaleString()}
                      </div>
                    </div>
                    <div>
                      <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-500 whitespace-nowrap">Audit Total</div>
                      <div className="text-sm sm:text-base font-extrabold font-mono text-indigo-700 whitespace-nowrap mt-0.5">
                        ₹{patientDetail.patient.auditTotal.toLocaleString()}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Row 2: Overall Audit Total Editor + Overall Audit PDF Download */}
                {(() => {
                  const hasCustom = Boolean(
                    patientDetail.patient.hasCustomAudit ??
                    patientDetail.visits.some(v => v.auditAmount !== null && v.auditAmount > 0)
                  )
                  const savedStr = hasCustom ? String(patientDetail.patient.auditTotal) : ''
                  const isDirty = overallAuditDraft.trim() !== savedStr
                  const isDownloadingOverall = downloadingKey === 'overall-patient-pdf'

                  return (
                    <div className="bg-indigo-50/70 border border-indigo-200/80 rounded-xl px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <label className="text-xs font-bold text-indigo-950 uppercase tracking-wide">
                            Overall Audit Total (₹)
                          </label>
                          {hasCustom && (
                            <Badge className="bg-indigo-100 text-indigo-700 border-indigo-200 text-[10px] font-semibold">
                              Auto-split across {patientDetail.patient.totalVisits} visits
                            </Badge>
                          )}
                        </div>
                        <p className="text-[11px] text-indigo-800/80">
                          Enter one overall amount for this patient — each visit PDF scales automatically without affecting Reception ledgers.
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <div className="relative w-40">
                          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-mono text-xs">
                            ₹
                          </span>
                          <Input
                            type="number"
                            min="0"
                            step="1"
                            placeholder={`Actual (₹${patientDetail.patient.actualBilledTotal})`}
                            value={overallAuditDraft}
                            onChange={(e) => setOverallAuditDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleSavePatientAuditTotal()
                            }}
                            className="pl-7 h-9 text-xs font-mono font-bold bg-white border-indigo-200"
                          />
                        </div>

                        <Button
                          size="sm"
                          onClick={() => handleSavePatientAuditTotal()}
                          disabled={savingPatientAudit || !isDirty}
                          className="h-9 px-3.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shrink-0"
                        >
                          <Save className="w-3.5 h-3.5 mr-1.5" />
                          {savingPatientAudit ? 'Saving...' : 'Save'}
                        </Button>

                        {hasCustom && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={savingPatientAudit}
                            onClick={() => {
                              setOverallAuditDraft('')
                              handleSavePatientAuditTotal('')
                            }}
                            title="Reset to actual billed amount"
                            className="h-9 px-2.5 bg-white border-slate-200 text-slate-600 hover:text-rose-600 shrink-0"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </Button>
                        )}

                        <Button
                          size="sm"
                          variant="outline"
                          disabled={isDownloadingOverall || savingPatientAudit || patientDetail.visits.length === 0}
                          onClick={handleDownloadOverallAuditPDF}
                          className="h-9 px-3.5 bg-teal-600 hover:bg-teal-700 text-white border-teal-600 text-xs font-semibold shrink-0 whitespace-nowrap"
                          title="Download single Consolidated Audit Statement PDF covering all visits"
                        >
                          <Download className="w-3.5 h-3.5 mr-1.5" />
                          {isDownloadingOverall ? 'Generating PDF...' : 'Overall Audit PDF'}
                        </Button>
                      </div>
                    </div>
                  )
                })()}
              </div>

              {/* Chronological Visit Cards */}
              {patientDetail.visits.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-100 p-10 text-center text-sm text-slate-500">
                  No active visits recorded for this patient.
                </div>
              ) : (
                <div className="space-y-4">
                  {patientDetail.visits.map((v) => {
                    const hasSavedAudit = v.auditAmount !== null && v.auditAmount > 0
                    const isDownloadingReceipt = downloadingKey === `receipt-${v.id}`
                    const isDownloadingInvoice = downloadingKey === `invoice-${v.id}`

                    return (
                      <div
                        key={v.id}
                        className={`bg-white rounded-2xl border shadow-[0_2px_12px_-4px_rgba(15,23,42,0.04)] overflow-hidden transition-all ${hasSavedAudit ? 'border-indigo-200 ring-1 ring-indigo-50' : 'border-slate-100'
                          }`}
                      >
                        <div className="px-5 py-3.5 bg-slate-50/70 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 flex-wrap">
                            <span className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-xs font-mono font-bold">
                              Visit #{v.visitNumber}
                            </span>
                            <span className="inline-flex items-center gap-1 text-xs font-mono font-semibold text-slate-700">
                              <Calendar className="w-3.5 h-3.5 text-slate-400" />
                              {formatDateDMY(v.visitDate)}
                            </span>
                            <Badge variant="outline" className="text-[11px] bg-white text-slate-600 border-slate-200">
                              {v.visitType}
                            </Badge>
                            <span className="inline-flex items-center gap-1 text-xs text-slate-600 font-medium">
                              <Stethoscope className="w-3.5 h-3.5 text-teal-600" />
                              {v.doctorName}
                            </span>
                            {hasSavedAudit && (
                              <Badge className="bg-indigo-100 text-indigo-800 border-indigo-200 text-[11px]">
                                Audit Custom: ₹{v.auditAmount!.toLocaleString()}
                              </Badge>
                            )}
                          </div>

                          <div className="flex items-center gap-2 text-xs font-mono">
                            <span className="text-slate-600">
                              Actual Billed: <strong className="text-slate-900">₹{v.amountDue.toLocaleString()}</strong>
                            </span>
                            <span className="text-slate-300">•</span>
                            <span className="text-emerald-700">
                              Paid: <strong>₹{v.totalPaid.toLocaleString()}</strong>
                            </span>
                            {v.balance > 0 && (
                              <>
                                <span className="text-slate-300">•</span>
                                <span className="text-rose-600">
                                  Due: <strong>₹{v.balance.toLocaleString()}</strong>
                                </span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="p-5 grid gap-5 lg:grid-cols-12 items-center">
                          {/* Left: Clinical Summary, Treatments, Medicines & Existing Receipts */}
                          <div className="lg:col-span-8 space-y-3">
                            <div>
                              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                                Procedures / Reason
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {v.treatments.map((t, i) => (
                                  <Badge
                                    key={i}
                                    variant="outline"
                                    className="bg-teal-50/70 text-teal-800 border-teal-200 text-xs font-semibold"
                                  >
                                    {t.name}{t.teeth ? ` (#${t.teeth})` : ''}
                                  </Badge>
                                ))}
                              </div>
                            </div>

                            {v.medicines.length > 0 && (
                              <div>
                                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1 flex items-center gap-1">
                                  <Pill className="w-3 h-3" /> Dispensed Medicines
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  {v.medicines.map((m, i) => (
                                    <span
                                      key={i}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px]"
                                    >
                                      {m.name} × {m.quantity} (₹{m.total.toLocaleString()})
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}

                            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 pt-1">
                              <span>Consultation: <strong className="font-mono text-slate-800">₹{v.consultationFee.toLocaleString()}</strong></span>
                              <span>Treatment: <strong className="font-mono text-slate-800">₹{v.treatmentFee.toLocaleString()}</strong></span>
                              <span>Medicine: <strong className="font-mono text-slate-800">₹{v.medicineCost.toLocaleString()}</strong></span>
                              {v.discount > 0 && (
                                <span className="text-amber-700">
                                  Discount: <strong className="font-mono">-₹{v.discount.toLocaleString()}</strong>
                                </span>
                              )}
                            </div>

                            {v.payments.length > 0 && (
                              <div className="pt-2 border-t border-slate-100">
                                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                                  Recorded Receipts on Visit
                                </div>
                                <div className="flex flex-wrap gap-2">
                                  {v.payments.map((pm) => (
                                    <div
                                      key={pm.id}
                                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-50/70 border border-emerald-200 text-[11px] font-mono text-emerald-800"
                                    >
                                      <Receipt className="w-3 h-3 text-emerald-600" />
                                      <span>{pm.receiptNo}</span>
                                      <span>• {formatDateDMY(pm.date)}</span>
                                      <span>• {pm.method}</span>
                                      <span className="font-bold">₹{pm.amount.toLocaleString()}</span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>

                          {/* Right: Visit Audit Share Read-Only Summary + Receipt & Invoice PDFs */}
                          <div className="lg:col-span-4 bg-slate-50/90 border border-slate-200/80 rounded-xl p-4 space-y-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-700">
                                {hasSavedAudit ? 'Allocated Audit Amount' : 'Visit Amount'}
                              </span>
                              <span className={`text-sm font-mono font-extrabold ${hasSavedAudit ? 'text-indigo-700' : 'text-slate-900'}`}>
                                ₹{v.effectiveAuditAmount.toLocaleString()}
                              </span>
                            </div>

                            <div className="grid grid-cols-2 gap-2 pt-1">
                              <Button
                                size="sm"
                                variant="outline"
                                disabled={
                                  isDownloadingReceipt ||
                                  savingPatientAudit ||
                                  (!v.canDownloadReceipt && !(Number(overallAuditDraft) > 0))
                                }
                                onClick={() => handleDownloadVisitPDF(v, 'receipt')}
                                className="h-8 text-xs font-semibold bg-white border-indigo-200 text-indigo-800 hover:bg-indigo-100/70"
                                title={
                                  !v.canDownloadReceipt && !(Number(overallAuditDraft) > 0)
                                    ? 'Set Overall Audit Total or record payment first to generate Receipt PDF'
                                    : 'Download individual Visit Receipt PDF'
                                }
                              >
                                <Download className="w-3.5 h-3.5 mr-1.5" />
                                {isDownloadingReceipt ? 'Generating...' : 'Receipt PDF'}
                              </Button>

                              <Button
                                size="sm"
                                variant="outline"
                                disabled={isDownloadingInvoice || savingPatientAudit}
                                onClick={() => handleDownloadVisitPDF(v, 'invoice')}
                                className="h-8 text-xs font-semibold bg-white border-slate-200 text-slate-800 hover:bg-slate-100"
                                title="Download individual Visit Invoice PDF"
                              >
                                <FileText className="w-3.5 h-3.5 mr-1.5" />
                                {isDownloadingInvoice ? 'Generating...' : 'Invoice PDF'}
                              </Button>
                            </div>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </>
          ) : null}
        </div>
      )}
    </div>
  )
}
