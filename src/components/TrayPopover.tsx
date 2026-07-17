import { useCallback, useEffect, useState } from 'react'
import { ExternalLink, Pause, Play, ShieldCheck } from 'lucide-react'
import type { DashboardData, StoredSample } from '../../shared/types'
import { formatNumber } from '../lib/format'

const REFRESH_MS = 5_000

export function TrayPopover(): React.JSX.Element {
  const [data, setData] = useState<DashboardData | null>(null)

  const load = useCallback(async () => {
    try {
      setData(await window.heatshield.getDashboard('6h'))
    } catch {
      // Popover is glanceable; a failed refresh just keeps the last state.
    }
  }, [])

  useEffect(() => {
    void load()
    const timer = setInterval(() => void load(), REFRESH_MS)
    const unsubscribe = window.heatshield.onSample(() => void load())
    return () => {
      clearInterval(timer)
      unsubscribe()
    }
  }, [load])

  const current = data?.current ?? null
  const samples = data?.samples ?? []
  const reachablePct = samples.length
    ? (samples.filter((sample) => sample.reachable).length / samples.length) * 100
    : null
  const avgPower = averageOf(samples, 'power_watts')
  const kwhPerDay = avgPower === null ? null : (avgPower * 24) / 1000
  const tone = healthTone(current, data?.collectorRunning ?? false)

  const toggleCollector = async (): Promise<void> => {
    await window.heatshield.setCollectorRunning(!data?.collectorRunning)
    await load()
  }

  return (
    <div className="tray-pop">
      <header className="tray-head">
        <span className="brand-mark"><ShieldCheck size={15} /></span>
        <div>
          <strong>HEATSHIELD</strong>
          <small>{data?.collectorMessage ?? 'Connecting…'}</small>
        </div>
        <span className={`live-dot ${!data?.collectorRunning ? 'paused' : current?.reachable ? 'online' : 'offline'}`} />
      </header>

      <div className="tray-ring-row">
        <HealthRing pct={reachablePct} tone={tone} />
        <div className="tray-ring-meta">
          <strong className={`tray-state-${tone}`}>{stateLabel(current, data?.collectorRunning ?? false)}</strong>
          <span>{formatNumber(current?.latency_ms, 0, ' ms')} latency</span>
          <span>{formatNumber(current?.obstruction_pct, 2, '%')} obstructed</span>
          <span>reach {formatNumber(reachablePct, 0, '%')} · 6h</span>
        </div>
      </div>

      <div className="tray-sparks">
        <Sparkline label="Download" unit="Mbps" color="var(--cyan)" samples={samples} metric="down_mbps" current={current?.down_mbps ?? null} />
        <Sparkline label="Upload" unit="Mbps" color="var(--violet)" samples={samples} metric="up_mbps" current={current?.up_mbps ?? null} />
      </div>

      <div className="tray-power">
        <div><small>POWER</small><strong>{formatNumber(current?.power_watts, 1, ' W')}</strong></div>
        <div><small>AVG · 6H</small><strong>{formatNumber(avgPower, 1, ' W')}</strong></div>
        <div><small>EST / DAY</small><strong>{formatNumber(kwhPerDay, 2, ' kWh')}</strong></div>
      </div>

      <footer className="tray-actions">
        <button className="button secondary" onClick={() => void toggleCollector()}>
          {data?.collectorRunning ? <Pause size={14} /> : <Play size={14} />}
          {data?.collectorRunning ? 'Pause' : 'Start'}
        </button>
        <button className="button primary" onClick={() => void window.heatshield.showMainWindow()}>
          <ExternalLink size={14} /> Open dashboard
        </button>
      </footer>
    </div>
  )
}

function HealthRing({ pct, tone }: { pct: number | null; tone: string }): React.JSX.Element {
  const radius = 44
  const circumference = 2 * Math.PI * radius
  const fraction = pct === null ? 0 : Math.max(0, Math.min(1, pct / 100))
  return (
    <svg className={`tray-ring ring-${tone}`} viewBox="0 0 110 110" role="img" aria-label="Reachability ring">
      <circle className="tray-ring-track" cx="55" cy="55" r={radius} />
      <circle
        className="tray-ring-value"
        cx="55"
        cy="55"
        r={radius}
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - fraction)}
        transform="rotate(-90 55 55)"
      />
      <text x="55" y="52" textAnchor="middle" className="tray-ring-pct">
        {pct === null ? '—' : `${Math.round(pct)}%`}
      </text>
      <text x="55" y="66" textAnchor="middle" className="tray-ring-caption">reachable</text>
    </svg>
  )
}

function Sparkline({
  label,
  unit,
  color,
  samples,
  metric,
  current
}: {
  label: string
  unit: string
  color: string
  samples: StoredSample[]
  metric: 'down_mbps' | 'up_mbps'
  current: number | null
}): React.JSX.Element {
  const width = 150
  const height = 30
  const values = samples.map((sample) => (sample.reachable ? sample[metric] : null))
  const finite = values.filter((value): value is number => value !== null)
  const max = Math.max(1, ...finite)
  const points = values
    .map((value, index) =>
      value === null ? null : `${((index / Math.max(1, values.length - 1)) * width).toFixed(1)},${(height - (value / max) * (height - 3)).toFixed(1)}`
    )
    .filter((point): point is string => point !== null)
    .join(' ')
  return (
    <div className="tray-spark">
      <div className="tray-spark-head">
        <small>{label.toUpperCase()}</small>
        <strong style={{ color }}>{formatNumber(current, 1)} <em>{unit}</em></strong>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none">
        {points && <polyline points={points} fill="none" stroke={color} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />}
      </svg>
    </div>
  )
}

function averageOf(samples: StoredSample[], key: 'power_watts'): number | null {
  const values = samples.map((sample) => sample[key]).filter((value): value is number => value !== null)
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null
}

function healthTone(current: StoredSample | null, collectorRunning: boolean): string {
  if (!collectorRunning || !current) return 'idle'
  if (!current.reachable || current.thermal_state === 3) return 'bad'
  if (current.thermal_state > 0) return 'warn'
  return 'good'
}

function stateLabel(current: StoredSample | null, collectorRunning: boolean): string {
  if (!collectorRunning) return 'Collection paused'
  if (!current) return 'Waiting for sample'
  if (!current.reachable) return 'Dish unreachable'
  if (current.thermal_state === 3) return 'Thermal shutdown'
  if (current.thermal_state === 2) return 'Thermal throttling'
  if (current.thermal_state === 1) return 'Thermal warning'
  return 'Systems nominal'
}
