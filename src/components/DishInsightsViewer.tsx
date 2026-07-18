import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Compass,
  Cpu,
  Map,
  Orbit,
  RadioTower,
  Rocket,
  Router,
  Satellite,
  ShieldAlert,
  X
} from 'lucide-react'
import { extractDishInsights, type DishInsights } from '../../shared/insights'
import type { DishInsightsPayload, ObstructionMapData, SkySatellite, SkySnapshot } from '../../shared/types'
import { formatDateTime, formatDuration, formatNumber } from '../lib/format'
import { useDialogFocus } from '../lib/useDialogFocus'

const SKY_REFRESH_MS = 5_000

type ObstructionVerdict = {
  grade: string
  tone: 'good' | 'warn' | 'bad' | 'neutral'
  detail: string
}

function obstructionVerdict(obstruction: DishInsights['obstruction']): ObstructionVerdict {
  const fraction = obstruction.fractionPct
  if (fraction === null) {
    return { grade: 'Unknown', tone: 'neutral', detail: 'No obstruction statistics reported yet.' }
  }
  const timeObstructed = obstruction.timeObstructedPct ?? fraction
  const worst = Math.max(fraction, timeObstructed)
  if (worst < 0.1) return { grade: 'Excellent', tone: 'good', detail: 'No drops expected from sky visibility.' }
  if (worst < 1) return { grade: 'Good', tone: 'good', detail: 'Minor drops possible during satellite handoffs.' }
  if (worst < 5) return { grade: 'Fair', tone: 'warn', detail: 'Periodic drops likely — consider clearing the view.' }
  return { grade: 'Poor', tone: 'bad', detail: 'Frequent interruptions likely — relocate or raise the dish.' }
}

function snrStats(map: ObstructionMapData | null): { mean: number; min: number; max: number } | null {
  const valid = map?.snr.filter((value) => value >= 0) ?? []
  if (!valid.length) return null
  return {
    mean: valid.reduce((sum, value) => sum + value, 0) / valid.length,
    min: Math.min(...valid),
    max: Math.max(...valid)
  }
}

