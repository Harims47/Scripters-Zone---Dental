import { useState, useEffect, useCallback } from 'react';
import { formatDateTimeDMY } from '../../lib/dateFormat';
import {
  Database,
  Play,
  Table2,
  Search,
  RefreshCw,
  ShieldCheck,
  AlertCircle,
  Download,
  Stethoscope,
  CheckCircle2,
  AlertTriangle,
  Info,
  Columns3,
  ChevronLeft,
  ChevronRight,
  Lock,
} from 'lucide-react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Badge } from '../ui/badge';
import { api } from '../../lib/api';
import toast from 'react-hot-toast';

interface TableMeta {
  tableName: string;
  estimatedRows: number;
  sizeKb: number;
  engine: string;
  updateTime: string | null;
}

interface TablePreviewResponse {
  tableName: string;
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  schemaColumns: Array<{
    name: string;
    type: string;
    nullable: boolean;
    key: string;
  }>;
  columns: string[];
  rows: Record<string, unknown>[];
}

interface QueryResult {
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  truncated: boolean;
  durationMs: number;
}

interface DiagnosticCheck {
  key: string;
  title: string;
  description: string;
  severity: 'ok' | 'info' | 'warning' | 'critical';
  count: number;
  columns: string[];
  rows: Record<string, unknown>[];
}

const PRESET_QUERIES = [
  {
    label: 'Recent Patients',
    sql: 'SELECT id, name, phone, age, gender, status, createdAt FROM `Patient` ORDER BY createdAt DESC LIMIT 25',
  },
  {
    label: "Today's Appointments",
    sql: "SELECT a.id, p.name AS patientName, p.phone, a.date, a.time, a.type, a.status, v.id AS visitId FROM `Appointment` a JOIN `Patient` p ON p.id = a.patientId LEFT JOIN `Visit` v ON v.appointmentId = a.id ORDER BY a.createdAt DESC LIMIT 30",
  },
  {
    label: 'Queue Tokens',
    sql: 'SELECT q.position AS tokenNo, p.name AS patientName, q.status AS queueStatus, v.status AS visitStatus, v.amountDue, q.arrivalTime, v.createdAt FROM `QueueEntry` q JOIN `Visit` v ON v.id = q.visitId JOIN `Patient` p ON p.id = q.patientId ORDER BY q.createdAt DESC LIMIT 25',
  },
  {
    label: 'Inventory Stock',
    sql: 'SELECT name, currentStock, stockWarningLevel, unitPrice, status FROM `Medicine` ORDER BY name ASC',
  },
  {
    label: 'Lab Requests',
    sql: 'SELECT lr.id, p.name AS patientName, dl.name AS labName, lr.workType, lr.toothNumbers, lr.status, lr.createdAt FROM `LabRequest` lr JOIN `Patient` p ON p.id = lr.patientId JOIN `DentalLab` dl ON dl.id = lr.labId ORDER BY lr.createdAt DESC LIMIT 25',
  },
];

function formatCellValue(val: unknown): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

