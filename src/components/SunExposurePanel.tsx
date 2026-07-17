import { Sun } from 'lucide-react'
import type { SunExposure } from '../../shared/sun'

// Sun & heat risk: live solar position vs the dish face, today's direct-sun
// window, and the recent thermal history that makes those two matter. All
// numbers come from shared/sun.ts in the main process.
export function SunExposurePanel({ exposure }: { exposure: SunExposure }): React.JSX.Element {
  const riskLabel = exposure.riskLevel === 'high' ? 'HIGH RISK' : exposure.riskLevel === 'watch' ? 'WATCH' : 'NO RISK'
  return (
    <section className="panel sun-panel">
      <div className="panel-header">
        <div>
          <div className="section-title"><Sun size={16} /> Sun &amp; heat risk</div>
          <div className="section-subtitle">Solar position against the dish face, and what heat history says it means</div>
        </div>
        <div className={`risk-chip ${exposure.riskLevel}`} title={exposure.riskReason}>{riskLabel}</div>
      </div>
      {exposure.observer === null ? (
        <p className="downtime-empty">{exposure.error}</p>
      ) : (
        <>
          <div className="downtime-grid">
            <div className="downtime-stat">
              <small>Sun now</small>
              <strong>{exposure.sunUpNow ? `${exposure.sunElevationDeg}°` : 'Down'}</strong>
              <span>
                {exposure.sunUpNow
                  ? `Elevation · azimuth ${exposure.sunAzimuthDeg}°`
                  : 'Below the horizon'}
              </span>
            </div>
            <div className={`downtime-stat ${exposure.inDirectSunNow ? 'throttle' : ''}`}>
              <small>Direct sun today</small>
              <strong>{formatWindow(exposure.directSunWindow)}</strong>
              <span>
                {exposure.directSunWindow
                  ? `Peak load ~${formatTime(exposure.peakLoadAt)}${exposure.inDirectSunNow ? ' · on the face now' : ''}`
                  : 'No strong load expected on the face'}
              </span>
            </div>
            <div className={`downtime-stat ${exposure.pattern.daysWithThermal >= 3 ? 'thermal' : ''}`}>
              <small>Heat history</small>
              <strong>
                {exposure.pattern.daysWithThermal} / {exposure.pattern.lookbackDays} days
              </strong>
              <span>
                {exposure.pattern.typicalOnset
                  ? `Typical onset ${formatMinutes(exposure.pattern.typicalOnset.earliestMinutes)}–${formatMinutes(exposure.pattern.typicalOnset.latestMinutes)}`
                  : 'No thermal events in the lookback'}
              </span>
            </div>
            <div className="downtime-stat">
              <small>Model basis</small>
              <strong>{exposure.usingOrientation ? 'Boresight' : 'Face-up'}</strong>
              <span>
                {exposure.usingOrientation
                  ? 'Dish-reported orientation'
                  : 'No orientation in telemetry · elevation estimate'}
              </span>
            </div>
          </div>
          <p className="sun-reason">{exposure.riskReason}</p>
        </>
      )}
    </section>
  )
}

function formatWindow(window: { start: string; end: string } | null): string {
  if (!window) return 'None'
  return `${formatTime(window.start)} – ${formatTime(window.end)}`
}

function formatTime(timestamp: string | null): string {
  if (!timestamp) return '—'
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(timestamp))
}

function formatMinutes(minutesOfDay: number): string {
  const date = new Date()
  date.setHours(Math.floor(minutesOfDay / 60), minutesOfDay % 60, 0, 0)
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date)
}