export function DishInsightsViewer({ onClose }: { onClose: () => void }): React.JSX.Element {
  const dialogRef = useDialogFocus<HTMLElement>(onClose)
  const [payload, setPayload] = useState<DishInsightsPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const insights = useMemo(() => extractDishInsights(payload?.sample ?? null), [payload])
  const verdict = useMemo(() => obstructionVerdict(insights.obstruction), [insights])
  const signal = useMemo(() => snrStats(payload?.obstructionMap ?? null), [payload])
  const driftAz = delta(insights.alignment.azimuthDeg, insights.alignment.desiredAzimuthDeg)
  const driftEl = delta(insights.alignment.elevationDeg, insights.alignment.desiredElevationDeg)

  useEffect(() => {
    let active = true
    void window.heatshield
      .getDishInsights()
      .then((value) => {
        if (active) setPayload(value)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const [sky, setSky] = useState<SkySnapshot | null>(null)
  useEffect(() => {
    let active = true
    const tick = (): void => {
      window.heatshield
        .getSky()
        .then((snapshot) => {
          if (active) setSky(snapshot)
        })
        .catch(() => undefined)
    }
    tick()
    const timer = setInterval(tick, SKY_REFRESH_MS)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [])

  return (
    <div className="modal-backdrop insights-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section ref={dialogRef} className="insights-viewer" role="dialog" aria-modal="true" aria-label="Dish insights" tabIndex={-1}>
        <header className="insights-header">
          <div>
            <div className="eyebrow">LOCAL DISH INTELLIGENCE</div>
            <h2><Satellite size={20} /> Dish insights</h2>
            <p>Read-only details exposed directly by your Starlink Mini.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close dish insights"><X size={18} /></button>
        </header>

        {loading ? (
          <div className="insights-loading">Reading obstruction map and dish details…</div>
        ) : (
          <div className="insights-content">
            <section className="insight-card identity-card">
              <InsightIcon><Cpu /></InsightIcon>
              <div>
                <small>DISH HARDWARE</small>
                <h3>{insights.identity.hardwareVersion || 'Unknown hardware'}</h3>
                <p>{insights.identity.softwareVersion || 'Firmware version unavailable'}</p>
              </div>
              <div className="identity-meta">
                <span>Boots <strong>{insights.identity.bootCount ?? '—'}</strong></span>
                <span>Region <strong>{insights.identity.countryCode || '—'}</strong></span>
              </div>
            </section>

            <section className="insight-card alignment-card">
              <InsightIcon><Compass /></InsightIcon>
              <div>
                <small>ALIGNMENT</small>
                <h3>{formatNumber(insights.alignment.azimuthDeg, 1, '°')} az · {formatNumber(insights.alignment.elevationDeg, 1, '°')} el</h3>
                <p>
                  {driftAz !== null || driftEl !== null
                    ? `Off target ${formatDrift(driftAz)} az · ${formatDrift(driftEl)} el`
                    : humanize(insights.alignment.state) || 'Attitude state unavailable'}
                </p>
              </div>
              <div className="identity-meta">
                <span>Tilt <strong>{formatNumber(insights.alignment.tiltDeg, 1, '°')}</strong></span>
                <span>Uncertainty <strong>{formatNumber(insights.alignment.uncertaintyDeg, 2, '°')}</strong></span>
                <span>State <strong>{humanize(insights.alignment.state) || '—'}</strong></span>
              </div>
            </section>

            <section className="insight-card gps-card">
              <InsightIcon><Orbit /></InsightIcon>
              <div>
                <small>GPS READINESS</small>
                <h3>{insights.gps.valid ? 'Position lock ready' : 'No position lock'}</h3>
                <p>{humanize(insights.gps.convergenceState) || 'Convergence state unavailable'}</p>
              </div>
              <div className="identity-meta">
                <span>Satellites <strong>{insights.gps.satellites ?? '—'}</strong></span>
              </div>
            </section>

            <section className="insights-map-card">
              <div className="insights-section-header">
                <div>
                  <h3><Map size={16} /> Obstruction sky map</h3>
                  <p>Live SNR grid · clear sky is teal, degraded visibility trends amber/red.</p>
                </div>
                <span className="map-badge">{payload?.obstructionMap?.numRows ?? '—'}×{payload?.obstructionMap?.numCols ?? '—'}</span>
              </div>
              {payload?.obstructionMap ? (
                <ObstructionCanvas map={payload.obstructionMap} satellites={sky?.satellites ?? []} />
              ) : (
                <div className="map-unavailable">{payload?.obstructionError || 'Obstruction map unavailable'}</div>
              )}
              <div className="map-legend">
                <span><i className="snr-clear" />Clear</span>
                <span><i className="snr-fair" />Fair</span>
                <span><i className="snr-poor" />Poor</span>
                <span><i className="snr-blocked" />Blocked</span>
                <span><i className="sky-legend-sat" />Satellite</span>
                <span><i className="sky-legend-serving" />Likely serving</span>
                <span>{payload?.obstructionMap?.referenceFrame || ''}</span>
              </div>
              <SkyStatus sky={sky} />
            </section>

            <section className="insights-detail-column">
              <div className={`obstruction-verdict verdict-${verdict.tone}`}>
                <strong>{formatNumber(insights.obstruction.fractionPct, insights.obstruction.fractionPct !== null && insights.obstruction.fractionPct < 1 ? 2 : 1, '%')}</strong>
                <div>
                  <span className="verdict-grade">{verdict.grade}</span>
                  <span className="verdict-detail">{verdict.detail}</span>
                </div>
              </div>

              <div className="insights-metric-grid">
                <InsightMetric label="Obstructed" value={formatNumber(insights.obstruction.fractionPct, 3, '%')} />
                <InsightMetric label="Observed" value={formatDuration(insights.obstruction.validSeconds)} />
                <InsightMetric label="Time obstructed" value={formatNumber(insights.obstruction.timeObstructedPct, 3, '%')} />
                <InsightMetric label="Valid patches" value={formatNumber(insights.obstruction.patchesValid, 0)} />
                <InsightMetric label="Avg. obstruction" value={formatDuration(insights.obstruction.averageDurationSeconds)} />
                <InsightMetric label="Avg. interval" value={formatDuration(insights.obstruction.averageIntervalSeconds)} />
                <InsightMetric label="Mean SNR" value={signal ? signal.mean.toFixed(2) : '—'} />
                <InsightMetric label="Min SNR" value={signal ? signal.min.toFixed(2) : '—'} />
                <InsightMetric label="Max SNR" value={signal ? signal.max.toFixed(2) : '—'} />
              </div>

              <div className="routers-card">
                <div className="insights-section-header">
                  <div><h3><Router size={16} /> Connected Starlink routers</h3><p>Routers reported by the dish, not every LAN client.</p></div>
                  <span className="count-badge">{insights.routers.length}</span>
                </div>
                {insights.routers.length === 0 && <div className="insights-empty">No router details reported</div>}
                {insights.routers.map((router) => (
                  <div className="router-row" key={router.id}>
                    <RadioTower size={15} />
                    <div><strong>{router.role || 'Router'}</strong><code>{router.id}</code></div>
                    <span>{router.lastSeen ? formatDateTime(router.lastSeen) : 'Seen now'}</span>
                  </div>
                ))}
              </div>
            </section>

            <section className="boot-card">
              <div className="insights-section-header">
                <div>
                  <h3><Rocket size={16} /> Boot sequence</h3>
                  <p>Time from power-on to each initialization milestone, as reported by the dish.</p>
                </div>
                {insights.bootTimings.length > 0 && (
                  <span className="count-badge">
                    online in {formatBootSeconds(insights.bootTimings.at(-1)?.seconds ?? 0)}
                  </span>
                )}
              </div>
              {insights.bootTimings.length === 0 ? (
                <div className="insights-empty">No boot timing data reported by this firmware</div>
              ) : (
                <div className="boot-timeline">
                  {insights.bootTimings.map((timing) => (
                    <div className="boot-chip" key={timing.key}>
                      <strong>{formatBootSeconds(timing.seconds)}</strong>
                      <span>{timing.label}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="dish-outages-card">
              <div className="insights-section-header">
                <div><h3><ShieldAlert size={16} /> Dish event log</h3><p>Firmware-reported outages and link-quality events.</p></div>
                <span className="count-badge">{insights.outages.length}</span>
              </div>
              <div className="dish-outage-list">
                {insights.outages.length === 0 && <div className="insights-empty">No dish events reported</div>}
                {insights.outages.slice(0, 20).map((event, index) => (
                  <div className="dish-outage-row" key={`${event.startedAt}-${event.reason}-${index}`}>
                    <span className={`event-severity ${severityClass(event.severity)}`} />
                    <div><strong>{humanizeEvent(event.reason)}</strong><small>{humanize(event.severity)}</small></div>
                    <span>{event.startedAt ? formatDateTime(event.startedAt) : 'Unknown time'}</span>
                    <span>{formatDuration(event.durationSeconds)}</span>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </section>
    </div>
  )
}

function SkyStatus({ sky }: { sky: SkySnapshot | null }): React.JSX.Element | null {
  if (!sky) return null
  if (sky.error) return <div className="sky-status muted">{sky.error}</div>
  const serving = sky.satellites.find((satellite) => satellite.serving) ?? null
  return (
    <div className="sky-status">
      <span><strong>{sky.satellites.length}</strong> Starlink sats overhead</span>
      {serving && (
        <span>
          likely serving <strong>{serving.name}</strong> · el {serving.elevationDeg.toFixed(0)}° · {serving.rangeKm.toFixed(0)} km
        </span>
      )}
      <span className="muted">
        TLE {formatTleAge(sky.tleFetchedAt)} ({sky.tleCount} sats, {sky.tleSource ?? '—'}) · position: {sky.observer?.source === 'dish' ? 'dish GPS' : 'manual'}
      </span>
    </div>
  )
}

function formatTleAge(fetchedAt: string | null): string {
  if (!fetchedAt) return 'age unknown'
  const ageMs = Date.now() - Date.parse(fetchedAt)
  if (!Number.isFinite(ageMs) || ageMs < 0) return 'age unknown'
  if (ageMs < 60 * 60_000) return `${Math.max(1, Math.round(ageMs / 60_000))} min old`
  if (ageMs < 48 * 60 * 60_000) return `${(ageMs / 3_600_000).toFixed(1)} h old`
  return `${Math.round(ageMs / 86_400_000)} d old — predictions degrade`
}

// Maps az/el to the polar sky plot: zenith at the center, azimuth clockwise
// from north (up), radius growing toward the plot rim at the obstruction
// map's outer angle so satellite dots line up with the SNR grid.
function satellitePosition(
  satellite: SkySatellite,
  maxThetaDeg: number | null
): { leftPct: number; topPct: number } | null {
  const rimTheta = maxThetaDeg && maxThetaDeg > 0 ? maxThetaDeg : 90
  const theta = 90 - satellite.elevationDeg
  if (theta > rimTheta) return null
  const radius = (theta / rimTheta) * 50
  const azimuthRad = (satellite.azimuthDeg * Math.PI) / 180
  return {
    leftPct: 50 + radius * Math.sin(azimuthRad),
    topPct: 50 - radius * Math.cos(azimuthRad)
  }
}

function ObstructionCanvas({ map, satellites }: { map: ObstructionMapData; satellites: SkySatellite[] }): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return
    const size = 440
    const cellWidth = size / map.numCols
    const cellHeight = size / map.numRows
    context.clearRect(0, 0, size, size)
    context.save()
    context.beginPath()
    context.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2)
    context.clip()
    map.snr.forEach((value, index) => {
      if (value < 0) return
      const row = Math.floor(index / map.numCols)
      const column = index % map.numCols
      context.fillStyle = snrColor(value)
      context.fillRect(column * cellWidth, row * cellHeight, Math.ceil(cellWidth), Math.ceil(cellHeight))
    })
    context.restore()
  }, [map])

  return (
    <div className="sky-map-wrap">
      <canvas ref={canvasRef} width={440} height={440} />
      <div className="sky-ring ring-one" />
      <div className="sky-ring ring-two" />
      <div className="sky-cross horizontal" />
      <div className="sky-cross vertical" />
      <span className="north-label">N</span>
      <span className="compass-label east">E</span>
      <span className="compass-label south">S</span>
      <span className="compass-label west">W</span>
      <span className="ring-label ring-label-one">{map.maxThetaDeg !== null ? `${Math.round(map.maxThetaDeg / 2)}°` : ''}</span>
      <span className="ring-label ring-label-two">Zenith</span>
      {satellites.map((satellite) => {
        const position = satellitePosition(satellite, map.maxThetaDeg)
        if (!position) return null
        return (
          <span
            key={satellite.noradId}
            className={`sky-sat ${satellite.serving ? 'serving' : ''}`}
            style={{ left: `${position.leftPct}%`, top: `${position.topPct}%` }}
            title={`${satellite.name} · az ${satellite.azimuthDeg.toFixed(1)}° · el ${satellite.elevationDeg.toFixed(1)}° · ${satellite.rangeKm.toFixed(0)} km`}
          >
            {satellite.serving && <em className="sky-sat-label">{satellite.name}</em>}
          </span>
        )
      })}
    </div>
  )
}

function InsightIcon({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <span className="insight-icon">{children}</span>
}

function InsightMetric({ label, value }: { label: string; value: string }): React.JSX.Element {
  return <div><small>{label}</small><strong>{value}</strong></div>
}

function snrColor(value: number): string {
  if (value < 0.2) return '#ff4f67'
  if (value < 0.5) return '#f18f3b'
  if (value < 0.8) return '#b2a43b'
  return '#22bfa6'
}

function delta(actual: number | null, desired: number | null): number | null {
  if (actual === null || desired === null) return null
  return actual - desired
}

function formatDrift(value: number | null): string {
  if (value === null) return '—'
  return `${value >= 0 ? '+' : ''}${value.toFixed(1)}°`
}

function formatBootSeconds(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s`
  const minutes = Math.floor(seconds / 60)
  const rest = Math.round(seconds % 60)
  return rest === 0 ? `${minutes}m` : `${minutes}m ${rest}s`
}

function humanize(value: string): string {
  return value.replaceAll('_', ' ').toLowerCase().replace(/\b\w/g, (character) => character.toUpperCase())
}

function humanizeEvent(value: string): string {
  return humanize(value.replace(/^EVENT_REASON_/, '').replace(/^OUTAGE_/, ''))
}

function severityClass(value: string): string {
  if (/warning|critical/i.test(value)) return 'critical'
  if (/caution/i.test(value)) return 'warning'
  return 'advisory'
}
