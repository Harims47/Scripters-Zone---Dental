import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { CalendarClock, Calendar, Phone, Stethoscope, ArrowRight } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogFooter, DialogDescription } from '../ui/dialog';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../lib/api';
import { formatDateDMY } from '../../lib/dateFormat';

export interface SpecialtyAppointmentAlertItem {
  id: string;
  source: 'DIRECT_BOOKING' | 'CLINICAL_SITTING';
  specialtyType: 'ORTHO' | 'RCT';
  patientId: string;
  patientName: string;
  patientPhone: string;
  doctorName: string;
  date: string;
  time: string;
  procedureName: string;
  procedureCategory?: string | null;
  sittingInfo: string | null;
  daysAhead?: number;
  status: string;
}

const ONE_HOUR_MS = 60 * 60 * 1000;

function formatRelativeDayLabel(daysAhead?: number): string {
  if (daysAhead === undefined || daysAhead <= 0) return 'Today';
  if (daysAhead === 1) return 'Tomorrow';
  return `In ${daysAhead} days`;
}

export function OrthoRctAppointmentAlertModal() {
  const { isAuthenticated } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [alerts, setAlerts] = useState<SpecialtyAppointmentAlertItem[]>([]);
  const [alertDate, setAlertDate] = useState<string>(() => new Date().toLocaleDateString('en-CA'));
  const [alertEndDate, setAlertEndDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return d.toLocaleDateString('en-CA');
  });
  const [isOpen, setIsOpen] = useState<boolean>(false);

  const lastCheckTimeRef = useRef<number>(0);

  const checkTodayAlerts = useCallback(async (force = false) => {
    if (!isAuthenticated) return;
    const now = Date.now();
    if (!force && now - lastCheckTimeRef.current < 30000) return;
    lastCheckTimeRef.current = now;

    try {
      const res = await api.get<{ date?: string; endDate?: string; data: SpecialtyAppointmentAlertItem[] }>(
        '/api/appointments/today-specialty-alerts?days=7'
      );
      const todayKey = res.date || new Date().toLocaleDateString('en-CA');
      const endKey = res.endDate || todayKey;
      const allItems = res.data || [];

      const activeUnaddressed = import.meta.env.DEV
        ? allItems
        : allItems.filter((item) => {
          const dismissedKey = `dc_ortho_rct_appt_dismissed_${todayKey}_${item.date}_${item.id}`;
          const lastDismissedStr = localStorage.getItem(dismissedKey);
          if (lastDismissedStr) {
            const lastDismissedTime = parseInt(lastDismissedStr, 10);
            if (!isNaN(lastDismissedTime) && now - lastDismissedTime < ONE_HOUR_MS) {
              return false;
            }
          }
          return true;
        });

      setAlertDate(todayKey);
      setAlertEndDate(endKey);
      if (activeUnaddressed.length > 0) {
        setAlerts(activeUnaddressed);
        setIsOpen(true);
      } else {
        setAlerts([]);
        setIsOpen(false);
      }
    } catch {
      // Silently ignore role/network errors during background poll
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (!isAuthenticated) {
      setAlerts([]);
      setIsOpen(false);
      return;
    }

    // Small delay on initial login so LowStockAlertModal opens first if both exist
    const initTimer = setTimeout(() => {
      void checkTodayAlerts(true);
    }, 600);
    const interval = setInterval(() => void checkTodayAlerts(), 120000);

    return () => {
      clearTimeout(initTimer);
      clearInterval(interval);
    };
  }, [isAuthenticated, checkTodayAlerts]);

  const isOnAppointments = location.pathname.startsWith('/appointments');

  // Avoid stacking directly on top of another open modal (e.g., LowStockAlertModal)
  const [hasOtherDialogOpen, setHasOtherDialogOpen] = useState(false);
  useEffect(() => {
    if (!isOpen || alerts.length === 0 || isOnAppointments) return;
    const syncOtherDialog = () => {
      const otherOpen = Boolean(document.querySelector('[data-ortho-rct-modal="true"]') === null && document.querySelector('[role="dialog"]'));
      setHasOtherDialogOpen(otherOpen);
    };
    syncOtherDialog();
    const timer = setInterval(syncOtherDialog, 500);
    return () => clearInterval(timer);
  }, [isOpen, alerts.length, isOnAppointments]);

  if (!isOpen || alerts.length === 0 || isOnAppointments || hasOtherDialogOpen) {
    return null;
  }

  const dismissCurrentAlerts = () => {
    if (!import.meta.env.DEV) {
      const nowStr = Date.now().toString();
      alerts.forEach((item) => {
        localStorage.setItem(`dc_ortho_rct_appt_dismissed_${alertDate}_${item.date}_${item.id}`, nowStr);
      });
    }
    setAlerts([]);
    setIsOpen(false);
  };

  const handleViewAppointments = () => {
    dismissCurrentAlerts();
    navigate('/appointments?date=next-7-days');
  };

  const orthoCount = alerts.filter((a) => a.specialtyType === 'ORTHO').length;
  const rctCount = alerts.filter((a) => a.specialtyType === 'RCT').length;
  const formattedToday = formatDateDMY(alertDate);
  const formattedEndDate = formatDateDMY(alertEndDate);

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) dismissCurrentAlerts(); }}>
      <DialogContent
        data-ortho-rct-modal="true"
        className="sm:max-w-[560px] p-0 sm:p-0 gap-0 flex flex-col overflow-hidden border border-indigo-200 shadow-2xl rounded-2xl bg-white"
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-indigo-600 to-teal-600 px-5 py-3.5 text-white flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-1.5 bg-white/20 rounded-lg backdrop-blur-xs">
              <CalendarClock className="w-4 h-4 text-white" />
            </div>
            <div>
              <DialogTitle className="text-white text-base font-bold tracking-tight">
                Upcoming Ortho &amp; RCT Appointments
              </DialogTitle>
              <DialogDescription className="text-indigo-100 text-[11px] font-medium">
                7-Day Advance Reminder ({formattedToday} to {formattedEndDate})
              </DialogDescription>
            </div>
          </div>
          <Badge className="bg-white/20 hover:bg-white/20 text-white border-white/30 text-xs font-semibold px-2.5 py-0.5 mr-6">
            {alerts.length} {alerts.length === 1 ? 'Appointment' : 'Appointments'}
          </Badge>
        </div>

        {/* Summary Banner */}
        <div className="px-5 pt-4 pb-2 flex items-center justify-between gap-2 flex-wrap border-b border-slate-100 bg-slate-50/70">
          <div className="flex items-center gap-2 text-xs text-slate-700 font-medium">
            <Calendar className="w-3.5 h-3.5 text-indigo-600" />
            <span>
              Today: <strong className="text-slate-900">{formattedToday}</strong>
              <span className="text-slate-400 mx-1.5">•</span>
              Window up to <strong className="text-indigo-700">{formattedEndDate}</strong>
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {orthoCount > 0 && (
              <Badge className="bg-indigo-100 text-indigo-800 border border-indigo-200 text-[11px] font-semibold">
                Ortho: {orthoCount}
              </Badge>
            )}
            {rctCount > 0 && (
              <Badge className="bg-teal-100 text-teal-800 border border-teal-200 text-[11px] font-semibold">
                RCT: {rctCount}
              </Badge>
            )}
          </div>
        </div>

        {/* Patient Appointment List */}
        <div className="p-4 sm:p-5 space-y-2.5 max-h-[340px] overflow-y-auto bg-white">
          {alerts.map((item) => {
            const daysAhead = item.daysAhead ?? 0;
            const dayTag = formatRelativeDayLabel(daysAhead);
            return (
              <div
                key={`${item.source}-${item.id}`}
                className="p-3.5 rounded-xl border border-slate-200/90 bg-slate-50/50 hover:bg-slate-50 transition-colors flex flex-col gap-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-slate-900 text-sm truncate">
                        {item.patientName}
                      </span>
                      <Badge
                        className={
                          item.specialtyType === 'ORTHO'
                            ? 'bg-indigo-100 text-indigo-800 border border-indigo-200 text-[10px] font-bold px-2 py-0'
                            : 'bg-teal-100 text-teal-800 border border-teal-200 text-[10px] font-bold px-2 py-0'
                        }
                      >
                        {item.specialtyType === 'ORTHO' ? 'Ortho' : 'RCT'}
                      </Badge>
                    </div>
                    <div className="flex items-center gap-3 text-[11px] text-slate-500 mt-0.5 flex-wrap">
                      {item.patientPhone && item.patientPhone !== '-' && (
                        <span className="inline-flex items-center gap-1 font-medium">
                          <Phone className="w-3 h-3 text-slate-400" />
                          {item.patientPhone}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1">
                        <Stethoscope className="w-3 h-3 text-slate-400" />
                        {item.doctorName}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                    <Badge
                      className={
                        daysAhead === 0
                          ? 'bg-rose-100 text-rose-800 border border-rose-200 text-[10px] font-bold'
                          : daysAhead <= 2
                            ? 'bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-bold'
                            : 'bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-semibold'
                      }
                    >
                      {formatDateDMY(item.date)} • {dayTag}
                    </Badge>
                    <Badge
                      variant="outline"
                      className={
                        item.status === 'In Progress'
                          ? 'bg-amber-50 text-amber-800 border-amber-200 text-[10px] font-semibold'
                          : 'bg-sky-50 text-sky-800 border-sky-200 text-[10px] font-semibold'
                      }
                    >
                      {item.status}
                    </Badge>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 text-xs">
                  <div className="font-semibold text-slate-700 truncate">
                    {item.procedureName}
                    {item.sittingInfo && (
                      <span className="ml-1.5 font-medium text-indigo-700">({item.sittingInfo})</span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer Actions */}
        <DialogFooter className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex flex-row items-center justify-between gap-2 shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={dismissCurrentAlerts}
            className="text-slate-600 hover:bg-slate-100 text-xs font-medium h-9"
          >
            Remind in 1 hr
          </Button>
          <Button
            onClick={handleViewAppointments}
            className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm flex items-center gap-1.5 h-9 px-4"
          >
            View Next 7 Days Appointments
            <ArrowRight className="w-3.5 h-3.5" />
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
