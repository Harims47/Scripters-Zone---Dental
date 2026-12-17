import { useState } from 'react'
import { Calendar, Layers } from 'lucide-react'
import type { PatientHistoryData, TreatmentPlanItem } from '../../types/domain'
import { parseTeeth, formatTeethLabel } from '../../lib/toothMetadata'
import { formatDateDMY } from '../../lib/dateFormat'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'

interface TreatmentProgressScheduleProps {
  planItems: TreatmentPlanItem[]
  upcomingAppointments?: PatientHistoryData['upcomingAppointments']
  compact?: boolean
}

function formatShortDate(raw?: string | null) {
  const formatted = formatDateDMY(raw, '')
  return formatted || null
}

export function TreatmentProgressSchedule({
  planItems,
  upcomingAppointments = [],
  compact = false
}: TreatmentProgressScheduleProps) {
  const [expandedPlanItems, setExpandedPlanItems] = useState<Record<string, boolean>>({})

  if (planItems.length === 0 && upcomingAppointments.length === 0) {
    return null
  }

  const treatmentProgress = planItems.reduce(
    (acc, item) => {
      const sessions = item.sessions || []
      const total = Math.max(item.totalSittings || 1, sessions.length)
      const done = sessions.length > 0
        ? sessions.filter(s => s.status === 'Completed').length
        : (item.status === 'Completed' ? total : 0)
      acc.totalSittings += total
      acc.completedSittings += Math.min(done, total)
      return acc
    },
    { totalSittings: 0, completedSittings: 0 }
  )

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
      <div className={`bg-slate-50/80 ${compact ? 'px-4 py-3' : 'px-5 py-3.5'} border-b border-slate-200 flex flex-wrap items-center justify-between gap-2`}>
        <div className="flex items-center gap-2">
          <Layers className="w-4 h-4 text-teal-600 shrink-0" />
          <h3 className={`${compact ? 'text-xs' : 'text-sm'} font-bold text-slate-800 uppercase tracking-wider`}>
            Treatment Progress & Upcoming Schedule
          </h3>
        </div>
        {treatmentProgress.totalSittings > 0 && (
          <div className="flex items-center gap-1.5 text-xs flex-wrap">
            <Badge className="bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold">
              {treatmentProgress.completedSittings} / {treatmentProgress.totalSittings} Sittings Completed
            </Badge>
            <Badge className="bg-amber-50 text-amber-700 border border-amber-200 font-semibold">
              {Math.max(0, treatmentProgress.totalSittings - treatmentProgress.completedSittings)} Remaining
            </Badge>
          </div>
        )}
      </div>

      <div className={`${compact ? 'p-3.5' : 'p-4 sm:p-5'} space-y-3`}>
        {planItems.map(item => {
          const sessions = [...(item.sessions || [])].sort((a, b) => a.sittingNumber - b.sittingNumber)
          const totalSittings = Math.max(item.totalSittings || 1, sessions.length)
          const completedCount = sessions.length > 0
            ? sessions.filter(s => s.status === 'Completed').length
            : (item.status === 'Completed' ? totalSittings : 0)
          const pendingSessions = sessions.filter(s => s.status !== 'Completed' && s.status !== 'Cancelled')
          const lastCompleted = [...sessions].reverse().find(s => s.status === 'Completed')
          const inheritedNextDate = formatShortDate(lastCompleted?.nextSittingDate)
          const nextSitting = pendingSessions[0] || null
          const nextSittingDateLabel = nextSitting
            ? (formatShortDate(nextSitting.plannedDate || nextSitting.nextSittingDate) || inheritedNextDate)
            : null
          const progressPct = totalSittings > 0 ? Math.min(100, Math.round((completedCount / totalSittings) * 100)) : 0
          const teeth = parseTeeth(item)
          const teethLabel = formatTeethLabel(item)
          const isExpanded = !!expandedPlanItems[item.id]

          return (
            <div key={item.id} className="rounded-xl border border-slate-200 bg-slate-50/40 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    {teeth.length > 0 && (
                      <span className="text-[11px] bg-sky-100 text-sky-800 font-bold px-2 py-0.5 rounded">
                        {teethLabel}
                      </span>
                    )}
                    <span className="font-bold text-sm text-slate-900">
                      {item.catalogItem?.name || 'Clinical Treatment'}
                      {item.catalogItem?.variant ? ` (${item.catalogItem.variant})` : ''}
                    </span>
                    <Badge className={`text-[10px] ${
                      item.status === 'Completed'
                        ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                        : item.status === 'In Progress'
                          ? 'bg-amber-100 text-amber-800 border-amber-200'
                          : 'bg-slate-100 text-slate-700 border-slate-200'
                    }`}>
                      {item.status}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
                    <span className="font-semibold text-teal-700">
                      {completedCount} of {totalSittings} Sitting{totalSittings > 1 ? 's' : ''} Completed ({progressPct}%)
                    </span>
                    {nextSitting ? (
                      <span className="flex items-center gap-1 text-slate-700 flex-wrap">
                        <Calendar className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        Next: <strong>Sitting {nextSitting.sittingNumber} of {totalSittings}</strong> —{' '}
                        <span className={nextSittingDateLabel ? 'font-semibold text-slate-900' : 'text-slate-500 italic'}>
                          {nextSittingDateLabel || 'Date not fixed'}
                        </span>
                        {nextSitting.doctor?.name ? ` • ${nextSitting.doctor.name}` : ''}
                      </span>
                    ) : (
                      <span className="text-emerald-700 font-medium">All planned sittings completed</span>
                    )}
                  </div>
                </div>

                {sessions.length > 1 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setExpandedPlanItems(prev => ({ ...prev, [item.id]: !prev[item.id] }))}
                    className="h-7 text-[11px] px-2.5 bg-white shrink-0"
                  >
                    {isExpanded ? 'Hide Sittings' : `View All ${sessions.length} Sittings`}
                  </Button>
                )}
              </div>

              <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${progressPct === 100 ? 'bg-emerald-500' : 'bg-teal-600'}`}
                  style={{ width: `${progressPct}%` }}
                />
              </div>

              {isExpanded && sessions.length > 0 && (
                <div className={compact ? 'grid grid-cols-1 gap-2 pt-1.5' : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1.5'}>
                  {sessions.map(s => {
                    const isFirstPending = pendingSessions[0]?.id === s.id
                    const sDate = s.status === 'Completed'
                      ? formatShortDate(s.actualDate || s.plannedDate)
                      : (formatShortDate(s.plannedDate || s.nextSittingDate) || (isFirstPending ? inheritedNextDate : null))
                    const sittingDisplayStatus =
                      s.status === 'Completed'
                        ? 'Completed'
                        : (sDate ? 'Scheduled' : 'Planned')
                    const cleanStage = s.stage && s.stage.trim().toLowerCase() !== `sitting ${s.sittingNumber}` && s.stage.trim().toLowerCase() !== 'primary session'
                      ? s.stage.trim()
                      : null
                    return (
                      <div
                        key={s.id}
                        className={`p-2 rounded-lg border text-[11px] flex items-center justify-between gap-2 ${
                          sittingDisplayStatus === 'Completed'
                            ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                            : sittingDisplayStatus === 'Scheduled'
                              ? 'bg-sky-50/50 border-sky-200 text-slate-800'
                              : 'bg-white border-slate-200 text-slate-700'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="font-bold truncate">
                            Sitting {s.sittingNumber} of {totalSittings}{cleanStage ? ` • ${cleanStage}` : ''}
                          </div>
                          <div className={`text-[10px] truncate ${sDate ? 'text-slate-600 font-medium' : 'text-slate-400 italic'}`}>
                            {sDate || 'Date not fixed'}
                            {s.doctor?.name ? ` • ${s.doctor.name}` : ''}
                          </div>
                        </div>
                        <Badge
                          className={`text-[9px] shrink-0 ${
                            sittingDisplayStatus === 'Completed'
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                              : sittingDisplayStatus === 'Scheduled'
                                ? 'bg-sky-100 text-sky-800 border-sky-200'
                                : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}
                        >
                          {sittingDisplayStatus}
                        </Badge>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )
        })}

        {upcomingAppointments.length > 0 && (
          <div className="pt-1 space-y-2">
            <div className="text-xs font-bold text-slate-600 uppercase tracking-wide">
              Upcoming Booked Appointments ({upcomingAppointments.length})
            </div>
            <div className={compact ? 'grid grid-cols-1 gap-2' : 'grid grid-cols-1 sm:grid-cols-2 gap-2'}>
              {upcomingAppointments.map(appt => (
                <div key={appt.id} className="p-3 rounded-xl border border-indigo-200/70 bg-indigo-50/40 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">{appt.type || 'Consultation'}</div>
                    <div className="text-slate-600 mt-0.5">
                      {formatShortDate(appt.date) || appt.date || 'Date not fixed'}
                      {appt.time ? ` • ${appt.time}` : ''}
                      {appt.doctor?.name ? ` • ${appt.doctor.name}` : ''}
                    </div>
                  </div>
                  <Badge className="bg-indigo-100 text-indigo-800 border-indigo-200 text-[10px] shrink-0">
                    {appt.status === 'Completed'
                      ? 'Completed'
                      : ((formatShortDate(appt.date) || appt.date) ? 'Scheduled' : 'Planned')}
                  </Badge>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
