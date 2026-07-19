import { useCallback, useEffect, useState } from 'react'
import { ExternalLink, Pause, Play, ShieldCheck } from 'lucide-react'
import { scoreLabel, scoreTone, type ScorePenalty } from '../../shared/score'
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
  const avgPower = averageOf(samples, 'power_watts')
  const kwhPerDay = avgPower === null ? null : (avgPower * 24) / 1000
  // The same live health score the dashboard sidebar shows, rather than a
  // second opinion computed here. A raw reachability percentage read as alarming
  // next to a nominal status line, because it counts every failed poll over the
  // window while the status line describes only the newest sample.
  const health = data?.health ?? null
  const collectorRunning = data?.collectorRunning ?? false
  const score = health?.score ?? null
  const tone = !collectorRunning || score === null ? 'idle' : scoreTone(score)
  const topPenalty = health?.penalties.slice().sort((a, b) => b.points - a.points)[0] ?? null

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
        <HealthRing score={score} tone={tone} />
        <div className="tray-ring-meta">
          <strong className={`tray-state-${tone}`}>{stateLabel(current, collectorRunning)}</strong>
          <span>{formatNumber(current?.latency_ms, 0, ' ms')} latency</span>
          <span>{formatNumber(current?.obstruction_pct, 2, '%')} obstructed</span>
          {/* Why the score is not 100, rather than a bare percentage. */}
          <span>{scoreDetail(collectorRunning, score, topPenalty)}</span>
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

function HealthRing({ score, tone }: { score: number | null; tone: string }): React.JSX.Element {
  const radius = 44
  const circumference = 2 * Math.PI * radius
  const fraction = score === null ? 0 : Math.max(0, Math.min(1, score / 100))
  return (
    <svg
      className={`tray-ring ring-${tone}`}
      viewBox="0 0 110 110"
      role="img"
      aria-label={score === null ? 'Health score unavailable' : `Health score ${score} out of 100`}
    >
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
        {score === null ? '—' : score}
      </text>
      <text x="55" y="66" textAnchor="middle" className="tray-ring-caption">health</text>
    </svg>
  )
}

function scoreDetail(collectorRunning: boolean, score: number | null, topPenalty: ScorePenalty | null): string {
  if (!collectorRunning) return 'collection paused'
  if (score === null) return 'awaiting first sample'
  if (!topPenalty) return `${scoreLabel(score)} · no deductions`
  return `${scoreLabel(score)} · −${topPenalty.points} ${topPenalty.label.toLowerCase()}`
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

function stateLabel(current: StoredSample | null, collectorRunning: boolean): string {
  if (!collectorRunning) return 'Collection paused'
  if (!current) return 'Waiting for sample'
  if (!current.reachable) return 'Dish unreachable'
  if (current.thermal_state === 3) return 'Thermal shutdown'
  if (current.thermal_state === 2) return 'Thermal throttling'
  if (current.thermal_state === 1) return 'Thermal warning'
  return 'Systems nominal'
}
