import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { Activity, Database } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { SystemMonitorPanel } from '../components/settings/SystemMonitorPanel';
import { DatabaseExplorerPanel } from '../components/settings/DatabaseExplorerPanel';

export function SystemMonitorPage() {
  const { currentUser } = useAuth();
  const [activeTab, setActiveTab] = useState<'errors' | 'database'>('errors');

  if (currentUser?.role !== 'Head Doctor') {
    return <Navigate to="/unauthorized" replace />;
  }

  return (
    <div className="h-full flex flex-col gap-6 max-w-[1400px] mx-auto pb-12">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 tracking-tight">System Monitor</h1>
          <p className="text-slate-500 text-sm mt-1">
            Private clinic server health, failed API/UI diagnostics, and live MySQL explorer (Head Doctor only).
          </p>
        </div>

        <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setActiveTab('errors')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
              activeTab === 'errors'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Activity className="w-3.5 h-3.5 text-teal-600" />
            Health & Error Logs
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('database')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${
              activeTab === 'database'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Database className="w-3.5 h-3.5 text-indigo-600" />
            Database Explorer & SQL
          </button>
        </div>
      </div>

      {activeTab === 'errors' ? <SystemMonitorPanel /> : <DatabaseExplorerPanel />}
    </div>
  );
}
