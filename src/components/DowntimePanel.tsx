import { WifiOff } from 'lucide-react'
import type { DowntimeSummary } from '../../shared/downtime'
import { isMultiDayRange, type RangeKey } from '../../shared/types'
import { formatDuration } from '../lib/format'

// Range-scoped downtime headline: how long the link was actually offline, and
// how much of that was heat. Numbers come from shared/downtime.ts over the
// same events the chart markers use.
export function DowntimePanel({ downtime, range }: { downtime: DowntimeSummary; range: RangeKey }): React.JSX.Element {
  const hasOffline = downtime.offlineSeconds > 0
  const hasAnything = hasOffline || downtime.throttledSeconds > 0
  const thermalShare = hasOffline ? downtime.thermalOfflineSeconds / downtime.offlineSeconds : 0
  const multiDay = isMultiDayRange(range)

  return (
    <section className="panel downtime-panel">
      <div className="panel-header">
        <div>
          <div className="section-title"><WifiOff size={16} /> Downtime</div>
          <div className="section-subtitle">Offline and heat-throttled time in the selected range, attributed by cause</div>
        </div>
        {hasOffline && (
          <div className="downtime-headline">
            {formatDuration(downtime.offlineSeconds)} offline · {formatDuration(downtime.thermalOfflineSeconds)} thermal
          </div>
        )}
      </div>
      {hasAnything ? (
        <>
          <div className="downtime-grid">
            <DowntimeStat
              label="Offline total"
              value={formatDuration(downtime.offlineSeconds)}
              detail={
                hasOffline
                  ? `${downtime.outageCount} outage${downtime.outageCount === 1 ? '' : 's'} · longest ${formatDuration(downtime.longestOutageSeconds)}`
                  : 'No outages in this range'
              }
            />
            <DowntimeStat
              label="Thermal"
              value={formatDuration(downtime.thermalOfflineSeconds)}
              detail={hasOffline ? `${Math.round(thermalShare * 100)}% of offline time` : 'Confirmed heat shutdowns'}
              tone="thermal"
            />
            <DowntimeStat
              label="Other causes"
              value={formatDuration(downtime.otherOfflineSeconds)}
              detail="Unreachable, not heat-linked"
              tone="other"
            />
            <DowntimeStat
              label="Throttled by heat"
              value={formatDuration(downtime.throttledSeconds)}
              detail="Link up, performance reduced"
              tone="throttle"
            />
            {multiDay && downtime.worstDay && (
              <DowntimeStat
                label="Worst day"
                value={formatWorstDay(downtime.worstDay.day)}
                detail={`${formatDuration(downtime.worstDay.offlineSeconds)} offline`}
              />
            )}
          </div>
          {hasOffline && (
            <div
              className="downtime-bar"
              role="img"
              aria-label={`${Math.round(thermalShare * 100)}% of offline time was thermal`}
              title={`Thermal ${formatDuration(downtime.thermalOfflineSeconds)} · Other ${formatDuration(downtime.otherOfflineSeconds)}`}
            >
              <i className="thermal" style={{ width: `${thermalShare * 100}%` }} />
            </div>
          )}
        </>
      ) : (
        <p className="downtime-empty">No offline or heat-throttled time recorded in the last {range}.</p>
      )}
    </section>
  )
}

function DowntimeStat({
  label,
  value,
  detail,
  tone
}: {
  label: string
  value: string
  detail: string
  tone?: 'thermal' | 'other' | 'throttle'
}): React.JSX.Element {
  return (
    <div className={`downtime-stat ${tone ?? ''}`}>
      <small>{label}</small>
      <strong>{value}</strong>
      <span>{detail}</span>
    </div>
  )
}

function formatWorstDay(day: string): string {
  const parsed = new Date(`${day}T12:00:00`)
  return Number.isNaN(parsed.getTime())
    ? day
    : new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(parsed)
}
