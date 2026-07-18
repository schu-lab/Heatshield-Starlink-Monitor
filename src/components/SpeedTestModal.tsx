import { useCallback, useEffect, useRef, useState } from 'react'
import { Gauge as GaugeIcon, RotateCcw, X } from 'lucide-react'
import type { SpeedTestProgress, SpeedTestResult } from '../../shared/types'
import { formatNumber } from '../lib/format'
import { useDialogFocus } from '../lib/useDialogFocus'

const PHASE_LABELS: Record<SpeedTestProgress['phase'], string> = {
  latency: 'Measuring latency…',
  download: 'Testing download…',
  upload: 'Testing upload…',
  done: 'Test complete!',
  error: 'Test failed'
}

const IDLE_PROGRESS: SpeedTestProgress = {
  phase: 'latency',
  progressPct: 0,
  currentMbps: null,
  latencyMs: null,
  jitterMs: null,
  downloadMbps: null,
  uploadMbps: null,
  error: null
}

export function SpeedTestModal({ onClose }: { onClose: () => void }): React.JSX.Element {
  const [progress, setProgress] = useState<SpeedTestProgress>(IDLE_PROGRESS)
  const [result, setResult] = useState<SpeedTestResult | null>(null)
  const [running, setRunning] = useState(false)
  const [peaks, setPeaks] = useState<{ download: number; upload: number }>({ download: 0, upload: 0 })
  const startedRef = useRef(false)

  useEffect(() => {
    return window.heatshield.onSpeedTestProgress((update) => {
      setProgress(update)
      if (update.currentMbps !== null && (update.phase === 'download' || update.phase === 'upload')) {
        const key = update.phase
        setPeaks((current) => ({ ...current, [key]: Math.max(current[key], update.currentMbps ?? 0) }))
      }
    })
  }, [])

  const start = useCallback(async () => {
    setResult(null)
    setPeaks({ download: 0, upload: 0 })
    setProgress(IDLE_PROGRESS)
    setRunning(true)
    try {
      setResult(await window.heatshield.runSpeedTest())
    } catch (error) {
      setResult({
        timestamp: new Date().toISOString(),
        downloadMbps: null,
        uploadMbps: null,
        latencyMs: null,
        jitterMs: null,
        server: 'Cloudflare',
        error: error instanceof Error ? error.message : String(error)
      })
    } finally {
      setRunning(false)
    }
  }, [])

  // No cancel in this effect's cleanup: StrictMode's simulated unmount would
  // kill the just-started run (the only real unmount path is close(), which
  // already cancels). startedRef keeps the remounted effect from starting a
  // second run.
  useEffect(() => {
    if (startedRef.current) return
    startedRef.current = true
    void start()
  }, [start])

  const close = (): void => {
    if (running) void window.heatshield.cancelSpeedTest()
    onClose()
  }
  const dialogRef = useDialogFocus<HTMLElement>(close)

  const failed = Boolean(result?.error)
  const done = Boolean(result && !result.error)
  const downloadValue = progress.phase === 'download' ? progress.currentMbps : progress.downloadMbps
  const uploadValue = progress.phase === 'upload' ? progress.currentMbps : progress.uploadMbps

  return (
    <div className="modal-backdrop telemetry-backdrop" onMouseDown={(event) => event.target === event.currentTarget && close()}>
      <section ref={dialogRef} className="speedtest-panel" role="dialog" aria-modal="true" aria-label="Speed test" tabIndex={-1}>
        <header className="insights-header speedtest-header">
          <div>
            <div className="eyebrow">LINK BENCHMARK</div>
            <h2><GaugeIcon size={20} /> Speed test</h2>
            <p>HTTP throughput against {result?.server ?? 'Cloudflare'} · measured from this computer through Starlink.</p>
          </div>
          <button className="icon-button" onClick={close} aria-label="Close speed test"><X size={18} /></button>
        </header>

        <div className="gauge-row">
          <SpeedGauge
            label="DOWNLOAD"
            color="var(--cyan)"
            max={500}
            majorStep={100}
            minorStep={50}
            value={downloadValue}
            peak={peaks.download}
            active={progress.phase === 'download'}
          />
          <SpeedGauge
            label="UPLOAD"
            color="var(--violet)"
            max={100}
            majorStep={20}
            minorStep={10}
            value={uploadValue}
            peak={peaks.upload}
            active={progress.phase === 'upload'}
          />
        </div>

        <div className="speed-progress">
          <span className={`speed-phase ${failed ? 'failed' : ''}`}>
            {failed ? (result?.error ?? 'Test failed') : PHASE_LABELS[progress.phase]}
          </span>
          <div className="speed-progress-track">
            <div className="speed-progress-fill" style={{ width: `${failed ? 100 : progress.progressPct}%` }} />
          </div>
          <span className="speed-progress-pct">{failed ? '—' : `${Math.round(progress.progressPct)}%`}</span>
        </div>

        <div className="speed-results">
          <SpeedResult label="Download Mbps" value={formatNumber(result?.downloadMbps ?? progress.downloadMbps, 1)} color="var(--cyan)" />
          <SpeedResult label="Upload Mbps" value={formatNumber(result?.uploadMbps ?? progress.uploadMbps, 1)} color="var(--violet)" />
          <SpeedResult
            label="Latency ms"
            value={formatNumber(result?.latencyMs ?? progress.latencyMs, 0)}
            detail={
              (result?.jitterMs ?? progress.jitterMs) !== null
                ? `Jitter ${formatNumber(result?.jitterMs ?? progress.jitterMs, 1)} ms`
                : undefined
            }
            color="var(--orange)"
          />
          <SpeedResult label="Server" value={result?.server ?? 'Cloudflare'} detail="HTTP · from this device" />
          <button className="button primary speed-again" onClick={() => void start()} disabled={running}>
            <RotateCcw size={15} /> {running ? 'Running…' : done || failed ? 'Run again' : 'Starting…'}
          </button>
        </div>
      </section>
    </div>
  )
}

