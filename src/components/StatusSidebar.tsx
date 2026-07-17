import { useState } from 'react'
import {
  Activity,
  CloudOff,
  Gauge,
  MapPin,
  Orbit,
  PlugZap,
  Radio,
  Thermometer,
  Timer,
  Zap
} from 'lucide-react'
import type { HealthScoreBreakdown } from '../../shared/score'
import type { DishLocation, Settings, StoredSample } from '../../shared/types'
import { formatDuration, formatNumber } from '../lib/format'
import type { MetricId } from '../lib/explainers'
import { MetricExplainerModal } from './ExplainerModal'

export function StatusSidebar({
  sample,
  dishLocation,
  dishLocationError,
  health,
  settings
}: {
  sample: StoredSample | null
  dishLocation: DishLocation | null
  dishLocationError: string | null
  health: HealthScoreBreakdown | null
  settings: Settings | null
}): React.JSX.Element {
  const [openMetric, setOpenMetric] = useState<MetricId | null>(null)
  const [breakdownOpen, setBreakdownOpen] = useState(false)
  const score = health?.score ?? 0
  const penalties = health?.penalties ?? []
  const thermalLabels = ['Nominal', 'Warning', 'Throttled', 'Shutdown']
  const thermal = sample ? thermalLabels[sample.thermal_state] : 'Unknown'
  const aboveLatencyThreshold =
    settings !== null && sample?.latency_ms != null && sample.latency_ms > settings.latencyThresholdMs
  return (
    <aside className="sidebar">
      <div className="health-card">
        <button
          className="health-toggle"
          onClick={() => setBreakdownOpen((open) => !open)}
          aria-expanded={breakdownOpen}
        >
          <div className="eyebrow">HEALTH SCORE</div>
          <div className="health-main">
            <div className={`score-ring score-${scoreTone(score)}`} style={{ '--score': `${score * 3.6}deg` } as React.CSSProperties}>
              <span>{score}</span>
              <small>/ 100</small>
            </div>
            <div>
              <strong>{score >= 85 ? 'Healthy' : score >= 60 ? 'Degraded' : 'Attention'}</strong>
              <p>
                Current link health — recovers as soon as issues clear ·{' '}
                {breakdownOpen ? 'click to hide breakdown' : 'click for breakdown'}
              </p>
            </div>
          </div>
        </button>
        {breakdownOpen && <ScoreBreakdown health={health} />}
      </div>

      <div className="sidebar-heading">LIVE STATUS</div>
      <StatusCard icon={<Radio />} label="Reachability" value={sample?.reachable ? 'Reachable' : 'Unreachable'} tone={sample?.reachable ? 'good' : 'bad'} onClick={() => setOpenMetric('reachability')} />
      <StatusCard icon={<Orbit />} label="Dish state" value={sample?.dish_state ?? 'Unknown'} tone={sample?.dish_state === 'CONNECTED' ? 'good' : 'warn'} onClick={() => setOpenMetric('dish_state')} />
      <StatusCard
        icon={<Activity />}
        label="Latency"
        value={formatNumber(sample?.latency_ms, 0, ' ms')}
        detail={aboveLatencyThreshold ? `Above ${settings!.latencyThresholdMs} ms alert threshold` : 'Round-trip to POP'}
        onClick={() => setOpenMetric('latency')}
      />
      <StatusCard icon={<CloudOff />} label="Drop rate" value={formatNumber(sample?.drop_rate, 2, '%')} onClick={() => setOpenMetric('drop_rate')} />
      <StatusCard icon={<PlugZap />} label="Power" value={formatNumber(sample?.power_watts, 1, ' W')} detail="From dish history" onClick={() => setOpenMetric('power')} />
      <StatusCard icon={<Gauge />} label="Obstruction" value={formatNumber(sample?.obstruction_pct, 2, '%')} onClick={() => setOpenMetric('obstruction')} />
      <StatusCard icon={<Thermometer />} label="Thermal state" value={thermal} tone={sample?.thermal_state === 0 ? 'good' : sample?.thermal_state === 1 ? 'warn' : 'bad'} detail={sample?.temperature_celsius == null ? 'Temperature not exposed' : `${sample.temperature_celsius.toFixed(1)} °C reported`} onClick={() => setOpenMetric('thermal')} />
      <StatusCard icon={<Timer />} label="Uptime" value={formatDuration(sample?.uptime_seconds)} onClick={() => setOpenMetric('uptime')} />
      <StatusCard icon={<Zap />} label="Uplink" value={formatNumber(sample?.up_mbps, 1, ' Mbps')} onClick={() => setOpenMetric('uplink')} />
      <StatusCard
        icon={<MapPin />}
        label="Dish GPS"
        value={
          dishLocation
            ? `${dishLocation.latitude.toFixed(4)}°, ${dishLocation.longitude.toFixed(4)}°`
            : dishLocationError
              ? 'Locked'
              : 'Pending'
        }
        tone={dishLocation ? 'good' : dishLocationError ? 'warn' : 'neutral'}
        detail={
          dishLocation
            ? dishLocation.altitudeMeters === null
              ? 'Live from dish'
              : `Live from dish · ${Math.round(dishLocation.altitudeMeters)} m`
            : (dishLocationError ?? 'Waiting for first location poll')
        }
        onClick={() => setOpenMetric('dish_gps')}
      />
      {openMetric && settings && (
        <MetricExplainerModal metricId={openMetric} settings={settings} onClose={() => setOpenMetric(null)} />
      )}
    </aside>
  )
}