function downloadCsv(columns: string[], rows: Record<string, unknown>[], filename: string) {
  const escape = (v: unknown) => {
    const s = v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
    return `"${s.replace(/"/g, '""')}"`;
  };
  const header = columns.map(escape).join(',');
  const body = rows.map((r) => columns.map((c) => escape(r[c])).join(',')).join('\n');
  const blob = new Blob([`${header}\n${body}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function DatabaseExplorerPanel() {
  const [dbExplorerEnabled, setDbExplorerEnabled] = useState<boolean | null>(null);
  const [subMode, setSubMode] = useState<'sql' | 'table' | 'diagnostics'>('diagnostics');

  // Tables list
  const [tables, setTables] = useState<TableMeta[]>([]);
  const [tableSearch, setTableSearch] = useState('');
  const [loadingTables, setLoadingTables] = useState(true);

  // Table preview
  const [selectedTable, setSelectedTable] = useState<string | null>(null);
  const [tablePreview, setTablePreview] = useState<TablePreviewResponse | null>(null);
  const [tablePage, setTablePage] = useState(1);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [showSchemaCols, setShowSchemaCols] = useState(false);

  // Read-only SQL Runner
  const [sqlText, setSqlText] = useState(PRESET_QUERIES[0].sql);
  const [runningQuery, setRunningQuery] = useState(false);
  const [queryResult, setQueryResult] = useState<QueryResult | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);

  // Diagnostics
  const [loadingDiag, setLoadingDiag] = useState(false);
  const [diagChecks, setDiagChecks] = useState<DiagnosticCheck[]>([]);
  const [diagCheckedAt, setDiagCheckedAt] = useState<string | null>(null);
  const [expandedDiagKey, setExpandedDiagKey] = useState<string | null>(null);

  const fetchTables = useCallback(async () => {
    try {
      setLoadingTables(true);
      const ovRes = await api.get<{ server: { dbExplorerEnabled?: boolean } }>('/api/monitoring/overview');
      const enabled = ovRes?.server?.dbExplorerEnabled !== false;
      setDbExplorerEnabled(enabled);
      if (!enabled) {
        setSubMode('diagnostics');
        setTables([]);
        return;
      }
      setSubMode('sql');
      const res = await api.get<{ data: TableMeta[] }>('/api/monitoring/db/tables');
      setTables(res.data || []);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load database tables');
    } finally {
      setLoadingTables(false);
    }
  }, []);

  const fetchTablePreview = useCallback(async (tableName: string, pageNum = 1) => {
    try {
      setLoadingPreview(true);
      const res = await api.get<TablePreviewResponse>(
        `/api/monitoring/db/tables/${encodeURIComponent(tableName)}?page=${pageNum}&limit=25`
      );
      setTablePreview(res);
      setSelectedTable(tableName);
      setTablePage(pageNum);
      setSubMode('table');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load table rows');
    } finally {
      setLoadingPreview(false);
    }
  }, []);

  const runSqlQuery = async (sqlToRun?: string) => {
    const activeSql = sqlToRun ?? sqlText;
    if (!activeSql.trim()) return;
    try {
      setRunningQuery(true);
      setQueryError(null);
      const res = await api.post<QueryResult>('/api/monitoring/db/query', { sql: activeSql });
      setQueryResult(res);
    } catch (err: any) {
      setQueryResult(null);
      setQueryError(err?.message || 'SQL execution failed');
    } finally {
      setRunningQuery(false);
    }
  };

  const fetchDiagnostics = useCallback(async () => {
    try {
      setLoadingDiag(true);
      const res = await api.get<{ checkedAt: string; checks: DiagnosticCheck[] }>(
        '/api/monitoring/db/diagnostics'
      );
      setDiagChecks(res.checks || []);
      setDiagCheckedAt(res.checkedAt || null);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to run database diagnostics');
    } finally {
      setLoadingDiag(false);
    }
  }, []);

  useEffect(() => {
    fetchTables();
  }, [fetchTables]);

  useEffect(() => {
    if (subMode === 'diagnostics' && diagChecks.length === 0) {
      fetchDiagnostics();
    }
  }, [subMode, diagChecks.length, fetchDiagnostics]);

  const filteredTables = tables.filter((t) =>
    t.tableName.toLowerCase().includes(tableSearch.trim().toLowerCase())
  );

  return (
    <div className="bg-white rounded-2xl border border-slate-100/80 shadow-[0_2px_16px_-4px_rgba(15,23,42,0.04)] overflow-hidden">
      {/* Header */}
      <div className="p-6 sm:p-8 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-4">
          <div className="h-12 w-12 rounded-xl bg-indigo-950 text-indigo-300 flex items-center justify-center shadow-sm shrink-0">
            <Database className="w-6 h-6" />
          </div>
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-xl font-bold text-slate-900 tracking-tight">
                Live Database Explorer & Read-Only SQL
              </h2>
              <Badge className="bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-semibold gap-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                Read-Only Protected (No Writes / Drops)
              </Badge>
            </div>
            <p className="text-slate-500 text-sm mt-0.5">
              Inspect live MySQL tables, run safe SELECT queries, and verify clinic data integrity in real time.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {dbExplorerEnabled !== false && (
            <>
              <Button
                type="button"
                size="sm"
                variant={subMode === 'sql' ? 'default' : 'outline'}
                onClick={() => setSubMode('sql')}
                className={`text-xs ${subMode === 'sql' ? 'bg-teal-600 hover:bg-teal-700 text-white' : ''}`}
              >
                <Play className="w-3.5 h-3.5 mr-1.5" />
                SQL Console
              </Button>
              <Button
                type="button"
                size="sm"
                variant={subMode === 'table' ? 'default' : 'outline'}
                onClick={() => {
                  if (!selectedTable && tables[0]) {
                    fetchTablePreview(tables[0].tableName, 1);
                  } else {
                    setSubMode('table');
                  }
                }}
                className={`text-xs ${subMode === 'table' ? 'bg-teal-600 hover:bg-teal-700 text-white' : ''}`}
              >
                <Table2 className="w-3.5 h-3.5 mr-1.5" />
                Table Viewer
              </Button>
            </>
          )}
          <Button
            type="button"
            size="sm"
            variant={subMode === 'diagnostics' ? 'default' : 'outline'}
            onClick={() => {
              setSubMode('diagnostics');
              fetchDiagnostics();
            }}
            className={`text-xs ${subMode === 'diagnostics' ? 'bg-teal-600 hover:bg-teal-700 text-white' : ''}`}
          >
            <Stethoscope className="w-3.5 h-3.5 mr-1.5" />
            Data Health Checks
          </Button>
        </div>
      </div>

      {dbExplorerEnabled === false && (
        <div className="px-6 py-3 bg-amber-50/70 border-b border-amber-200 flex items-center gap-2.5 text-xs text-amber-900">
          <Lock className="w-4 h-4 text-amber-600 shrink-0" />
          <span>
            <strong>Production Lock Active:</strong> Raw Table Viewer &amp; SQL Console are disabled in production for security.
            Only 1-Click Data Health Checks are active. To debug temporarily, set{' '}
            <code className="px-1.5 py-0.5 rounded bg-amber-100 font-mono font-semibold">ENABLE_DB_EXPLORER=true</code> in server environment variables.
          </span>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className={`grid grid-cols-1 ${dbExplorerEnabled === false ? '' : 'lg:grid-cols-12'} min-h-[540px]`}>
        {/* Left Sidebar: Tables List */}
        {dbExplorerEnabled !== false && (
        <div className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-slate-200 bg-slate-50/50 flex flex-col">
          <div className="p-3 border-b border-slate-200 flex items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Tables ({tables.length})
            </span>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              onClick={fetchTables}
              className="h-7 w-7 text-slate-500"
              title="Refresh tables"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingTables ? 'animate-spin' : ''}`} />
            </Button>
          </div>
          <div className="p-2.5 border-b border-slate-200">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <Input
                value={tableSearch}
                onChange={(e) => setTableSearch(e.target.value)}
                placeholder="Filter tables..."
                className="pl-8 h-8 text-xs bg-white border-slate-200"
              />
            </div>
          </div>
          <div className="flex-1 overflow-y-auto max-h-[460px] divide-y divide-slate-100">
            {loadingTables ? (
              <div className="p-4 text-xs text-slate-400 text-center">Loading schema...</div>
            ) : filteredTables.length === 0 ? (
              <div className="p-4 text-xs text-slate-400 text-center">No matching tables</div>
            ) : (
              filteredTables.map((t) => {
                const isSelected = selectedTable === t.tableName && subMode === 'table';
                return (
                  <button
                    key={t.tableName}
                    type="button"
                    onClick={() => fetchTablePreview(t.tableName, 1)}
                    className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isSelected ? 'bg-teal-50 text-teal-800' : 'hover:bg-white text-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Table2 className={`w-3.5 h-3.5 shrink-0 ${isSelected ? 'text-teal-600' : 'text-slate-400'}`} />
                      <span className="text-xs font-medium truncate">{t.tableName}</span>
                    </div>
                    <span className="text-[10px] font-mono text-slate-400 shrink-0">
                      ~{t.estimatedRows}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
        )}

        {/* Right Area */}
        <div className={`${dbExplorerEnabled === false ? 'col-span-1' : 'lg:col-span-9'} p-5 sm:p-6 space-y-5 overflow-x-hidden`}>
          {/* MODE 1: SQL CONSOLE */}
          {subMode === 'sql' && (
            <div className="space-y-4">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] font-semibold text-slate-500 mr-1">Quick Queries:</span>
                {PRESET_QUERIES.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => {
                      setSqlText(preset.sql);
                      runSqlQuery(preset.sql);
                    }}
                    className="px-2.5 py-1 rounded-md bg-slate-100 hover:bg-teal-50 hover:text-teal-700 text-slate-700 text-[11px] font-medium border border-slate-200 transition-colors cursor-pointer"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <div className="space-y-2">
                <textarea
                  value={sqlText}
                  onChange={(e) => setSqlText(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      e.preventDefault();
                      runSqlQuery();
                    }
                  }}
                  rows={5}
                  placeholder="Enter a read-only SQL query (SELECT, SHOW, DESCRIBE, EXPLAIN)..."
                  className="w-full rounded-xl border border-slate-300 bg-slate-950 text-emerald-300 font-mono text-xs p-3.5 focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <span className="text-[11px] text-slate-400">
                    Press <kbd className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-600 font-mono">Ctrl + Enter</kbd> to run • Max 200 rows • 5s timeout
                  </span>
                  <div className="flex items-center gap-2">
                    {queryResult && queryResult.rows.length > 0 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => downloadCsv(queryResult.columns, queryResult.rows, 'query_results.csv')}
                        className="text-xs h-8 gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Export CSV
                      </Button>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      disabled={runningQuery || !sqlText.trim()}
                      onClick={() => runSqlQuery()}
                      className="bg-teal-600 hover:bg-teal-700 text-white text-xs h-8 px-4 gap-1.5"
                    >
                      <Play className="w-3.5 h-3.5" />
                      {runningQuery ? 'Running...' : 'Run Query'}
                    </Button>
                  </div>
                </div>
              </div>

              {queryError && (
                <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div className="font-mono break-words">{queryError}</div>
                </div>
              )}

              {queryResult && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span>
                      Returned <strong className="text-slate-800">{queryResult.rowCount}</strong> row(s) in{' '}
                      <strong className="text-slate-800">{queryResult.durationMs} ms</strong>
                      {queryResult.truncated ? ' (capped at 200 rows)' : ''}
                    </span>
                  </div>
                  <div className="border border-slate-200 rounded-xl overflow-hidden">
                    <div className="overflow-x-auto max-h-[380px]">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                          <tr>
                            {queryResult.columns.map((col) => (
                              <th key={col} className="py-2.5 px-3 font-semibold whitespace-nowrap">
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 bg-white">
                          {queryResult.rows.length === 0 ? (
                            <tr>
                              <td
                                colSpan={Math.max(1, queryResult.columns.length)}
                                className="py-8 text-center text-slate-400"
                              >
                                Query executed successfully (0 rows returned).
                              </td>
                            </tr>
                          ) : (
                            queryResult.rows.map((row, idx) => (
                              <tr key={idx} className="hover:bg-slate-50/70">
                                {queryResult.columns.map((col) => (
                                  <td
                                    key={col}
                                    className="py-2 px-3 font-mono text-[11px] text-slate-700 max-w-[260px] truncate"
                                    title={formatCellValue(row[col])}
                                  >
                                    {row[col] === null ? (
                                      <span className="text-slate-300 italic">NULL</span>
                                    ) : (
                                      formatCellValue(row[col])
                                    )}
                                  </td>
                                ))}
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* MODE 2: TABLE PREVIEW */}
          {subMode === 'table' && (
            <div className="space-y-4">
              {loadingPreview && !tablePreview ? (
                <div className="py-16 text-center text-xs text-slate-400">Loading table rows...</div>
              ) : tablePreview ? (
                <>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-bold text-slate-900 font-mono">
                          {tablePreview.tableName}
                        </h3>
                        <Badge variant="outline" className="text-[11px]">
                          {tablePreview.total} total rows
                        </Badge>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setShowSchemaCols((v) => !v)}
                        className="text-xs h-8 gap-1.5"
                      >
                        <Columns3 className="w-3.5 h-3.5" />
                        {showSchemaCols ? 'Show Rows' : `Columns (${tablePreview.schemaColumns.length})`}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          const q = `SELECT * FROM \`${tablePreview.tableName}\` LIMIT 50`;
                          setSqlText(q);
                          setSubMode('sql');
                          runSqlQuery(q);
                        }}
                        className="text-xs h-8 gap-1.5"
                      >
                        <Play className="w-3.5 h-3.5 text-teal-600" />
                        Query in SQL Console
                      </Button>
                    </div>
                  </div>

                  {showSchemaCols ? (
                    <div className="border border-slate-200 rounded-xl overflow-hidden">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                          <tr>
                            <th className="py-2.5 px-3 font-semibold">Column</th>
                            <th className="py-2.5 px-3 font-semibold">Type</th>
                            <th className="py-2.5 px-3 font-semibold">Nullable</th>
                            <th className="py-2.5 px-3 font-semibold">Key</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {tablePreview.schemaColumns.map((col) => (
                            <tr key={col.name}>
                              <td className="py-2 px-3 font-mono font-semibold text-slate-800">{col.name}</td>
                              <td className="py-2 px-3 font-mono text-slate-600">{col.type}</td>
                              <td className="py-2 px-3">{col.nullable ? 'YES' : 'NO'}</td>
                              <td className="py-2 px-3 font-mono text-indigo-600">{col.key || '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <>
                      <div className="border border-slate-200 rounded-xl overflow-hidden">
                        <div className="overflow-x-auto max-h-[420px]">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                              <tr>
                                {tablePreview.columns.map((col) => (
                                  <th key={col} className="py-2.5 px-3 font-semibold whitespace-nowrap">
                                    {col}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 bg-white">
                              {tablePreview.rows.length === 0 ? (
                                <tr>
                                  <td
                                    colSpan={Math.max(1, tablePreview.columns.length)}
                                    className="py-8 text-center text-slate-400"
                                  >
                                    Table is currently empty.
                                  </td>
                                </tr>
                              ) : (
                                tablePreview.rows.map((row, idx) => (
                                  <tr key={idx} className="hover:bg-slate-50/70">
                                    {tablePreview.columns.map((col) => (
                                      <td
                                        key={col}
                                        className="py-2 px-3 font-mono text-[11px] text-slate-700 max-w-[240px] truncate"
                                        title={formatCellValue(row[col])}
                                      >
                                        {row[col] === null ? (
                                          <span className="text-slate-300 italic">NULL</span>
                                        ) : (
                                          formatCellValue(row[col])
                                        )}
                                      </td>
                                    ))}
                                  </tr>
                                ))
                              )}
                            </tbody>
                          </table>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-xs text-slate-500">
                        <span>
                          Page {tablePreview.page} of {tablePreview.totalPages} ({tablePreview.total} rows)
                        </span>
                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={tablePage <= 1 || loadingPreview}
                            onClick={() => fetchTablePreview(tablePreview.tableName, tablePage - 1)}
                            className="h-7 px-2 text-xs"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                            Prev
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={tablePage >= tablePreview.totalPages || loadingPreview}
                            onClick={() => fetchTablePreview(tablePreview.tableName, tablePage + 1)}
                            className="h-7 px-2 text-xs"
                          >
                            Next
                            <ChevronRight className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      </div>
                    </>
                  )}
                </>
              ) : (
                <div className="py-16 text-center text-xs text-slate-400">
                  Select a table from the left panel to inspect its schema and rows.
                </div>
              )}
            </div>
          )}

          {/* MODE 3: DATA HEALTH DIAGNOSTICS */}
          {subMode === 'diagnostics' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900">1-Click Clinic Data Integrity Checks</h3>
                  <p className="text-xs text-slate-500">
                    {diagCheckedAt
                      ? `Last checked: ${formatDateTimeDMY(diagCheckedAt)}`
                      : 'Running checks across appointments, visits, stock ledger, labs, and notifications.'}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={loadingDiag}
                  onClick={fetchDiagnostics}
                  className="text-xs h-8 gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingDiag ? 'animate-spin' : ''}`} />
                  Re-run Checks
                </Button>
              </div>

              {loadingDiag && diagChecks.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-400">Running diagnostics...</div>
              ) : (
                <div className="space-y-3">
                  {diagChecks.map((check) => {
                    const isExpanded = expandedDiagKey === check.key;
                    const badgeClass =
                      check.severity === 'critical'
                        ? 'bg-rose-100 text-rose-800 border-rose-200'
                        : check.severity === 'warning'
                        ? 'bg-amber-100 text-amber-800 border-amber-200'
                        : check.severity === 'info'
                        ? 'bg-sky-100 text-sky-800 border-sky-200'
                        : 'bg-emerald-100 text-emerald-800 border-emerald-200';

                    return (
                      <div key={check.key} className="border border-slate-200 rounded-xl overflow-hidden">
                        <div
                          onClick={() => setExpandedDiagKey(isExpanded ? null : check.key)}
                          className="p-4 bg-slate-50/60 hover:bg-slate-50 flex items-center justify-between gap-3 cursor-pointer"
                        >
                          <div className="flex items-start gap-3">
                            {check.severity === 'ok' ? (
                              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
                            ) : check.severity === 'info' ? (
                              <Info className="w-5 h-5 text-sky-600 shrink-0 mt-0.5" />
                            ) : (
                              <AlertTriangle
                                className={`w-5 h-5 shrink-0 mt-0.5 ${
                                  check.severity === 'critical' ? 'text-rose-600' : 'text-amber-600'
                                }`}
                              />
                            )}
                            <div>
                              <div className="text-sm font-semibold text-slate-900">{check.title}</div>
                              <div className="text-xs text-slate-500 mt-0.5">{check.description}</div>
                            </div>
                          </div>

                          <Badge className={`text-xs border shrink-0 ${badgeClass}`}>
                            {check.count} {check.count === 1 ? 'record' : 'records'}
                          </Badge>
                        </div>

                        {isExpanded && check.rows.length > 0 && (
                          <div className="border-t border-slate-200 overflow-x-auto max-h-60 bg-white">
                            <table className="w-full text-left text-xs">
                              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                                <tr>
                                  {check.columns.map((c) => (
                                    <th key={c} className="py-2 px-3 font-semibold whitespace-nowrap">
                                      {c}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-100">
                                {check.rows.map((r, i) => (
                                  <tr key={i}>
                                    {check.columns.map((c) => (
                                      <td
                                        key={c}
                                        className="py-2 px-3 font-mono text-[11px] text-slate-700 max-w-[220px] truncate"
                                        title={formatCellValue(r[c])}
                                      >
                                        {formatCellValue(r[c])}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
