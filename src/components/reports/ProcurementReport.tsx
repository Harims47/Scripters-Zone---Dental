import { useState, useEffect, useCallback } from 'react'
import { KpiCard } from '../dashboard/dashboard-components'
import { AlertCircle, FileText, CreditCard, DollarSign, FlaskConical, Building2 } from 'lucide-react'
import { api } from '../../lib/api'
import { formatDateDMY } from '../../lib/dateFormat'
import { ReportChartCard, SvgDonutChart } from './ReportChartCard'
import { DataTable, DataTableEmpty } from '../data-table/data-table'
import { DataTableToolbar } from '../data-table/data-table-toolbar'
import { Badge } from '../ui/badge'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import type { ColumnDef, PaginationState } from '@tanstack/react-table'
import toast from 'react-hot-toast'
import type {
  ProcurementReportResponse,
  ProcurementReportItem,
  ProcurementReportBillItem,
  ProcurementReportPaymentItem,
  LabReportItem
} from '../../types/reports'
import type { DateRangeState } from './ReportDateRange'

interface ProcurementReportProps {
  dateRange: DateRangeState
}

export function ProcurementReport({ dateRange }: ProcurementReportProps) {
  const [data, setData] = useState<ProcurementReportResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [activeTab, setActiveTab] = useState<'orders' | 'bills' | 'payments' | 'labOrders'>('orders')
  const [search, setSearch] = useState('')
  const [itemTypeFilter, setItemTypeFilter] = useState<'all' | 'medicine' | 'material'>('all')
  const [supplierFilter, setSupplierFilter] = useState('all')
  const [labFilter, setLabFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 })

  const [suppliers, setSuppliers] = useState<{ id: string; name: string }[]>([])
  const [labs, setLabs] = useState<{ id: string; name: string }[]>([])

  useEffect(() => {
    api.get<any[]>('/api/suppliers')
      .then(res => setSuppliers(res.map(s => ({ id: s.id, name: s.name }))))
      .catch(() => {})
    api.get<any[]>('/api/lab')
      .then(res => setLabs(res.map(l => ({ id: l.id, name: l.name }))))
      .catch(() => {})
  }, [])

  const fetchData = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams()
      params.set('page', String(pagination.pageIndex + 1))
      params.set('limit', String(pagination.pageSize))
      if (search.trim()) params.set('search', search.trim())
      if (itemTypeFilter !== 'all') params.set('itemType', itemTypeFilter)
      if (supplierFilter !== 'all') params.set('supplierId', supplierFilter)
      if (statusFilter !== 'all') params.set('status', statusFilter)
      if (dateRange.startDate) params.set('startDate', dateRange.startDate)
      if (dateRange.endDate) params.set('endDate', dateRange.endDate)

      const res = await api.get<ProcurementReportResponse>(`/api/reports/procurement?${params.toString()}`)
      setData(res)
    } catch (err: any) {
      console.error('Failed to load procurement report:', err)
      setError(err.message || 'Failed to load procurement report')
      toast.error('Failed to load procurement report')
    } finally {
      setLoading(false)
    }
  }, [dateRange.startDate, dateRange.endDate, pagination.pageIndex, pagination.pageSize, search, itemTypeFilter, supplierFilter, statusFilter])

  useEffect(() => {
    fetchData()
  }, [fetchData])

  useEffect(() => {
    setPagination(prev => ({ ...prev, pageIndex: 0 }))
  }, [search, itemTypeFilter, supplierFilter, labFilter, statusFilter, dateRange.startDate, dateRange.endDate, activeTab])

  const handleExport = async (format: 'pdf' | 'xlsx' | 'csv') => {
    try {
      const params = new URLSearchParams()
      params.set('format', format)
      params.set('section', activeTab)
      if (search.trim()) params.set('search', search.trim())
      if (activeTab === 'labOrders') {
        if (labFilter !== 'all') params.set('labId', labFilter)
        if (statusFilter !== 'all') params.set('status', statusFilter)
      } else {
        if (itemTypeFilter !== 'all') params.set('itemType', itemTypeFilter)
        if (supplierFilter !== 'all') params.set('supplierId', supplierFilter)
        if (statusFilter !== 'all') params.set('status', statusFilter)
      }
      if (dateRange.startDate) params.set('startDate', dateRange.startDate)
      if (dateRange.endDate) params.set('endDate', dateRange.endDate)

      const ext = format === 'xlsx' ? 'xlsx' : format === 'pdf' ? 'pdf' : 'csv'
      const filename = `${activeTab}_report_${new Date().toISOString().split('T')[0]}.${ext}`
      await api.download(`/api/reports/procurement/export?${params.toString()}`, filename)
      toast.success(`Exported ${format.toUpperCase()} successfully`)
    } catch (err: any) {
      toast.error(err.message || 'Failed to export report')
    }
  }

  const rows = data?.data || []
  const bills = (data?.bills || []).filter(b => {
    if (statusFilter === 'all') return true
    if (statusFilter === 'Paid') return b.status === 'Paid'
    if (statusFilter === 'Partial Payment') return b.status === 'Partial'
    if (statusFilter === 'Unpaid') return b.status === 'Unpaid'
    return true
  })
  const payments = data?.payments || []
  const labOrders = data?.labOrders || []
  const s = data?.summary

  const filteredLabOrders = labOrders.filter(item => {
    if (labFilter !== 'all' && item.labId !== labFilter) return false
    if (statusFilter !== 'all') {
      if (statusFilter === 'pending' && item.status === 'Received') return false
      if (statusFilter !== 'pending' && item.status !== statusFilter) return false
    }
    return true
  })

  const labOrdersGoing = s?.labOrdersGoing ?? labOrders.filter(o => o.status === 'Order to Send' || o.status === 'Sent' || o.status === 'In Progress').length
  const labOrdersCollected = s?.labOrdersCollected ?? labOrders.filter(o => o.status === 'Received' || o.status === 'Delivered').length
  const totalLabCount = s?.totalLabOrders ?? labOrders.length

  // Donut data for Supplier Bill payment breakdown by ₹ amount (Paid vs Partial Payment vs Unpaid)
  const billAmounts = s?.billStatusAmounts
  const paidAmount = billAmounts?.Paid || 0
  const partialAmount = billAmounts?.Partial || 0
  const pendingAmount = billAmounts?.Unpaid || 0
  const donutData = [
    { label: 'Paid', value: paidAmount, displayValue: `₹${paidAmount.toLocaleString()}`, color: '#10b981' },
    { label: 'Partial Payment', value: partialAmount, displayValue: `₹${partialAmount.toLocaleString()}`, color: '#f59e0b' },
    { label: 'Unpaid', value: pendingAmount, displayValue: `₹${pendingAmount.toLocaleString()}`, color: '#f97316' }
  ].filter(d => d.value > 0)

  const poColumns: ColumnDef<ProcurementReportItem>[] = [
    {
      header: () => <div className="text-left font-semibold text-slate-600">Bill / Ref #</div>,
      accessorKey: 'orderNumber',
      cell: ({ row }) => (
        <div>
          {row.original.invoiceNumber ? (
            <>
              <span className="font-mono text-xs font-bold text-slate-900">{row.original.invoiceNumber}</span>
              <span className="block font-mono text-[10px] text-slate-400">{row.original.orderNumber}</span>
            </>
          ) : (
            <span className="font-mono text-xs font-semibold text-slate-900">{row.original.orderNumber}</span>
          )}
        </div>
      )
    },
    {
      header: () => <div className="text-left font-semibold text-slate-600">Supplier</div>,
      accessorKey: 'supplierName',
      cell: ({ row }) => <span className="font-medium text-slate-800 text-xs">{row.original.supplierName}</span>
    },
    {
      header: () => <div className="text-center font-semibold text-slate-600">Bill Date</div>,
      accessorKey: 'orderDate',
      cell: ({ row }) => (
        <span className="font-mono text-xs text-slate-600">
          {formatDateDMY(row.original.orderDate)}
        </span>
      )
    },
    {
      header: () => <div className="text-center font-semibold text-slate-600">Items</div>,
      accessorKey: 'lineItemsCount',
      cell: ({ row }) => <div className="text-center font-mono text-xs">{row.original.lineItemsCount}</div>
    },
    {
      header: () => <div className="text-center font-semibold text-slate-600">Qty Received</div>,
      accessorKey: 'receivedQuantity',
      cell: ({ row }) => (
        <div className="text-center">
          <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200 font-mono text-xs">
            {row.original.receivedQuantity}
          </Badge>
        </div>
      )
    },
    {
      header: () => <div className="text-right font-semibold text-slate-600">Bill Total</div>,
      accessorKey: 'totalCostValue',
      cell: ({ row }) => {
        const val = row.original.billedAmount ?? row.original.totalCostValue;
        return <div className="text-right font-mono font-bold text-slate-800 text-xs">₹{val.toLocaleString()}</div>;
      }
    },
    {
      header: () => <div className="text-center font-semibold text-slate-600">Status</div>,
      accessorKey: 'status',
      cell: ({ row }) => {
        const st = row.original.paymentStatus || row.original.status
        let badge = <Badge variant="outline">{st}</Badge>
        if (st === 'Paid') badge = <Badge className="bg-teal-100 text-teal-800 border-teal-200">Paid</Badge>
        else if (st === 'Partial Payment') badge = <Badge className="bg-amber-100 text-amber-800 border-amber-200">Partial Payment</Badge>
        else if (st === 'Unpaid') badge = <Badge className="bg-orange-100 text-orange-800 border-orange-200">Unpaid</Badge>
        else if (st === 'Received') badge = <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200">Collected</Badge>
        else if (st === 'Partially Received') badge = <Badge className="bg-amber-100 text-amber-800 border-amber-200">Partially Collected</Badge>
        else if (st === 'Ordered') badge = <Badge className="bg-blue-100 text-blue-800 border-blue-200">Waiting for Receive</Badge>
        else if (st === 'Cancelled') badge = <Badge className="bg-rose-100 text-rose-800 border-rose-200">Cancelled</Badge>
        return <div className="text-center">{badge}</div>
      }
    }
  ]

  const billColumns: ColumnDef<ProcurementReportBillItem>[] = [
    {
      header: () => <div className="text-left font-semibold text-slate-600">Invoice Number</div>,
      accessorKey: 'invoiceNumber',
      cell: ({ row }) => <span className="font-mono text-xs font-semibold text-slate-900">{row.original.invoiceNumber}</span>
    },
    {
      header: () => <div className="text-center font-semibold text-slate-600">Invoice Date</div>,
      accessorKey: 'invoiceDate',
      cell: ({ row }) => (
        <span className="font-mono text-xs text-slate-600">
          {formatDateDMY(row.original.invoiceDate)}
        </span>
      )
    },
    {
      header: () => <div className="text-right font-semibold text-slate-600">Billed Amount</div>,
      accessorKey: 'amount',
      cell: ({ row }) => <div className="text-right font-mono font-bold text-slate-900 text-xs">₹{row.original.amount.toLocaleString()}</div>
    },
    {
      header: () => <div className="text-right font-semibold text-slate-600">Paid</div>,
      accessorKey: 'totalPaid',
      cell: ({ row }) => <div className="text-right font-mono font-semibold text-emerald-600 text-xs">₹{row.original.totalPaid.toLocaleString()}</div>
    },
    {
      header: () => <div className="text-right font-semibold text-slate-600">Outstanding Balance</div>,
      accessorKey: 'balance',
      cell: ({ row }) => <div className={`text-right font-mono font-bold text-xs ${row.original.balance > 0 ? 'text-amber-600' : 'text-slate-400'}`}>₹{row.original.balance.toLocaleString()}</div>
    },
    {
      header: () => <div className="text-center font-semibold text-slate-600">Status</div>,
      accessorKey: 'status',
      cell: ({ row }) => {
        const st = row.original.status
        let badge = <Badge variant="outline">{st}</Badge>
        if (st === 'Paid') badge = <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200">Paid</Badge>
        else if (st === 'Partial') badge = <Badge className="bg-amber-100 text-amber-800 border-amber-200">Partial Payment</Badge>
        else if (st === 'Unpaid') badge = <Badge className="bg-orange-100 text-orange-800 border-orange-200">Unpaid</Badge>
        return <div className="text-center">{badge}</div>
      }
    }
  ]

  const paymentColumns: ColumnDef<ProcurementReportPaymentItem>[] = [
    {
      header: () => <div className="text-center font-semibold text-slate-600">Payment Date</div>,
      accessorKey: 'date',
      cell: ({ row }) => (
        <span className="font-mono text-xs text-slate-600">
          {formatDateDMY(row.original.date)}
        </span>
      )
    },
    {
      header: () => <div className="text-left font-semibold text-slate-600">Invoice #</div>,
      accessorKey: 'invoiceNumber',
      cell: ({ row }) => <span className="font-mono text-xs font-semibold text-slate-900">{row.original.invoiceNumber}</span>
    },
    {
      header: () => <div className="text-left font-semibold text-slate-600">Supplier</div>,
      accessorKey: 'supplierName',
      cell: ({ row }) => <span className="font-medium text-slate-800 text-xs">{row.original.supplierName}</span>
    },
    {
      header: () => <div className="text-center font-semibold text-slate-600">Method</div>,
      accessorKey: 'method',
      cell: ({ row }) => (
        <div className="text-center">
          <Badge variant="outline" className="text-xs">{row.original.method}</Badge>
        </div>
      )
    },
    {
      header: () => <div className="text-right font-semibold text-slate-600">Amount Paid</div>,
      accessorKey: 'amount',
      cell: ({ row }) => <div className="text-right font-mono font-bold text-emerald-700 text-xs">₹{row.original.amount.toLocaleString()}</div>
    },
    {
      header: () => <div className="text-left font-semibold text-slate-600">Notes</div>,
      accessorKey: 'notes',
      cell: ({ row }) => <span className="text-xs text-slate-500 italic">{row.original.notes || '—'}</span>
    }
  ]

  const labColumns: ColumnDef<LabReportItem>[] = [
    {
      header: () => <div className="text-left font-semibold text-slate-600">Order Date</div>,
      accessorKey: 'orderDate',
      cell: ({ row }) => (
        <span className="font-mono text-xs text-slate-600">
          {formatDateDMY(row.original.orderDate)}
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
      header: () => <div className="text-center font-semibold text-slate-600">Status</div>,
      accessorKey: 'status',
      cell: ({ row }) => {
        const st = row.original.status
        let badge = <Badge variant="outline">{st}</Badge>
        if (st === 'Received' || st === 'Delivered') {
          badge = <Badge className="bg-emerald-100 text-emerald-800 border-emerald-200">Delivered</Badge>
        } else if (st === 'In Progress' || st === 'Sent') {
          badge = <Badge className="bg-blue-100 text-blue-800 border-blue-200">At Lab</Badge>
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
          {row.original.sentDate ? formatDateDMY(row.original.sentDate) : '—'}
        </span>
      )
    },
    {
      header: () => <div className="text-center font-semibold text-slate-600">Received Date</div>,
      accessorKey: 'receivedDate',
      cell: ({ row }) => (
        <span className="font-mono text-xs text-slate-500">
          {row.original.receivedDate ? formatDateDMY(row.original.receivedDate) : '—'}
        </span>
      )
    }
  ]

  if (error) {
    return (
      <div className="p-8 text-center bg-white rounded-2xl border border-rose-100 flex flex-col items-center">
        <AlertCircle className="w-10 h-10 text-rose-500 mb-2" />
        <h3 className="font-bold text-slate-900">Failed to load procurement report</h3>
        <p className="text-xs text-slate-500 mt-1 mb-4">{error}</p>
        <button onClick={fetchData} className="px-4 py-2 bg-teal-600 text-white rounded-xl text-xs font-semibold hover:bg-teal-700">
          Retry
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      {/* Financial & Procurement KPI Summary Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          title="Total Billed (Invoices)"
          value={loading ? '...' : `₹${(s?.totalBilledAmount ?? 0).toLocaleString()}`}
          icon={FileText}
          colorClass="text-blue-600"
          bgClass="bg-blue-100"
          trendLabel={`${s?.totalBillsCount ?? 0} bills in period`}
        />
        <KpiCard
          title="Total Paid to Suppliers"
          value={loading ? '...' : `₹${(s?.totalPaidAmount ?? 0).toLocaleString()}`}
          icon={CreditCard}
          colorClass="text-emerald-600"
          bgClass="bg-emerald-100"
          trendLabel="Actual disbursements"
        />
        <KpiCard
          title="Outstanding Payable Balance"
          value={loading ? '...' : `₹${(s?.totalOutstandingBalance ?? 0).toLocaleString()}`}
          icon={DollarSign}
          colorClass="text-amber-600"
          bgClass="bg-amber-100"
          trendLabel="Unpaid supplier liability"
        />
        <KpiCard
          title="Dental Lab Orders"
          value={loading ? '...' : `${labOrdersCollected} Collected`}
          icon={FlaskConical}
          colorClass="text-purple-600"
          bgClass="bg-purple-100"
          trendLabel={`${labOrdersGoing} in progress / active (${totalLabCount} total)`}
        />
      </div>

      {/* Bill Payment Status Donut Chart */}
      <ReportChartCard
        title="Supplier Bill Payment Status"
        subtitle="Breakdown of supplier invoices by payment amount"
        loading={loading}
        empty={!loading && donutData.length === 0}
      >
        <SvgDonutChart
          data={donutData}
          centerLabel={`₹${(s?.totalBilledAmount ?? 0).toLocaleString()}`}
          centerSub="Total Billed"
          size={190}
        />
      </ReportChartCard>

      {/* Section Selection Tabs */}
      <div className="bg-white rounded-2xl border border-slate-100 shadow-[0_2px_12px_-4px_rgba(15,23,42,0.04)] overflow-hidden">
        <div className="p-5 border-b border-slate-100 bg-slate-50/50 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-slate-900">Bills, Stock & Financial Records</h3>
            <p className="text-xs text-slate-500 mt-0.5">Filter records by supplier, type, payment status, and export full reports.</p>
          </div>
          <div className="flex items-center gap-1 bg-slate-200/70 p-1 rounded-xl w-fit">
            <button
              onClick={() => setActiveTab('orders')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${activeTab === 'orders' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
            >
              Medicine Stock ({s?.totalPOs ?? 0})
            </button>
            <button
              onClick={() => setActiveTab('bills')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${activeTab === 'bills' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
            >
              Supplier Bills ({s?.totalBillsCount ?? 0})
            </button>
            <button
              onClick={() => setActiveTab('payments')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${activeTab === 'payments' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
            >
              Supplier Settlements ({payments.length})
            </button>
            <button
              onClick={() => setActiveTab('labOrders')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${activeTab === 'labOrders' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
            >
              Dental Lab Orders ({s?.totalLabOrders ?? labOrders.length})
            </button>
          </div>
        </div>

        <DataTableToolbar
          searchQuery={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search bill, invoice, supplier..."
          exportOptions={{
            pdf: true,
            excel: true,
            csv: true,
            onExport: handleExport
          }}
          filterSlot={
            <div className="flex flex-wrap items-center gap-2">
              {activeTab === 'labOrders' ? (
                <>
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
                      <SelectItem value="Received">Delivered</SelectItem>
                      <SelectItem value="Order to Send">Order to Send</SelectItem>
                      <SelectItem value="Sent">Sent to Lab</SelectItem>
                      <SelectItem value="In Progress">At Lab</SelectItem>
                    </SelectContent>
                  </Select>
                </>
              ) : (
                <>
                  <Select value={itemTypeFilter} onValueChange={(v) => setItemTypeFilter(v as 'all' | 'medicine' | 'material')}>
                    <SelectTrigger className="h-9 w-[155px] bg-slate-50/50 border-slate-200 text-xs font-medium">
                      <SelectValue placeholder="Medicine & Material" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Items</SelectItem>
                      <SelectItem value="medicine">Medicine</SelectItem>
                      <SelectItem value="material">Material</SelectItem>
                    </SelectContent>
                  </Select>

                  <Select value={supplierFilter} onValueChange={setSupplierFilter}>
                    <SelectTrigger className="h-9 w-[160px] bg-slate-50/50 border-slate-200 text-xs font-medium">
                      <SelectValue placeholder="All Suppliers" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Suppliers</SelectItem>
                      {suppliers.map(s => (
                        <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  {(activeTab === 'orders' || activeTab === 'bills') && (
                    <Select value={statusFilter} onValueChange={setStatusFilter}>
                      <SelectTrigger className="h-9 w-[170px] bg-slate-50/50 border-slate-200 text-xs font-medium">
                        <SelectValue placeholder="All Statuses" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Statuses</SelectItem>
                        <SelectItem value="Paid">Paid</SelectItem>
                        <SelectItem value="Unpaid">Unpaid</SelectItem>
                        <SelectItem value="Partial Payment">Partial Payment</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                </>
              )}
            </div>
          }
        />

        <div className="p-4">
          {activeTab === 'orders' && (
            <DataTable
              columns={poColumns}
              data={rows}
              loading={loading}
              manualPagination={true}
              pageCount={data?.pagination.totalPages || 0}
              totalRecords={data?.pagination.totalRecords || 0}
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
                  title="No purchase orders found"
                  description="No orders match your criteria for the selected period."
                />
              }
            />
          )}

          {activeTab === 'bills' && (
            <DataTable
              columns={billColumns}
              data={bills}
              loading={loading}
              emptyState={
                <DataTableEmpty
                  title="No supplier bills found"
                  description="No supplier invoices recorded for the selected period."
                />
              }
            />
          )}

          {activeTab === 'payments' && (
            <DataTable
              columns={paymentColumns}
              data={payments}
              loading={loading}
              emptyState={
                <DataTableEmpty
                  title="No supplier payments found"
                  description="No disbursements made to suppliers for the selected period."
                />
              }
            />
          )}

          {activeTab === 'labOrders' && (
            <DataTable
              columns={labColumns}
              data={filteredLabOrders}
              loading={loading}
              emptyState={
                <DataTableEmpty
                  title="No dental lab orders found"
                  description="No outsourced lab requests recorded for the selected period."
                />
              }
            />
          )}
        </div>
      </div>
    </div>
  )
}
