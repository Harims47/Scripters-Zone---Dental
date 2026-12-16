import { useState, useEffect, useCallback } from 'react';
import { formatDateTimeDMY } from '../../lib/dateFormat';
import {
  Activity,
  Database,
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Eye,
  Check,
  CheckCheck,
  RotateCcw,
  BellRing,
  FlaskConical,
  Download,
} from 'lucide-react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Badge } from '../ui/badge';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '../ui/dialog';
import { api } from '../../lib/api';
import toast from 'react-hot-toast';

interface OverviewResponse {
  server: {
    status: string;
    nodeVersion: string;
    environment: string;
    uptimeSeconds: number;
    memoryRssMb: number;
    heapUsedMb: number;
    dbExplorerEnabled?: boolean;
  };
  database: {
    connected: boolean;
    activeDb: string;
    activeUser: string;
    host: string;
    tableCount: number;
    error: string | null;
  };
  counts: {
    unresolvedErrors: number;
    criticalLast24h: number;
    totalErrorsToday: number;
    failedNotifications: number;
  };
}

interface SystemErrorItem {
  id: string;
  errorCode: string;
  source: string;
  severity: string;
  method: string | null;
  path: string | null;
  statusCode: number | null;
  tableName: string | null;
  operation: string | null;
  dbErrorCode: string | null;
  userId: string | null;
  username: string | null;
  userRole: string | null;
  ipAddress: string | null;
  country: string | null;
  city: string | null;
  isp: string | null;
  userAgent: string | null;
  errorMessage: string;
  stackTrace: string | null;
  requestSummary: string | null;
  resolved: boolean;
  resolvedAt: string | null;
  createdAt: string;
}

