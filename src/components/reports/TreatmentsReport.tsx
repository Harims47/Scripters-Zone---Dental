import { useState, useEffect, useCallback } from 'react'
import { KpiCard } from '../dashboard/dashboard-components'
import { CheckCircle, Clock, ListTodo, IndianRupee, Banknote, AlertCircle, Stethoscope, Smile, Scissors, Crown, Activity, X, Check } from 'lucide-react'
import { api } from '../../lib/api'
import { formatDateDMY } from '../../lib/dateFormat'
import { ReportChartCard, SvgBarChart, SvgDonutChart } from './ReportChartCard'
import { DataTable, DataTableEmpty } from '../data-table/data-table'
import { DataTableToolbar } from '../data-table/data-table-toolbar'
import { Badge } from '../ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import type { ColumnDef, PaginationState } from '@tanstack/react-table'
import toast from 'react-hot-toast'
import type {
  TreatmentsReportResponse,
  TreatmentReportItem,
  TreatmentPatientRecordItem
} from '../../types/reports'
import type { DateRangeState } from './ReportDateRange'

interface TreatmentsReportProps {
  dateRange: DateRangeState
}

const CATEGORY_CARD_STYLE: Record<string, { icon: any; bgClass: string; colorClass: string; chipActive: string }> = {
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

const DEFAULT_CARD_STYLE = {
  icon: Activity,
  bgClass: 'bg-emerald-100/80',
  colorClass: 'text-emerald-700',
  chipActive: 'bg-emerald-600 text-white border-emerald-600'
}

export function TreatmentsReport({ dateRange }: TreatmentsReportProps) {
  const [data, setData] = useState<TreatmentsReportResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [activeView, setActiveView] = useState<'records' | 'summary'>('records')
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [selectedServices, setSelectedServices] = useState<string[]>([])
  const [statusFilter, setStatusFilter] = useState('all')
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('all')
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 })

  const [categories, setCategories] = useState<string[]>([])

  const makeServiceKey = (cat: string, proc: string) => `${cat}::${proc}`

  const fetchData = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams()
      params.set('page', String(pagination.pageIndex + 1))
      params.set('limit', String(pagination.pageSize))
      if (search.trim()) params.set('search', search.trim())
      if (selectedServices.length > 0) {
        params.set('services', JSON.stringify(selectedServices))
      } else if (categoryFilter !== 'all') {
        params.set('category', categoryFilter)
      }
      if (statusFilter !== 'all') params.set('status', statusFilter)
      if (paymentStatusFilter !== 'all') params.set('paymentStatus', paymentStatusFilter)
      if (dateRange.startDate) params.set('startDate', dateRange.startDate)
      if (dateRange.endDate) params.set('endDate', dateRange.endDate)

      const res = await api.get<TreatmentsReportResponse>(`/api/reports/treatments?${params.toString()}`)
      setData(res)
    } catch (err: any) {
      console.error('Failed to load treatments report:', err)
      setError(err.message || 'Failed to load treatments report')
      toast.error('Failed to load treatments report')
    } finally {
      setLoading(false)
    }
  }, [dateRange.startDate, dateRange.endDate, pagination.pageIndex, pagination.pageSize, search, categoryFilter, selectedServices, statusFilter, paymentStatusFilter])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  useEffect(() => {
    setPagination(prev => ({ ...prev, pageIndex: 0 }))
  }, [activeView, search, categoryFilter, selectedServices, statusFilter, paymentStatusFilter, dateRange.startDate, dateRange.endDate])

  useEffect(() => {
    api.get<string[]>('/api/reports/treatments/categories')
      .then(res => setCategories(res || []))
      .catch(() => setCategories([]))
  }, [])

  const handleExport = async (format: 'pdf' | 'xlsx' | 'csv') => {
    try {
      const params = new URLSearchParams()
      params.set('format', format)
      params.set('section', activeView)
      if (search.trim()) params.set('search', search.trim())
      if (selectedServices.length > 0) {
        params.set('services', JSON.stringify(selectedServices))
      } else if (categoryFilter !== 'all') {
        params.set('category', categoryFilter)
      }
      if (statusFilter !== 'all') params.set('status', statusFilter)
      if (paymentStatusFilter !== 'all') params.set('paymentStatus', paymentStatusFilter)
      if (dateRange.startDate) params.set('startDate', dateRange.startDate)
      if (dateRange.endDate) params.set('endDate', dateRange.endDate)

      const ext = format === 'xlsx' ? 'xlsx' : format === 'pdf' ? 'pdf' : 'csv'
      await api.download(`/api/reports/treatments/export?${params.toString()}`, `treatments_${activeView}_report_${new Date().toISOString().split('T')[0]}.${ext}`)
      toast.success(`Exported ${format.toUpperCase()} successfully`)
    } catch (err: any) {
      toast.error(err.message || 'Failed to export treatments report')
    }
  }

  const handleChipClick = (catName: string, procName: string) => {
    const key = makeServiceKey(catName, procName)
    setCategoryFilter('all')
    setSelectedServices(prev =>
      prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]
    )
  }

  const handleToggleCategoryAll = (catName: string, procNames: string[]) => {
    const keys = procNames.map(p => makeServiceKey(catName, p))
    setCategoryFilter('all')
    setSelectedServices(prev => {
      const allSelected = keys.length > 0 && keys.every(k => prev.includes(k))
      if (allSelected) {
        return prev.filter(k => !keys.includes(k))
      }
      const next = new Set(prev)
      keys.forEach(k => next.add(k))
      return Array.from(next)
    })
  }

  const handleClearCategorySelection = (catName: string) => {
    const prefix = `${catName}::`
    setSelectedServices(prev => prev.filter(k => !k.startsWith(prefix)))
  }

  const summaryRows = data?.data || []
  const recordRows = data?.records || []
  const categoryCards = data?.categoryCards || []
  const s = data?.summary

  const allCategoryOptions = Array.from(
    new Set([...categories, ...categoryCards.map(c => c.category)])
  ).sort((a, b) => a.localeCompare(b))

  const selectedServiceDetails = selectedServices.map(key => {
    const idx = key.indexOf('::')
    const cat = key.slice(0, idx)
    const procName = key.slice(idx + 2)
    const card = categoryCards.find(c => c.category === cat)
    const proc = card?.procedures.find(p => p.name === procName)
    const billed = proc?.billedAmount || 0
    const paid = proc?.paidAmount || 0
    const balance = proc?.balance ?? Math.max(0, Math.round((billed - paid) * 100) / 100)
    return {
      key,
      category: cat,
      name: procName,
      count: proc?.count || 0,
      billedAmount: billed,
      paidAmount: paid,
      balance
    }
  })

  const selectedTotals = selectedServiceDetails.reduce(
    (acc, item) => ({
      count: acc.count + item.count,
      billed: Math.round((acc.billed + item.billedAmount) * 100) / 100,
      paid: Math.round((acc.paid + item.paidAmount) * 100) / 100,
      balance: Math.round((acc.balance + item.balance) * 100) / 100
    }),
    { count: 0, billed: 0, paid: 0, balance: 0 }
  )

  const chartSource = data?.chartProcedures || summaryRows
  const barChartData = [...chartSource]
    .sort((a, b) => (b.completedCount + (b.ongoingCount || 0) + b.plannedCount) - (a.completedCount + (a.ongoingCount || 0) + a.plannedCount))
    .filter(t => (t.completedCount + (t.ongoingCount || 0) + t.plannedCount) > 0)
    .slice(0, 7)
    .map(t => ({
      label: t.treatmentName,
      value: t.revenue || 0,
      displayValue: `₹${(t.revenue || 0).toLocaleString()}`,
      color: '#0d9488'
    }))

  const cashPaid = s?.totalCashPaid ?? 0
  const upiPaid = s?.totalUpiPaid ?? 0
  const otherPaid = s?.totalOtherPaid ?? 0
  const totalPaidForSplit = cashPaid + upiPaid + otherPaid
  const paymentModeDonutData = totalPaidForSplit > 0
    ? [
        { label: 'Cash', value: cashPaid, displayValue: `₹${cashPaid.toLocaleString()}`, color: '#10b981' },
        { label: 'UPI / GPay', value: upiPaid, displayValue: `₹${upiPaid.toLocaleString()}`, color: '#3b82f6' },
        ...(otherPaid > 0
          ? [{ label: 'Other / Card', value: otherPaid, displayValue: `₹${otherPaid.toLocaleString()}`, color: '#6366f1' }]
          : [])
      ]
    : []

  const recordColumns: ColumnDef<TreatmentPatientRecordItem>[] = [
    {
      header: () => <div className="text-left font-semibold text-slate-600 whitespace-nowrap">Date</div>,
      accessorKey: 'date',
      cell: ({ row }) => (
        <span className="font-mono text-xs text-slate-600 whitespace-nowrap">{formatDateDMY(row.original.date)}</span>
      )
    },
    {
      header: () => <div className="text-left font-semibold text-slate-600">Patient</div>,
      accessorKey: 'patientName',
      cell: ({ row }) => (
        <div>
          <span className="font-semibold text-slate-900 text-xs block whitespace-nowrap">{row.original.patientName}</span>
          <span className="text-[11px] font-mono text-slate-400">{row.original.patientPhone}</span>
        </div>
      )
    },
    {
      header: () => <div className="text-left font-semibold text-slate-600">Treatment</div>,
      accessorKey: 'treatmentName',
      cell: ({ row }) => (
        <div>
          <span className="font-semibold text-slate-900 text-xs block">
            {row.original.treatmentName}
            {row.original.toothNumbers ? ` (#${row.original.toothNumbers})` : ''}
          </span>
          <span className="text-[11px] text-slate-500">{row.original.category}</span>
        </div>
      )
    },
    {
      header: () => <div className="text-left font-semibold text-slate-600">Doctor</div>,
      accessorKey: 'doctorName',
      cell: ({ row }) => <span className="text-xs text-slate-700 whitespace-nowrap">{row.original.doctorName}</span>
    },
    {
      header: () => <div className="text-center font-semibold text-slate-600">Treatment Status</div>,
      accessorKey: 'status',
      cell: ({ row }) => {
        const st = row.original.status
        let cls = 'bg-amber-100 text-amber-800 border-amber-200'
        if (st === 'Completed') cls = 'bg-emerald-100 text-emerald-800 border-emerald-200'
        else if (st === 'In Progress') cls = 'bg-blue-100 text-blue-800 border-blue-200'
        return <div className="text-center whitespace-nowrap"><Badge className={cls}>{st}</Badge></div>
      }
    },
    {
      header: () => <div className="text-right font-semibold text-slate-600">Total Amount</div>,
      accessorKey: 'billedAmount',
      cell: ({ row }) => (
        <div className="text-right font-mono font-bold text-slate-900 text-xs whitespace-nowrap">
          ₹{row.original.billedAmount.toLocaleString()}
        </div>
      )
    },
    {
      header: () => <div className="text-right font-semibold text-slate-600">Paid</div>,
      accessorKey: 'paidAmount',
      cell: ({ row }) => (
        <div className="text-right font-mono font-semibold text-emerald-600 text-xs whitespace-nowrap">
          ₹{row.original.paidAmount.toLocaleString()}
        </div>
      )
    },
    {
      header: () => <div className="text-right font-semibold text-slate-600">Balance</div>,
      accessorKey: 'balance',
      cell: ({ row }) => (
        <div className={`text-right font-mono font-bold text-xs whitespace-nowrap ${row.original.balance > 0 ? 'text-rose-600' : 'text-slate-400'}`}>
          ₹{row.original.balance.toLocaleString()}
        </div>
      )
    },
    {
      header: () => <div className="text-center font-semibold text-slate-600">Payment</div>,
      accessorKey: 'paymentStatus',
      cell: ({ row }) => {
        const ps = row.original.paymentStatus
        let cls = 'bg-slate-100 text-slate-600 border-slate-200'
        if (ps === 'Paid') cls = 'bg-emerald-100 text-emerald-800 border-emerald-200'
        else if (ps === 'Partial') cls = 'bg-amber-100 text-amber-800 border-amber-200'
        else if (ps === 'Unpaid') cls = 'bg-rose-100 text-rose-800 border-rose-200'
        return <div className="text-center whitespace-nowrap"><Badge className={cls}>{ps}</Badge></div>
      }
    }
  ]

  const summaryColumns: ColumnDef<TreatmentReportItem>[] = [
    {
      header: () => <div className="text-left font-semibold text-slate-600">Category</div>,
      accessorKey: 'category',
      cell: ({ row }) => (
        <Badge variant="outline" className="text-xs bg-slate-50 text-slate-700 border-slate-200">
          {row.original.category}
        </Badge>
      )
    },
    {
      header: () => <div className="text-left font-semibold text-slate-600">Treatment Name</div>,
      accessorKey: 'treatmentName',
      cell: ({ row }) => <span className="font-semibold text-slate-900 text-xs">{row.original.treatmentName}</span>
    },
    {
      header: () => <div className="text-center font-semibold text-slate-600">Completed</div>,
      accessorKey: 'completedCount',
      cell: ({ row }) => (
        <div className="text-center">
          <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200 font-mono text-xs font-semibold">
            {row.original.completedCount}
          </Badge>
        </div>
      )
    },
    {
      header: () => <div className="text-center font-semibold text-slate-600">Ongoing</div>,
      accessorKey: 'ongoingCount',
      cell: ({ row }) => <div className="text-center font-mono text-xs font-semibold text-blue-700">{row.original.ongoingCount ?? 0}</div>
    },
    {
      header: () => <div className="text-center font-semibold text-slate-600">Pending</div>,
      accessorKey: 'plannedCount',
      cell: ({ row }) => <div className="text-center font-mono text-xs font-semibold text-amber-700">{row.original.plannedCount}</div>
    },
    {
      header: () => <div className="text-center font-semibold text-slate-600">Patients</div>,
      accessorKey: 'uniquePatients',
      cell: ({ row }) => <div className="text-center font-mono text-xs text-slate-700 font-semibold">{row.original.uniquePatients}</div>
    },
    {
      header: () => <div className="text-right font-semibold text-slate-600">Total Amount</div>,
      accessorKey: 'revenue',
      cell: ({ row }) => <div className="text-right font-mono text-xs font-bold text-slate-900 whitespace-nowrap">₹{(row.original.revenue || 0).toLocaleString()}</div>
    },
    {
      header: () => <div className="text-right font-semibold text-slate-600">Paid</div>,
      accessorKey: 'paidAmount',
      cell: ({ row }) => <div className="text-right font-mono text-xs font-semibold text-emerald-600 whitespace-nowrap">₹{(row.original.paidAmount || 0).toLocaleString()}</div>
    },
    {
      header: () => <div className="text-right font-semibold text-slate-600">Balance</div>,
      accessorKey: 'balance',
      cell: ({ row }) => (
        <div className={`text-right font-mono text-xs font-bold whitespace-nowrap ${(row.original.balance || 0) > 0 ? 'text-rose-600' : 'text-slate-400'}`}>
          ₹{(row.original.balance || 0).toLocaleString()}
        </div>
      )
    }
  ]

  if (error) {
    return (
      <div className="p-8 text-center bg-white rounded-2xl border border-rose-100 flex flex-col items-center">
        <AlertCircle className="w-10 h-10 text-rose-500 mb-2" />
        <h3 className="font-bold text-slate-900">Failed to load treatments report</h3>
        <p className="text-xs text-slate-500 mt-1 mb-4">{error}</p>
        <button onClick={fetchData} className="px-4 py-2 bg-teal-600 text-white rounded-xl text-xs font-semibold hover:bg-teal-700">
          Retry
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <KpiCard
          title="Completed Treatments"
          value={loading ? '...' : (s?.totalCompleted ?? 0)}
          icon={CheckCircle}
          colorClass="text-emerald-600"
          bgClass="bg-emerald-100"
          trendLabel={`${s?.overallCompletionRate ?? 0}% completion rate`}
        />
        <KpiCard
          title="Ongoing / Pending"
          value={loading ? '...' : `${s?.totalOngoing ?? 0} / ${s?.totalPlanned ?? 0}`}
          icon={Clock}
          colorClass="text-blue-600"
          bgClass="bg-blue-100"
          trendLabel="In progress / planned"
        />
        <KpiCard
          title="Treatment Billed"
          value={loading ? '...' : `₹${(s?.totalTreatmentRevenue ?? 0).toLocaleString()}`}
          icon={IndianRupee}
          colorClass="text-slate-700"
          bgClass="bg-slate-100"
          trendLabel={`${s?.totalUniquePatients ?? 0} unique patients`}
        />
        <KpiCard
          title="Amount Paid (Got)"
          value={loading ? '...' : `₹${(s?.totalTreatmentPaid ?? 0).toLocaleString()}`}
          icon={Banknote}
          colorClass="text-emerald-600"
          bgClass="bg-emerald-100"
          trendLabel="Collected toward treatments"
        />
        <KpiCard
          title="Balance Pending"
          value={loading ? '...' : `₹${(s?.totalTreatmentBalance ?? 0).toLocaleString()}`}
          icon={ListTodo}
          colorClass="text-rose-600"
          bgClass="bg-rose-100"
          trendLabel="Pending treatment dues"
        />
      </div>

      {/* Charts */}
      <div className="grid gap-6 md:grid-cols-2">
        <ReportChartCard
          title="Revenue by Treatment"
          subtitle="Top billed clinical procedures"
          loading={loading}
          empty={!loading && barChartData.length === 0}
        >
          <SvgBarChart data={barChartData} maxItems={7} valuePrefix="₹" />
        </ReportChartCard>

        <ReportChartCard
          title="Payment Method Splitup"
          subtitle={
            selectedServices.length > 0
              ? `Cash vs UPI paid for ${selectedServices.length} selected service${selectedServices.length > 1 ? 's' : ''}`
              : 'Cash vs UPI paid for treatments'
          }
          loading={loading}
          empty={!loading && paymentModeDonutData.length === 0}
        >
          <SvgDonutChart
            data={paymentModeDonutData}
            centerLabel={`₹${(s?.totalTreatmentPaid ?? 0).toLocaleString()}`}
            centerSub="Total Paid"
            size={200}
          />
        </ReportChartCard>
      </div>

      {/* Selected Services Combined Summary Banner */}
      {selectedServiceDetails.length > 0 && (
        <div className="bg-teal-50/80 border border-teal-200 rounded-2xl px-5 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-teal-900 uppercase tracking-wider mr-1">
              Selected Services ({selectedServiceDetails.length}):
            </span>
            {selectedServiceDetails.map(item => (
              <button
                key={item.key}
                type="button"
                onClick={() => handleChipClick(item.category, item.name)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white border border-teal-200 text-xs font-semibold text-teal-800 hover:bg-teal-100/70 transition-colors"
                title="Remove service"
              >
                <span className="text-teal-500 font-normal">{item.category}:</span>
                <span>{item.name}</span>
                <span className="font-mono text-[11px] text-slate-600">
                  (₹{item.billedAmount.toLocaleString()})
                </span>
                <X className="w-3 h-3 text-teal-600" />
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-4 shrink-0">
            <div className="flex items-center gap-3 text-xs font-mono">
              <span className="text-slate-700 font-bold">
                Billed: <span className="text-slate-900">₹{selectedTotals.billed.toLocaleString()}</span>
              </span>
              <span className="text-emerald-700 font-bold">
                Paid: ₹{selectedTotals.paid.toLocaleString()}
              </span>
              {selectedTotals.balance > 0 && (
                <span className="text-rose-600 font-bold">
                  Due: ₹{selectedTotals.balance.toLocaleString()}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSelectedServices([])}
              className="px-2.5 py-1 rounded-lg bg-white border border-teal-200 text-xs font-semibold text-teal-700 hover:bg-teal-100 transition-colors"
            >
              Clear All
            </button>
          </div>
        </div>
      )}

      {/* Appointments-Inspired Specialty Category Cards with Multi-Select Services & Billed/Paid Totals */}
      {categoryCards.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          {categoryCards.map(card => {
            const style = CATEGORY_CARD_STYLE[card.category] || DEFAULT_CARD_STYLE
            const Icon = style.icon
            const cardSelectedProcs = card.procedures.filter(p =>
              selectedServices.includes(makeServiceKey(card.category, p.name))
            )
            const hasCardSelection = cardSelectedProcs.length > 0
            const allCardSelected =
              card.procedures.length > 0 && cardSelectedProcs.length === card.procedures.length
            const isCardActive = hasCardSelection || categoryFilter === card.category

            const displayBilled = hasCardSelection
              ? Math.round(cardSelectedProcs.reduce((sum, p) => sum + p.billedAmount, 0) * 100) / 100
              : card.billedAmount
            const displayPaid = hasCardSelection
              ? Math.round(cardSelectedProcs.reduce((sum, p) => sum + p.paidAmount, 0) * 100) / 100
              : card.paidAmount
            const displayBalance = hasCardSelection
              ? Math.round(
                  cardSelectedProcs.reduce(
                    (sum, p) => sum + (p.balance ?? Math.max(0, p.billedAmount - p.paidAmount)),
                    0
                  ) * 100
                ) / 100
              : card.balance

            return (
              <div
                key={card.category}
                className={`bg-white rounded-2xl border p-5 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.04)] transition-all ${
                  isCardActive ? 'border-teal-300 ring-2 ring-teal-50' : 'border-slate-100'
                }`}
              >
                <div className="flex items-start justify-between gap-3 mb-4">
                  <button
                    type="button"
                    onClick={() =>
                      handleToggleCategoryAll(
                        card.category,
                        card.procedures.map(p => p.name)
                      )
                    }
                    className="flex items-center gap-3.5 text-left group"
                    title={allCardSelected ? `Deselect all in ${card.category}` : `Select all in ${card.category}`}
                  >
                    <div className={`w-11 h-11 rounded-xl ${style.bgClass} ${style.colorClass} flex items-center justify-center shrink-0`}>
                      <Icon className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-bold tracking-wider uppercase text-slate-500 group-hover:text-teal-700">
                          {card.category}
                        </span>
                        {hasCardSelection && (
                          <span className="px-1.5 py-0.5 rounded-md bg-teal-50 text-teal-700 border border-teal-200 text-[10px] font-bold">
                            {cardSelectedProcs.length} selected
                          </span>
                        )}
                      </div>
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-2xl font-extrabold text-slate-900">{card.patientCount}</span>
                        <span className="text-xs font-medium text-slate-500">Patients</span>
                      </div>
                    </div>
                  </button>

                  <div className="text-right">
                    <div className="text-xs font-bold font-mono text-slate-900">
                      ₹{displayBilled.toLocaleString()}{' '}
                      <span className="font-normal text-slate-400">
                        {hasCardSelection ? 'selected billed' : 'billed'}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono font-semibold text-emerald-600">
                      ₹{displayPaid.toLocaleString()} paid
                      {displayBalance > 0 ? (
                        <span className="text-rose-600"> • ₹{displayBalance.toLocaleString()} due</span>
                      ) : ''}
                    </div>
                    {hasCardSelection && (
                      <button
                        type="button"
                        onClick={() => handleClearCategorySelection(card.category)}
                        className="mt-1 text-[10px] font-semibold text-slate-500 hover:text-rose-600 underline underline-offset-2"
                      >
                        Reset selection
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  {card.procedures.map(proc => {
                    const isChipActive = selectedServices.includes(makeServiceKey(card.category, proc.name))
                    return (
                      <button
                        key={proc.name}
                        type="button"
                        onClick={() => handleChipClick(card.category, proc.name)}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium transition-all ${
                          isChipActive
                            ? style.chipActive
                            : 'bg-slate-50/80 border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-100'
                        }`}
                      >
                        {isChipActive && <Check className="w-3 h-3 shrink-0" />}
                        <span>{proc.name}</span>
                        <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${
                          isChipActive ? 'bg-white/25 text-white' : 'bg-white text-slate-700 border border-slate-200'
                        }`}>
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

      {/* Treatments DataTable Container */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.04)] overflow-hidden">
        <div className="px-5 pt-4 pb-3 border-b border-slate-100 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-base font-bold text-slate-900">
                {activeView === 'records' ? 'Patient-Wise Treatment & Payment Details' : 'Treatment Procedures Summary'}
              </h3>
              {(categoryFilter !== 'all' || selectedServices.length > 0) && (
                <button
                  type="button"
                  onClick={() => { setCategoryFilter('all'); setSelectedServices([]); }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-teal-50 text-teal-700 border border-teal-200 text-xs font-semibold hover:bg-teal-100"
                >
                  <span>
                    {selectedServices.length > 0
                      ? `${selectedServices.length} Service${selectedServices.length > 1 ? 's' : ''} Selected`
                      : categoryFilter}
                  </span>
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              See which treatment each patient received, billed amount, amount paid, and pending balance.
            </p>
          </div>

          <div className="flex items-center gap-1 bg-slate-200/60 p-1 rounded-xl w-fit">
            <button
              onClick={() => setActiveView('records')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${activeView === 'records' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}
            >
              Patient Details
            </button>
            <button
              onClick={() => setActiveView('summary')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${activeView === 'summary' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'}`}
            >
              Procedure Summary
            </button>
          </div>
        </div>

        <DataTableToolbar
          searchQuery={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search patient, treatment, doctor..."
          exportOptions={{
            pdf: true,
            excel: true,
            csv: true,
            onExport: handleExport
          }}
          filterSlot={
            <div className="flex flex-wrap items-center gap-2">
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="h-9 w-[145px] bg-slate-50/50 border-slate-200 text-xs font-medium">
                  <SelectValue placeholder="All Statuses" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Statuses</SelectItem>
                  <SelectItem value="Completed">Completed</SelectItem>
                  <SelectItem value="In Progress">In Progress</SelectItem>
                  <SelectItem value="Planned">Planned</SelectItem>
                </SelectContent>
              </Select>

              {activeView === 'records' && (
                <Select value={paymentStatusFilter} onValueChange={setPaymentStatusFilter}>
                  <SelectTrigger className="h-9 w-[145px] bg-slate-50/50 border-slate-200 text-xs font-medium">
                    <SelectValue placeholder="All Payments" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Payments</SelectItem>
                    <SelectItem value="Paid">Paid</SelectItem>
                    <SelectItem value="Partial">Partial</SelectItem>
                    <SelectItem value="Unpaid">Unpaid</SelectItem>
                  </SelectContent>
                </Select>
              )}

              <Select
                value={selectedServices.length > 0 ? 'all' : categoryFilter}
                onValueChange={(v) => { setCategoryFilter(v); setSelectedServices([]); }}
              >
                <SelectTrigger className="h-9 w-[155px] bg-slate-50/50 border-slate-200 text-xs font-medium">
                  <SelectValue placeholder="All Categories" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Categories</SelectItem>
                  {allCategoryOptions.map(c => (
                    <SelectItem key={c} value={c}>{c}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          }
        />

        <div className="p-4">
          {activeView === 'records' ? (
            <DataTable
              columns={recordColumns}
              data={recordRows}
              loading={loading}
              manualPagination={true}
              pageCount={data?.recordsPagination?.totalPages || 0}
              totalRecords={data?.recordsPagination?.totalRecords || 0}
              state={{ pagination }}
              onStateChange={(updater: any) => {
                if (typeof updater === 'function') setPagination(updater(pagination))
                else if (updater.pagination) setPagination(updater.pagination)
              }}
              emptyState={
                <DataTableEmpty
                  title="No treatment records found"
                  description="No patient treatments match your filters for this period."
                />
              }
            />
          ) : (
            <DataTable
              columns={summaryColumns}
              data={summaryRows}
              loading={loading}
              manualPagination={true}
              pageCount={data?.pagination.totalPages || 0}
              totalRecords={data?.pagination.totalRecords || 0}
              state={{ pagination }}
              onStateChange={(updater: any) => {
                if (typeof updater === 'function') setPagination(updater(pagination))
                else if (updater.pagination) setPagination(updater.pagination)
              }}
              emptyState={
                <DataTableEmpty
                  title="No treatments found"
                  description="No procedures match your filter for this period."
                />
              }
            />
          )}
        </div>
      </div>
    </div>
  )
}
