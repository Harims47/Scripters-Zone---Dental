import { useState, useEffect, useCallback } from 'react'
import { KpiCard } from '../dashboard/dashboard-components'
import { FlaskConical, Clock, CheckCircle2, IndianRupee, AlertCircle, Building2 } from 'lucide-react'
import { api } from '../../lib/api'
import { ReportChartCard } from './ReportChartCard'
import { DataTable, DataTableEmpty } from '../data-table/data-table'
import { DataTableToolbar } from '../data-table/data-table-toolbar'
import { Badge } from '../ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import type { ColumnDef, PaginationState } from '@tanstack/react-table'
import toast from 'react-hot-toast'
import type { LabReportResponse, LabReportItem } from '../../types/reports'
import type { DateRangeState } from './ReportDateRange'

interface LabReportProps {
  dateRange: DateRangeState
}

export function LabReport({ dateRange }: LabReportProps) {
  const [data, setData] = useState<LabReportResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [search, setSearch] = useState('')
  const [labFilter, setLabFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 })

  const [labs, setLabs] = useState<{ id: string; name: string }[]>([])

  useEffect(() => {
    api.get<any[]>('/api/lab')
      .then(res => setLabs(res.map(l => ({ id: l.id, name: l.name }))))
      .catch(() => { })
  }, [])

  const fetchData = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams()
      params.set('page', String(pagination.pageIndex + 1))
      params.set('limit', String(pagination.pageSize))
      if (search.trim()) params.set('search', search.trim())
      if (labFilter !== 'all') params.set('labId', labFilter)
      if (statusFilter !== 'all') params.set('status', statusFilter)
      if (dateRange.startDate) params.set('startDate', dateRange.startDate)
      if (dateRange.endDate) params.set('endDate', dateRange.endDate)

      const res = await api.get<LabReportResponse>(`/api/reports/lab?${params.toString()}`)
      setData(res)
    } catch (err: any) {
      console.error('Failed to load lab report:', err)
      setError(err.message || 'Failed to load dental lab report')
      toast.error('Failed to load dental lab report')
    } finally {
      setLoading(false)
    }
  }, [dateRange.startDate, dateRange.endDate, pagination.pageIndex, pagination.pageSize, search, labFilter, statusFilter])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  useEffect(() => {
    setPagination(prev => ({ ...prev, pageIndex: 0 }))
  }, [search, labFilter, statusFilter, dateRange.startDate, dateRange.endDate])

  const handleExport = async (format: 'pdf' | 'xlsx' | 'csv') => {
    try {
      const params = new URLSearchParams()
      params.set('format', format)
      if (search.trim()) params.set('search', search.trim())
      if (labFilter !== 'all') params.set('labId', labFilter)
      if (statusFilter !== 'all') params.set('status', statusFilter)
      if (dateRange.startDate) params.set('startDate', dateRange.startDate)
      if (dateRange.endDate) params.set('endDate', dateRange.endDate)

      const ext = format === 'xlsx' ? 'xlsx' : format === 'pdf' ? 'pdf' : 'csv'
      await api.download(`/api/reports/lab/export?${params.toString()}`, `dental_lab_report_${new Date().toISOString().split('T')[0]}.${ext}`)
      toast.success(`Exported ${format.toUpperCase()} successfully`)
    } catch (err: any) {
      toast.error(err.message || 'Failed to export report')
    }
  }

  const rows = data?.data || []
  const s = data?.summary
  const partnerLabs = s?.partnerLabsSummary || []

  const columns: ColumnDef<LabReportItem>[] = [
    {
      header: () => <div className="text-left font-semibold text-slate-600">Order Date</div>,
      accessorKey: 'orderDate',
      cell: ({ row }) => (
        <span className="font-mono text-xs text-slate-600">
          {new Date(row.original.orderDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
        </span>
      )
    },
    {
      header: () => <div className="text-left font-semibold text-slate-600">Patient</div>,
      accessorKey: 'patientName',
      cell: ({ row }) => (
        <div>
          <div className="font-bold text-xs text-slate-900">{row.original.patientName}</div>
          <div className="font-mono text-[10px] text-slate-400">{row.original.patientPhone}</div>
        </div>
      )
    },
    {
      header: () => <div className="text-left font-semibold text-slate-600">Dental Lab</div>,
      accessorKey: 'labName',
      cell: ({ row }) => (
        <div className="flex items-center gap-1.5 font-medium text-slate-800 text-xs">
          <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          <span>{row.original.labName}</span>
        </div>
      )
    },
    {
      header: () => <div className="text-left font-semibold text-slate-600">Work Type / Procedure</div>,
      accessorKey: 'workType',
      cell: ({ row }) => (
        <div className="text-xs">
          <span className="font-semibold text-slate-800">{row.original.workType}</span>
          {row.original.shade && (
            <span className="ml-1 text-[11px] font-mono text-amber-700 bg-amber-50 px-1 py-0.5 rounded border border-amber-200">
              Shade: {row.original.shade}
            </span>
          )}
        </div>
      )
    },
    {
      header: () => <div className="text-center font-semibold text-slate-600">Teeth / FDI</div>,
      accessorKey: 'toothNumbers',
      cell: ({ row }) => (
        <div className="text-center">
          <span className="font-mono text-xs bg-slate-100 text-slate-700 px-1.5 py-0.5 rounded">
            {row.original.toothNumbers}
          </span>
        </div>
      )
    },
    {
      header: () => <div className="text-right font-semibold text-slate-600">Doctor Lab Price (₹)</div>,
      accessorKey: 'cost',
      cell: ({ row }) => (
        <div className="text-right font-mono font-bold text-emerald-700 text-xs">
          ₹{(row.original.cost || 0).toLocaleString()}
        </div>
      )
    },
    {
      header: () => <div className="text-center font-semibold text-slate-600">Status</div>,
      accessorKey: 'status',
      cell: ({ row }) => {
        const st = row.original.status
        let badge = <Badge variant="outline">{st}</Badge>
        if (st === 'Received' || st === 'Delivered') {
          badge = <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200">Delivered / Received</Badge>
        } else if (st === 'In Progress' || st === 'Sent') {
          badge = <Badge className="bg-blue-100 text-blue-800 border-blue-200">At Fabrication Lab</Badge>
        } else if (st === 'Order to Send') {
          badge = <Badge className="bg-amber-100 text-amber-800 border-amber-200">Order to Send</Badge>
        } else if (st === 'Cancelled') {
          badge = <Badge className="bg-rose-100 text-rose-800 border-rose-200">Cancelled</Badge>
        }
        return <div className="text-center">{badge}</div>
      }
    },
    {
      header: () => <div className="text-center font-semibold text-slate-600">Sent Date</div>,
      accessorKey: 'sentDate',
      cell: ({ row }) => (
        <span className="font-mono text-xs text-slate-500">
          {row.original.sentDate ? new Date(row.original.sentDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) : '—'}
        </span>
      )
    },
    {
      header: () => <div className="text-center font-semibold text-slate-600">Received Date</div>,
      accessorKey: 'receivedDate',
      cell: ({ row }) => (
        <span className="font-mono text-xs text-slate-500">
          {row.original.receivedDate ? new Date(row.original.receivedDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) : '—'}
        </span>
      )
    }
  ]

  if (error) {
    return (
      <div className="p-8 text-center bg-white rounded-2xl border border-rose-100 flex flex-col items-center">
        <AlertCircle className="w-10 h-10 text-rose-500 mb-2" />
        <h3 className="font-bold text-slate-900">Failed to load dental lab report</h3>
        <p className="text-xs text-slate-500 mt-1 mb-4">{error}</p>
        <button onClick={fetchData} className="px-4 py-2 bg-teal-600 text-white rounded-xl text-xs font-semibold hover:bg-teal-700">
          Retry
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* 1. Lab Financial & Operational KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          title="Total Lab Fabrication Expense"
          value={loading ? '...' : `₹${(s?.totalLabExpenses ?? 0).toLocaleString()}`}
          icon={IndianRupee}
          colorClass="text-emerald-600"
          bgClass="bg-emerald-100"
          trendLabel="Internal outsourced lab cost"
        />
        <KpiCard
          title="Total Lab Orders"
          value={loading ? '...' : (s?.totalLabOrders ?? 0)}
          icon={FlaskConical}
          colorClass="text-teal-600"
          bgClass="bg-teal-100"
          trendLabel="All-time outsourced prosthetics"
        />
        <KpiCard
          title="Pending Lab Work"
          value={loading ? '...' : (s?.pendingOrders ?? 0)}
          icon={Clock}
          colorClass="text-amber-600"
          bgClass="bg-amber-100"
          trendLabel="Awaiting lab completion"
        />
        <KpiCard
          title="Delivered to Clinic"
          value={loading ? '...' : (s?.receivedOrders ?? 0)}
          icon={CheckCircle2}
          colorClass="text-blue-600"
          bgClass="bg-blue-100"
          trendLabel="Prosthetics ready for fitting"
        />
      </div>

      {/* 2. Partner Labs Expense & Orders Summary Cards */}
      {partnerLabs.length > 0 && (
        <ReportChartCard
          title="Partner Fabrication Labs Summary"
          subtitle="Orders and total fabrication expenditures per dental lab"
          loading={loading}
        >
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 p-2">
            {partnerLabs.map((l) => (
              <div
                key={l.labId}
                className="bg-slate-50/70 border border-slate-200/80 rounded-xl p-4 flex flex-col justify-between hover:bg-white transition-all shadow-sm"
              >
                <div>
                  <div className="flex items-center gap-2 mb-2">
                    <span className="w-2.5 h-2.5 rounded-full bg-teal-500"></span>
                    <h4 className="font-bold text-sm text-slate-800 line-clamp-1">{l.labName}</h4>
                  </div>
                  <div className="flex items-center justify-between text-xs text-slate-500 mb-1">
                    <span>Total Orders:</span>
                    <span className="font-bold text-slate-800 font-mono">{l.totalOrders}</span>
                  </div>
                </div>
                <div className="pt-3 border-t border-slate-200/60 flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-500">Fabrication Cost:</span>
                  <span className="font-mono font-bold text-emerald-700 text-sm">₹{l.totalCost.toLocaleString()}</span>
                </div>
              </div>
            ))}
          </div>
        </ReportChartCard>
      )}

      {/* 3. Detailed Lab Orders & Expenses Table */}
      <ReportChartCard
        title="Dental Lab Orders & Price Breakdown"
        subtitle="Itemized prosthetic work, fabrication pricing, and delivery timeline"
        loading={loading}
      >
        <div className="space-y-4">
          <DataTableToolbar
            searchQuery={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search patient, procedure, teeth, lab..."
            exportOptions={{
              pdf: true,
              excel: true,
              csv: true,
              onExport: handleExport
            }}
            filterSlot={
              <div className="flex flex-wrap items-center gap-2">
                <Select value={labFilter} onValueChange={setLabFilter}>
                  <SelectTrigger className="h-9 w-[180px] bg-slate-50/50 border-slate-200 text-xs font-medium">
                    <SelectValue placeholder="All Partner Labs" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Partner Labs</SelectItem>
                    {labs.map(l => (
                      <SelectItem key={l.id} value={l.id}>{l.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger className="h-9 w-[160px] bg-slate-50/50 border-slate-200 text-xs font-medium">
                    <SelectValue placeholder="All Statuses" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Statuses</SelectItem>
                    <SelectItem value="pending">Pending Delivery</SelectItem>
                    <SelectItem value="Received">Delivered / Received</SelectItem>
                    <SelectItem value="Order to Send">Order to Send</SelectItem>
                    <SelectItem value="Sent">Sent to Lab</SelectItem>
                    <SelectItem value="In Progress">In Fabrication</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            }
          />

          <div className="p-4">
            <DataTable
              columns={columns}
              data={rows}
              loading={loading}
              manualPagination={true}
              pageCount={data?.pagination?.totalPages || 0}
              totalRecords={data?.pagination?.totalRecords || 0}
              state={{ pagination }}
              onStateChange={(updater: any) => {
                if (typeof updater === 'function') {
                  setPagination(updater(pagination))
                } else if (updater.pagination) {
                  setPagination(updater.pagination)
                }
              }}
              emptyState={
                <DataTableEmpty
                  title="No dental lab orders found"
                  description="No lab requests recorded for the selected date range and filters."
                />
              }
            />
          </div>
        </div>
      </ReportChartCard>
    </div>
  )
}
export default LabReport