function SpeedGauge({
  label,
  color,
  max,
  majorStep,
  minorStep,
  value,
  peak,
  active
}: {
  label: string
  color: string
  max: number
  majorStep: number
  minorStep: number
  value: number | null
  peak: number
  active: boolean
}): React.JSX.Element {
  const cx = 110
  const cy = 112
  const radius = 86
  const sweep = 240
  const fraction = clamp01((value ?? 0) / max)
  const needleAngle = -sweep / 2 + fraction * sweep

  const ticks: Array<{ angle: number; major: boolean; tickValue: number }> = []
  for (let tickValue = 0; tickValue <= max; tickValue += minorStep) {
    ticks.push({
      angle: -sweep / 2 + (tickValue / max) * sweep,
      major: tickValue % majorStep === 0,
      tickValue
    })
  }

  return (
    <div className={`gauge-block ${active ? 'active' : ''}`}>
      <svg viewBox="0 0 220 158" role="img" aria-label={`${label} gauge`}>
        <path d={arcPath(cx, cy, radius, -sweep / 2, sweep / 2)} className="gauge-track" pathLength={100} />
        <path
          d={arcPath(cx, cy, radius, -sweep / 2, sweep / 2)}
          className="gauge-value"
          style={{ stroke: color, strokeDashoffset: 100 - fraction * 100 }}
          pathLength={100}
        />
        {ticks.map(({ angle, major, tickValue }) => (
          <g key={tickValue}>
            <line
              x1={polarX(cx, radius - (major ? 9 : 5), angle)}
              y1={polarY(cy, radius - (major ? 9 : 5), angle)}
              x2={polarX(cx, radius - 1, angle)}
              y2={polarY(cy, radius - 1, angle)}
              className={major ? 'gauge-tick-major' : 'gauge-tick-minor'}
            />
            {major && (
              <text x={polarX(cx, radius - 19, angle)} y={polarY(cy, radius - 19, angle) + 2.5} className="gauge-tick-label" textAnchor="middle">
                {tickValue}
              </text>
            )}
          </g>
        ))}
        {peak > 0 && (
          <line
            x1={polarX(cx, radius - 10, peakAngle(peak, max, sweep))}
            y1={polarY(cy, radius - 10, peakAngle(peak, max, sweep))}
            x2={polarX(cx, radius + 2, peakAngle(peak, max, sweep))}
            y2={polarY(cy, radius + 2, peakAngle(peak, max, sweep))}
            className="gauge-peak"
          />
        )}
        <g className="gauge-needle" style={{ transform: `rotate(${needleAngle}deg)`, transformOrigin: `${cx}px ${cy}px` }}>
          <line x1={cx} y1={cy + 10} x2={cx} y2={cy - 62} />
          <circle cx={cx} cy={cy} r={5.5} style={{ stroke: color }} />
        </g>
        <text x={cx} y={cy + 33} className="gauge-value-text" textAnchor="middle">
          {value === null ? '—' : value >= 100 ? value.toFixed(0) : value.toFixed(1)}
          <tspan className="gauge-unit"> Mbps</tspan>
        </text>
        {peak > 0 && (
          <text x={cx} y={cy + 44} className="gauge-peak-text" textAnchor="middle">
            MAX {peak >= 100 ? peak.toFixed(0) : peak.toFixed(1)}
          </text>
        )}
      </svg>
      <span className="gauge-label" style={{ color }}>{label}</span>
    </div>
  )
}

function SpeedResult({
  label,
  value,
  detail,
  color
}: {
  label: string
  value: string
  detail?: string
  color?: string
}): React.JSX.Element {
  return (
    <div className="speed-result">
      <strong style={color ? { color } : undefined}>{value}</strong>
      <small>{label}</small>
      {detail && <span>{detail}</span>}
    </div>
  )
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, value))
}

function peakAngle(peak: number, max: number, sweep: number): number {
  return -sweep / 2 + clamp01(peak / max) * sweep
}

function polarX(cx: number, radius: number, angleDeg: number): number {
  return cx + radius * Math.sin((angleDeg * Math.PI) / 180)
}

function polarY(cy: number, radius: number, angleDeg: number): number {
  return cy - radius * Math.cos((angleDeg * Math.PI) / 180)
}

function arcPath(cx: number, cy: number, radius: number, fromDeg: number, toDeg: number): string {
  const from = { x: polarX(cx, radius, fromDeg), y: polarY(cy, radius, fromDeg) }
  const to = { x: polarX(cx, radius, toDeg), y: polarY(cy, radius, toDeg) }
  const largeArc = toDeg - fromDeg > 180 ? 1 : 0
  return `M ${from.x.toFixed(2)} ${from.y.toFixed(2)} A ${radius} ${radius} 0 ${largeArc} 1 ${to.x.toFixed(2)} ${to.y.toFixed(2)}`
}