function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m ${seconds % 60}s`;
}

export function SystemMonitorPanel() {
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [errors, setErrors] = useState<SystemErrorItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [search, setSearch] = useState('');
  const [severityFilter, setSeverityFilter] = useState<'ALL' | 'CRITICAL' | 'ERROR' | 'WARNING'>('ALL');
  const [sourceFilter, setSourceFilter] = useState<'ALL' | 'DATABASE' | 'BACKEND' | 'FRONTEND'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'unresolved' | 'resolved' | 'all'>('unresolved');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);

  const [selectedError, setSelectedError] = useState<SystemErrorItem | null>(null);
  const [resolvingErrorId, setResolvingErrorId] = useState<string | null>(null);
  const [resolveAllModalOpen, setResolveAllModalOpen] = useState(false);
  const [resolvingAll, setResolvingAll] = useState(false);
  const [clearingResolved, setClearingResolved] = useState(false);
  const [triggeringTest, setTriggeringTest] = useState(false);

  const loadData = useCallback(async (isManual = false) => {
    try {
      if (isManual) setRefreshing(true);
      const params = new URLSearchParams({
        page: String(page),
        limit: '10',
        severity: severityFilter,
        source: sourceFilter,
        status: statusFilter,
      });
      if (search.trim()) params.set('search', search.trim());

      const [ovRes, errRes] = await Promise.all([
        api.get<OverviewResponse>('/api/monitoring/overview'),
        api.get<{ data: SystemErrorItem[]; meta: { total: number; totalPages: number } }>(
          `/api/monitoring/errors?${params.toString()}`
        ),
      ]);

      setOverview(ovRes);
      setErrors(errRes.data || []);
      setTotalCount(errRes.meta?.total || 0);
      setTotalPages(errRes.meta?.totalPages || 1);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load system monitor data');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [page, severityFilter, sourceFilter, statusFilter, search]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleToggleResolve = async (item: SystemErrorItem) => {
    try {
      setResolvingErrorId(item.id);
      await api.patch(`/api/monitoring/errors/${item.id}/resolve`, {
        resolved: !item.resolved,
      });
      toast.success(item.resolved ? `Reopened ${item.errorCode}` : `Marked ${item.errorCode} resolved`);
      if (selectedError?.id === item.id) {
        setSelectedError(null);
      }
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to update log status');
    } finally {
      setResolvingErrorId(null);
    }
  };

  const handleResolveAll = async () => {
    try {
      setResolvingAll(true);
      const res = await api.patch<{ resolved: number }>('/api/monitoring/errors/resolve-all', {
        severity: severityFilter,
        source: sourceFilter,
        search: search.trim() || undefined,
      });
      toast.success(`Marked ${res.resolved || 0} unresolved log(s) as resolved`);
      setResolveAllModalOpen(false);
      setPage(1);
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to resolve all logs');
    } finally {
      setResolvingAll(false);
    }
  };

  const handleClearResolved = async () => {
    try {
      setClearingResolved(true);
      const res = await api.delete<{ deleted: number }>('/api/monitoring/errors/resolved');
      toast.success(`Cleared ${res.deleted || 0} resolved log(s)`);
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to clear resolved logs');
    } finally {
      setClearingResolved(false);
    }
  };

  const handleTriggerTest = async () => {
    try {
      setTriggeringTest(true);
      const res = await api.post<{ errorCode: string }>('/api/monitoring/test-error');
      toast.success(`Logged test entry (${res.errorCode})`);
      setStatusFilter('unresolved');
      setPage(1);
      await loadData(true);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to trigger test log');
    } finally {
      setTriggeringTest(false);
    }
  };

  const [downloadingBackup, setDownloadingBackup] = useState(false);

  const handleDownloadBackup = async () => {
    try {
      setDownloadingBackup(true);
      const dateStamp = new Date().toISOString().split('T')[0];
      await api.download('/api/monitoring/db/backup', `dentalcore_backup_${dateStamp}.sql`);
      toast.success('SQL backup downloaded');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to download backup');
    } finally {
      setDownloadingBackup(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-100/80 shadow-[0_2px_16px_-4px_rgba(15,23,42,0.04)] overflow-hidden">
      {/* Header */}
      <div className="p-6 sm:p-8 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-4">
          <div className="h-12 w-12 rounded-xl bg-slate-900 text-teal-400 flex items-center justify-center shadow-sm shrink-0">
            <Activity className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-xl font-bold text-slate-900 tracking-tight">
                System Health & Error Monitor
              </h2>
              <Badge className="bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold gap-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                100% Private (In-House MySQL)
              </Badge>
            </div>
            <p className="text-slate-500 text-sm mt-0.5">
              Real-time server health, database status, and failed API/UI logs stored strictly on your clinic server.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleDownloadBackup}
            disabled={downloadingBackup}
            className="text-xs border-teal-200 bg-teal-50/50 text-teal-800 hover:bg-teal-100/70 gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-teal-700" />
            {downloadingBackup ? 'Exporting...' : 'Download SQL Backup'}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleTriggerTest}
            loading={triggeringTest}
            loadingText="Logging..."
            className="text-xs border-slate-200 text-slate-700 hover:bg-slate-50 gap-1.5"
          >
            <FlaskConical className="w-3.5 h-3.5 text-indigo-600" />
            Test Log
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setResolveAllModalOpen(true)}
            disabled={resolvingAll || (overview?.counts.unresolvedErrors ?? 0) === 0}
            className="text-xs border-emerald-200 bg-emerald-50/50 text-emerald-700 hover:bg-emerald-100/70 gap-1.5"
          >
            <CheckCheck className="w-3.5 h-3.5 text-emerald-600" />
            Resolve All
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleClearResolved}
            loading={clearingResolved}
            loadingText="Clearing..."
            className="text-xs border-slate-200 text-slate-700 hover:bg-slate-50 gap-1.5"
          >
            <Trash2 className="w-3.5 h-3.5 text-slate-500" />
            Clear Resolved
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => loadData(true)}
            disabled={refreshing}
            className="text-xs border-slate-200 text-slate-700 hover:bg-slate-50 gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Live Health Summary Cards */}
      <div className="p-6 sm:p-8 space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="p-4 rounded-xl border border-slate-200/80 bg-slate-50/50 space-y-1">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
              <span>Node.js Server</span>
              <Activity className="w-4 h-4 text-teal-600" />
            </div>
            <div className="text-lg font-bold text-slate-900">
              {overview ? `Online (${overview.server.nodeVersion})` : 'Checking...'}
            </div>
            <div className="text-[11px] text-slate-500">
              {overview
                ? `Uptime: ${formatUptime(overview.server.uptimeSeconds)} • RAM: ${overview.server.memoryRssMb} MB`
                : '—'}
            </div>
          </div>

          <div
            className={`p-4 rounded-xl border space-y-1 ${
              overview?.database.connected === false
                ? 'border-rose-200 bg-rose-50/40'
                : 'border-emerald-200/80 bg-emerald-50/30'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
              <span>MySQL Database</span>
              <Database
                className={`w-4 h-4 ${
                  overview?.database.connected === false ? 'text-rose-600' : 'text-emerald-600'
                }`}
              />
            </div>
            <div className="text-lg font-bold text-slate-900">
              {overview?.database.connected ? 'Connected' : overview ? 'Disconnected' : 'Checking...'}
            </div>
            <div className="text-[11px] text-slate-600 truncate">
              {overview
                ? `${overview.database.activeDb} • ${overview.database.tableCount} tables`
                : '—'}
            </div>
          </div>

          <div
            className={`p-4 rounded-xl border space-y-1 ${
              (overview?.counts.unresolvedErrors || 0) > 0
                ? 'border-amber-200 bg-amber-50/40'
                : 'border-slate-200/80 bg-slate-50/50'
            }`}
          >
            <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
              <span>Unresolved Failures</span>
              <AlertTriangle
                className={`w-4 h-4 ${
                  (overview?.counts.unresolvedErrors || 0) > 0 ? 'text-amber-600' : 'text-slate-400'
                }`}
              />
            </div>
            <div className="text-lg font-bold text-slate-900">
              {overview?.counts.unresolvedErrors ?? 0} Unresolved
            </div>
            <div className="text-[11px] text-slate-500">
              {overview?.counts.criticalLast24h ?? 0} critical in last 24h
            </div>
          </div>

          <div className="p-4 rounded-xl border border-slate-200/80 bg-slate-50/50 space-y-1">
            <div className="flex items-center justify-between text-xs font-semibold text-slate-600">
              <span>Today & Notifications</span>
              <BellRing className="w-4 h-4 text-indigo-600" />
            </div>
            <div className="text-lg font-bold text-slate-900">
              {overview?.counts.totalErrorsToday ?? 0} Logged Today
            </div>
            <div className="text-[11px] text-slate-500">
              {overview?.counts.failedNotifications ?? 0} failed WhatsApp/SMS
            </div>
          </div>
        </div>

        {/* Filters Toolbar */}
        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search ERR code, route, user, IP, country, or message..."
              className="pl-9 h-9 text-xs bg-white border-slate-200"
            />
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as any);
                setPage(1);
              }}
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700"
            >
              <option value="unresolved">Unresolved Only</option>
              <option value="resolved">Resolved Only</option>
              <option value="all">All Statuses</option>
            </select>

            <select
              value={severityFilter}
              onChange={(e) => {
                setSeverityFilter(e.target.value as any);
                setPage(1);
              }}
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700"
            >
              <option value="ALL">All Severities</option>
              <option value="CRITICAL">Critical (5xx / Crash)</option>
              <option value="ERROR">Error (4xx)</option>
              <option value="WARNING">Warning</option>
            </select>

            <select
              value={sourceFilter}
              onChange={(e) => {
                setSourceFilter(e.target.value as any);
                setPage(1);
              }}
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700"
            >
              <option value="ALL">All Sources (DB / API / UI)</option>
              <option value="DATABASE">Database Errors</option>
              <option value="BACKEND">Backend API</option>
              <option value="FRONTEND">Frontend UI</option>
            </select>
          </div>
        </div>

        {/* Logs Table */}
        <div className="border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase tracking-wider text-[11px]">
                <tr>
                  <th className="py-3 px-4 font-semibold">Ref / Time</th>
                  <th className="py-3 px-3 font-semibold">Severity</th>
                  <th className="py-3 px-3 font-semibold">Table / Operation / Route</th>
                  <th className="py-3 px-3 font-semibold">User</th>
                  <th className="py-3 px-3 font-semibold">Error Message</th>
                  <th className="py-3 px-4 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      Loading system logs...
                    </td>
                  </tr>
                ) : errors.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center">
                      <div className="flex flex-col items-center gap-1.5 text-slate-500">
                        <CheckCircle2 className="w-7 h-7 text-emerald-500" />
                        <span className="font-semibold text-slate-700">No matching error logs found</span>
                        <span className="text-[11px] text-slate-400">
                          All clinic operations in this filter view are clean.
                        </span>
                      </div>
                    </td>
                  </tr>
                ) : (
                  errors.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono font-bold text-slate-800">{item.errorCode}</div>
                        <div className="text-[11px] text-slate-400">
                          {formatDateTimeDMY(item.createdAt)}
                        </div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <Badge
                          className={
                            item.severity === 'CRITICAL'
                              ? 'bg-rose-100 text-rose-800 border border-rose-200'
                              : item.severity === 'WARNING'
                              ? 'bg-amber-100 text-amber-800 border border-amber-200'
                              : 'bg-orange-100 text-orange-800 border border-orange-200'
                          }
                        >
                          {item.severity}
                          {item.statusCode ? ` (${item.statusCode})` : ''}
                        </Badge>
                      </td>
                      <td className="py-3 px-3 max-w-[250px]">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {item.tableName && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 font-mono text-[10px] font-bold">
                              {item.tableName}
                              {item.operation && !item.operation.includes(' ') ? `.${item.operation}` : ''}
                            </span>
                          )}
                          {item.dbErrorCode && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 font-mono text-[10px]">
                              {item.dbErrorCode}
                            </span>
                          )}
                        </div>
                        <div className="font-semibold text-slate-800 truncate mt-0.5" title={item.path || ''}>
                          {item.method ? `${item.method} ` : ''}
                          {item.path || '—'}
                        </div>
                        <div className="text-[10px] font-medium text-slate-400">{item.source}</div>
                      </td>
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="font-medium text-slate-800">{item.username || 'Anonymous'}</div>
                        <div className="text-[10px] text-slate-400">{item.userRole || '—'}</div>
                        {(item.ipAddress || item.country) && (
                          <div className="text-[10px] text-slate-500 font-mono mt-0.5 truncate max-w-[170px]" title={[item.ipAddress, item.city, item.country].filter(Boolean).join(' • ')}>
                            {[item.ipAddress, item.country].filter(Boolean).join(' • ')}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 max-w-[280px]">
                        <div className="text-slate-700 line-clamp-2" title={item.errorMessage}>
                          {item.errorMessage}
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={() => setSelectedError(item)}
                            className="h-7 px-2 text-xs text-sky-700 hover:bg-sky-50"
                            title="Inspect trace and payload"
                          >
                            <Eye className="w-3.5 h-3.5 mr-1" />
                            Inspect
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            loading={resolvingErrorId === item.id}
                            loadingText={item.resolved ? 'Reopening...' : 'Resolving...'}
                            onClick={() => handleToggleResolve(item)}
                            className={`h-7 px-2 text-xs ${
                              item.resolved
                                ? 'text-amber-700 hover:bg-amber-50'
                                : 'text-emerald-700 hover:bg-emerald-50'
                            }`}
                            title={item.resolved ? 'Reopen issue' : 'Mark resolved'}
                          >
                            {item.resolved ? (
                              <>
                                <RotateCcw className="w-3.5 h-3.5 mr-1" />
                                Reopen
                              </>
                            ) : (
                              <>
                                <Check className="w-3.5 h-3.5 mr-1" />
                                Resolve
                              </>
                            )}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {totalCount > 0 && (
            <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-500">
              <span>
                Total {totalCount} record(s) • Page {page} of {totalPages}
              </span>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="h-7 px-2.5 text-xs"
                >
                  Prev
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="h-7 px-2.5 text-xs"
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Inspection Modal */}
      <Dialog open={Boolean(selectedError)} onOpenChange={(open) => !open && setSelectedError(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-mono text-base">
              <span>{selectedError?.errorCode}</span>
              {selectedError && (
                <Badge
                  className={
                    selectedError.severity === 'CRITICAL'
                      ? 'bg-rose-100 text-rose-800 border border-rose-200'
                      : 'bg-amber-100 text-amber-800 border border-amber-200'
                  }
                >
                  {selectedError.severity}
                </Badge>
              )}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {selectedError &&
                `${selectedError.source} • ${selectedError.method || ''} ${selectedError.path || ''} • ${formatDateTimeDMY(selectedError.createdAt)}`}
            </DialogDescription>
          </DialogHeader>

          {selectedError && (
            <div className="space-y-4 text-xs">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
                <div>
                  <span className="text-slate-400 font-semibold block">Staff / User</span>
                  <span className="font-medium text-slate-900">
                    {selectedError.username || 'Anonymous'} ({selectedError.userRole || '—'})
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 font-semibold block">Target Table</span>
                  <span className="font-mono font-semibold text-indigo-700">
                    {selectedError.tableName || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 font-semibold block">Procedure / Operation</span>
                  <span className="font-mono font-medium text-slate-900">
                    {selectedError.operation || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 font-semibold block">DB Error Code</span>
                  <span className="font-mono font-medium text-slate-900">
                    {selectedError.dbErrorCode || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 font-semibold block">Status Code</span>
                  <span className="font-mono font-medium text-slate-900">
                    {selectedError.statusCode ?? 'Client Exception'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 font-semibold block">Source</span>
                  <span className="font-mono font-medium text-slate-900">{selectedError.source}</span>
                </div>
                <div>
                  <span className="text-slate-400 font-semibold block">Client IP</span>
                  <span className="font-mono font-medium text-slate-900">{selectedError.ipAddress || '—'}</span>
                </div>
                <div>
                  <span className="text-slate-400 font-semibold block">Country / City</span>
                  <span className="font-medium text-slate-900">
                    {[selectedError.city, selectedError.country].filter(Boolean).join(', ') || '—'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 font-semibold block">ISP / Network</span>
                  <span className="font-medium text-slate-900 break-words">{selectedError.isp || '—'}</span>
                </div>
              </div>

              {selectedError.userAgent && (
                <div>
                  <span className="text-[11px] font-bold uppercase text-slate-500 block mb-1">
                    Device / User-Agent
                  </span>
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-700 break-all">
                    {selectedError.userAgent}
                  </div>
                </div>
              )}

              <div>
                <span className="text-[11px] font-bold uppercase text-slate-500 block mb-1">
                  Error Message
                </span>
                <div className="p-3 rounded-lg bg-rose-50/60 border border-rose-200 text-rose-900 font-medium break-words">
                  {selectedError.errorMessage}
                </div>
              </div>

              {selectedError.requestSummary && (
                <div>
                  <span className="text-[11px] font-bold uppercase text-slate-500 block mb-1">
                    Sanitized Request Payload
                  </span>
                  <pre className="p-3 rounded-lg bg-slate-900 text-slate-100 overflow-x-auto text-[11px] whitespace-pre-wrap break-all">
                    {selectedError.requestSummary}
                  </pre>
                </div>
              )}

              {selectedError.stackTrace && (
                <div>
                  <span className="text-[11px] font-bold uppercase text-slate-500 block mb-1">
                    Stack Trace
                  </span>
                  <pre className="p-3 rounded-lg bg-slate-900 text-emerald-300 overflow-x-auto text-[11px] whitespace-pre-wrap break-all max-h-60">
                    {selectedError.stackTrace}
                  </pre>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <Button variant="outline" size="sm" onClick={() => setSelectedError(null)}>
                  Close
                </Button>
                <Button
                  size="sm"
                  className="bg-teal-600 hover:bg-teal-700 text-white"
                  loading={resolvingErrorId === selectedError.id}
                  loadingText={selectedError.resolved ? 'Reopening...' : 'Resolving...'}
                  onClick={() => handleToggleResolve(selectedError)}
                >
                  {selectedError.resolved ? 'Reopen Issue' : 'Mark Resolved'}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Confirm Resolve All Modal */}
      <Dialog open={resolveAllModalOpen} onOpenChange={(open) => !resolvingAll && setResolveAllModalOpen(open)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <CheckCheck className="w-5 h-5 text-emerald-600" />
              Resolve All Unresolved Logs?
            </DialogTitle>
            <DialogDescription className="text-xs leading-relaxed pt-1">
              {severityFilter !== 'ALL' || sourceFilter !== 'ALL' || search.trim()
                ? 'This will mark all unresolved error logs matching your current filters as resolved.'
                : `This will mark all ${overview?.counts.unresolvedErrors ?? totalCount} unresolved error log(s) as resolved. You can still inspect them under "Resolved Only" or remove them later using "Clear Resolved".`}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <Button variant="outline" size="sm" onClick={() => setResolveAllModalOpen(false)} disabled={resolvingAll}>
              Cancel
            </Button>
            <Button
              size="sm"
              className="bg-emerald-600 hover:bg-emerald-700 text-white"
              loading={resolvingAll}
              loadingText="Resolving All..."
              onClick={handleResolveAll}
            >
              Confirm Resolve All
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