function ScoreBreakdown({ health }: { health: HealthScoreBreakdown | null }): React.JSX.Element {
  if (!health) {
    return (
      <div className="score-breakdown">
        <p className="score-breakdown-note">Waiting for the first dashboard load.</p>
      </div>
    )
  }
  const totalPenalty = health.penalties.reduce((sum, penalty) => sum + penalty.points, 0)
  const floored = 100 - totalPenalty < 0
  return (
    <div className="score-breakdown">
      <div className="score-row score-base">
        <span>Base</span>
        <strong>100</strong>
      </div>
      {health.penalties.length === 0 && (
        <p className="score-breakdown-note">Nothing is affecting the link right now.</p>
      )}
      {health.penalties.map((penalty) => (
        <div className="score-row" key={penalty.id} title={penalty.detail}>
          <span>
            {penalty.label}
            <small>{penalty.detail}</small>
          </span>
          <strong>−{formatPoints(penalty.points)}</strong>
        </div>
      ))}
      <div className="score-row score-total">
        <span>Score{floored ? ' (floored at 0)' : ''}</span>
        <strong>{health.score}</strong>
      </div>
      <p className="score-breakdown-note">
        Scored from the latest sample and open alerts only — historical behavior lives in the PDF report.
      </p>
    </div>
  )
}

function formatPoints(points: number): string {
  return Number.isInteger(points) ? String(points) : points.toFixed(1)
}

function StatusCard({
  icon,
  label,
  value,
  detail,
  tone = 'neutral',
  onClick
}: {
  icon: React.ReactNode
  label: string
  value: string
  detail?: string
  tone?: 'good' | 'warn' | 'bad' | 'neutral'
  onClick: () => void
}): React.JSX.Element {
  return (
    <button className="status-card" onClick={onClick} title={`What does “${label}” mean?`}>
      <span className={`status-icon ${tone}`}>{icon}</span>
      <div className="status-copy">
        <small>{label}</small>
        <strong>{value}</strong>
        {detail && <span>{detail}</span>}
      </div>
      <span className={`status-pip ${tone}`} />
    </button>
  )
}

function scoreTone(score: number): string {
  return score >= 85 ? 'good' : score >= 60 ? 'warn' : 'bad'
}
