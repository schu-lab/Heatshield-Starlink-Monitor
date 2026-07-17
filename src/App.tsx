import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  CircleDot,
  Database,
  Download,
  FileText,
  Gauge,
  Radar,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Satellite,
  Settings as SettingsIcon,
  ShieldCheck,
  Terminal
} from 'lucide-react'
import type { DashboardData, RangeKey, Settings, StoredSample } from '../shared/types'
import { DowntimePanel } from './components/DowntimePanel'
import { EventsTable } from './components/EventsTable'
import { MetricChart } from './components/MetricChart'
import { RawFlags } from './components/RawFlags'
import { SettingsPanel } from './components/SettingsPanel'
import { StatusSidebar } from './components/StatusSidebar'
import { SunExposurePanel } from './components/SunExposurePanel'
import { ThermalRibbon } from './components/ThermalRibbon'
import { TelemetryViewer } from './components/TelemetryViewer'
import { DishInsightsViewer } from './components/DishInsightsViewer'
import { SpeedTestModal } from './components/SpeedTestModal'
import { DiagnosticsModal } from './components/DiagnosticsModal'
import { SessionsModal } from './components/SessionsModal'
import { DebugPanel } from './components/DebugPanel'
import { formatClock, formatDateTime, formatDuration, formatNumber } from './lib/format'

const RANGES: RangeKey[] = ['6h', '24h', '3d', '7d']

export default function App(): React.JSX.Element {
  const [range, setRange] = useState<RangeKey>('24h')
  const [data, setData] = useState<DashboardData | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [viewerOpen, setViewerOpen] = useState(false)
  const [insightsOpen, setInsightsOpen] = useState(false)
  const [speedTestOpen, setSpeedTestOpen] = useState(false)
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false)
  const [sessionsOpen, setSessionsOpen] = useState(false)
  const [debugOpen, setDebugOpen] = useState(false)
  const [appVersion, setAppVersion] = useState('')
  const [toast, setToast] = useState('')
  const loadSequence = useRef(0)

  const load = useCallback(
    async (quiet = false) => {
      const sequence = ++loadSequence.current
      if (!quiet) setLoading(true)
      try {
        const nextData = await window.heatshield.getDashboard(range)
        if (sequence === loadSequence.current) {
          setData(nextData)
          setError('')
        }
      } catch (loadError) {
        if (sequence === loadSequence.current) {
          setError(loadError instanceof Error ? loadError.message : String(loadError))
        }
      } finally {
        if (sequence === loadSequence.current) setLoading(false)
      }
    },
    [range]
  )

  useEffect(() => {
    void load()
    return window.heatshield.onSample(() => void load(true))
  }, [load])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(''), 4000)
    return () => clearTimeout(timer)
  }, [toast])

  useEffect(() => {
    void window.heatshield.getAppVersion().then(setAppVersion)
  }, [])

  // Hidden debug console: Ctrl+Shift+D reveals power-user internals.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.ctrlKey && event.shiftKey && (event.key === 'D' || event.key === 'd')) {
        event.preventDefault()
        setDebugOpen((open) => !open)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // Boot splash: shown until the first dashboard payload lands, then fades.
  const [splashGone, setSplashGone] = useState(false)
  useEffect(() => {
    if (!data || splashGone) return
    const timer = setTimeout(() => setSplashGone(true), 900)
    return () => clearTimeout(timer)
  }, [data, splashGone])

  const exportCsv = async (): Promise<void> => {
    const result = await window.heatshield.exportCsv(range)
    if (!result.canceled) setToast(`Exported ${result.rows ?? 0} samples`)
  }

  const exportReport = async (): Promise<void> => {
    const result = await window.heatshield.exportPdfReport(range)
    if (!result.canceled) {
      setToast(`PDF report saved · ${result.findings ?? 0} findings / ${result.samples ?? 0} samples`)
    }
  }

  const saveSettings = async (settings: Settings): Promise<void> => {
    await window.heatshield.saveSettings(settings)
    setSettingsOpen(false)
    setToast('Settings saved')
    await load(true)
  }

  const toggleCollector = async (): Promise<void> => {
    const shouldRun = !data?.collectorRunning
    const running = await window.heatshield.setCollectorRunning(shouldRun)
    loadSequence.current += 1
    setData((currentData) =>
      currentData
        ? {
            ...currentData,
            collectorRunning: running,
            collectorMessage: running ? 'Starting collector…' : 'Collection paused'
          }
        : currentData
    )
    setToast(shouldRun ? 'Collector started' : 'Collector paused')
    await load(true)
  }

  const current = data?.current ?? null
  const sampleAge = current ? Math.max(0, Date.now() - Date.parse(current.timestamp)) : null
  const isLive = Boolean(data?.collectorRunning && current?.reachable && sampleAge !== null && sampleAge < 60_000)
  const summary = useMemo(() => buildSummary(current), [current])
  const speedTestMarkers = useMemo(
    () =>
      (data?.speedTests ?? []).map((test) => ({
        timestamp: test.timestamp,
        label: `Speed test · ${formatNumber(test.downloadMbps, 1)}↓ ${formatNumber(test.uploadMbps, 1)}↑ Mbps · ${formatNumber(test.latencyMs, 0)} ms`,
        detail: { type: 'speed-test' as const, test }
      })),
    [data?.speedTests]
  )
  // Thermal event flags on every chart: red for shutdown, orange for
  // throttling, placed at the alert event's start (from the alert engine).
  const thermalMarkers = useMemo(
    () =>
      (data?.rangeEvents ?? [])
        .filter((event) => event.type === 'thermal_shutdown' || event.type === 'thermal_throttle')
        .map((event) => ({
          timestamp: event.started_at,
          kind: event.type === 'thermal_shutdown' ? ('shutdown' as const) : ('throttle' as const),
          label:
            `${event.type === 'thermal_shutdown' ? 'Thermal shutdown' : 'Thermal throttling'} · ` +
            `${formatDateTime(event.started_at)}${event.ended_at ? ` – ${formatDateTime(event.ended_at)}` : ' · still active'}`,
          detail: { type: 'alert-event' as const, event }
        })),
    [data?.rangeEvents]
  )

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark"><ShieldCheck size={20} /></span>
          <div>
            <div className="brand-name">
              HEATSHIELD
              {appVersion && <span className="brand-version">v{appVersion}</span>}
            </div>
            <div className="brand-kicker">STARLINK MINI OBSERVATORY</div>
          </div>
        </div>
        <div className="topbar-center">
          <span className={`live-dot ${!data?.collectorRunning ? 'paused' : isLive ? 'online' : 'offline'}`} />
          <span>{data?.collectorMessage ?? 'Connecting to collector…'}</span>
          {current && <span className="muted">Updated {formatClock(current.timestamp)}</span>}
        </div>
        <div className="topbar-actions">
          <button className="icon-button" onClick={() => void load()} aria-label="Refresh dashboard">
            <RefreshCw size={17} className={loading ? 'spin' : ''} />
          </button>
          <button
            className={`button ${data?.collectorRunning ? 'danger-subtle' : 'primary'}`}
            onClick={() => void toggleCollector()}
          >
            {data?.collectorRunning ? <Pause size={16} /> : <Play size={16} />}
            {data?.collectorRunning ? 'Stop' : 'Start'}
          </button>
          <button
            className={`button ${data?.activeSession ? 'recording' : 'secondary'}`}
            onClick={() => setSessionsOpen(true)}
            title={data?.activeSession ? `Recording "${data.activeSession.name}"` : 'Sessions'}
          >
            <CircleDot size={16} />
            {data?.activeSession
              ? `REC ${formatDuration(Math.max(0, (Date.now() - Date.parse(data.activeSession.started_at)) / 1000))}`
              : 'Sessions'}
          </button>
          <button className="button secondary" onClick={() => setSpeedTestOpen(true)}>
            <Gauge size={16} /> Speed test
          </button>
          <button className="button secondary" onClick={() => setDiagnosticsOpen(true)}>
            <Terminal size={16} /> Diagnostics
          </button>
          <button className="button secondary" onClick={() => setViewerOpen(true)}>
            <Database size={16} /> Telemetry
          </button>
          <button className="button secondary" onClick={() => setInsightsOpen(true)}>
            <Radar size={16} /> Insights
          </button>
          <button className="button secondary" onClick={() => setSettingsOpen(true)}>
            <SettingsIcon size={16} /> Settings
          </button>
        </div>
      </header>

      {error && <div className="error-banner">Dashboard error: {error}</div>}

      <div className="workspace">
        <StatusSidebar
          sample={current}
          dishLocation={data?.dishLocation ?? null}
          dishLocationError={data?.dishLocationError ?? null}
          health={data?.health ?? null}
          settings={data?.settings ?? null}
        />

        <main className="dashboard">
          <section className="hero-strip">
            <div>
              <div className="eyebrow">CURRENT SESSION</div>
              <h1>{summary.title}</h1>
              <p>{summary.detail}</p>
            </div>
            <div className="hero-metrics">
              <HeroMetric icon={<Download size={16} />} label="Downlink" value={formatNumber(current?.down_mbps, 1, ' Mbps')} />
              <HeroMetric icon={<Activity size={16} />} label="Latency" value={formatNumber(current?.latency_ms, 0, ' ms')} />
              <HeroMetric icon={<Radio size={16} />} label="Link" value={current?.reachable ? 'Reachable' : 'Offline'} />
            </div>
          </section>

          <div className="dashboard-toolbar">
            <div>
              <div className="section-title"><Satellite size={16} /> Telemetry history</div>
              <div className="section-subtitle">Local samples · persisted continuously</div>
            </div>
            <div className="range-tabs" aria-label="History range">
              {RANGES.map((item) => (
                <button key={item} className={range === item ? 'active' : ''} onClick={() => setRange(item)}>
                  {item}
                </button>
              ))}
            </div>
          </div>

          <section className="chart-grid">
            <MetricChart
              title="Throughput"
              unit="Mbps"
              samples={data?.samples ?? []}
              series={[
                { key: 'down_mbps', label: 'Download', color: '#40e0c1' },
                { key: 'up_mbps', label: 'Upload', color: '#8178ff' }
              ]}
              markers={[...speedTestMarkers, ...thermalMarkers]}
              settings={data?.settings}
              yAxis={{ minMax: 100, tickSteps: [25, 50, 75, 100], targetIntervals: 4 }}
            />
            <MetricChart
              title="Latency"
              unit="ms"
              samples={data?.samples ?? []}
              series={[{ key: 'latency_ms', label: 'Latency', color: '#5ea8ff' }]}
              threshold={data?.settings.latencyThresholdMs}
              alertType="high_latency"
              settings={data?.settings}
              markers={thermalMarkers}
              yAxis={{ minMax: 200, tickStep: 50 }}
            />
            <MetricChart
              title="Drop rate"
              unit="%"
              samples={data?.samples ?? []}
              series={[{ key: 'drop_rate', label: 'Drop', color: '#ffb454' }]}
              threshold={data?.settings.dropRateThresholdPct}
              alertType="high_drop_rate"
              settings={data?.settings}
              markers={thermalMarkers}
              yAxis={{ minMax: 100, tickStep: 25 }}
            />
            <MetricChart
              title="Power draw"
              unit="W"
              samples={data?.samples ?? []}
              series={[{ key: 'power_watts', label: 'Power', color: '#ef6f9a' }]}
              markers={thermalMarkers}
              settings={data?.settings}
              yAxis={{ minMax: 50, tickStep: 10 }}
            />
          </section>

          {data && <DowntimePanel downtime={data.downtime} range={range} />}

          {data && <SunExposurePanel exposure={data.sunExposure} />}

          <ThermalRibbon buckets={data?.ribbon ?? []} range={range} />

          <section className="lower-grid">
            <EventsTable events={data?.events ?? []} settings={data?.settings ?? null} />
            <RawFlags sample={current} />
          </section>
        </main>
      </div>

      <footer className="footer">
        <span>
          <span className={`footer-led ${data?.collectorRunning ? '' : 'paused'}`} />
          {data?.collectorRunning ? 'SQLite logging active' : 'Collection paused'}
        </span>
        <span className="footer-path" title={data?.dbPath}>{data?.dbPath ?? 'Preparing database…'}</span>
        <div className="footer-actions">
          <button className="button secondary" onClick={() => void exportReport()}>
            <FileText size={15} /> PDF Report
          </button>
          <button className="button primary" onClick={() => void exportCsv()}>
            <Download size={15} /> Export CSV
          </button>
        </div>
      </footer>

      {settingsOpen && data && (
        <SettingsPanel settings={data.settings} onClose={() => setSettingsOpen(false)} onSave={saveSettings} />
      )}
      {viewerOpen && <TelemetryViewer onClose={() => setViewerOpen(false)} />}
      {insightsOpen && <DishInsightsViewer onClose={() => setInsightsOpen(false)} />}
      {speedTestOpen && (
        <SpeedTestModal
          onClose={() => {
            setSpeedTestOpen(false)
            void load(true)
          }}
        />
      )}
      {diagnosticsOpen && (
        <DiagnosticsModal dishHost={data?.settings.dishHost ?? '192.168.100.1'} onClose={() => setDiagnosticsOpen(false)} />
      )}
      {sessionsOpen && <SessionsModal onClose={() => setSessionsOpen(false)} onChanged={() => void load(true)} />}
      {debugOpen && <DebugPanel data={data} onClose={() => setDebugOpen(false)} onRefresh={() => void load()} />}
      {toast && <div className="toast">{toast}</div>}
      {!splashGone && <BootSplash faded={Boolean(data)} host={data?.settings.dishHost} />}
    </div>
  )
}

function BootSplash({ faded, host }: { faded: boolean; host?: string }): React.JSX.Element {
  return (
    <div className={`boot-splash ${faded ? 'faded' : ''}`}>
      <div className="boot-brand">
        <span className="brand-mark"><ShieldCheck size={26} /></span>
        <div>
          <div className="brand-name">HEATSHIELD</div>
          <div className="brand-kicker">STARLINK MINI OBSERVATORY</div>
        </div>
      </div>
      <div className="boot-log">
        <span>&gt; heatshield — local-first telemetry observatory</span>
        <span>&gt; opening SQLite telemetry store… ok</span>
        <span>&gt; connecting to terminal at {host ?? '192.168.100.1'}:9200…</span>
        <span>&gt; waiting for first gRPC sample<i className="boot-cursor">▊</i></span>
      </div>
    </div>
  )
}

function HeroMetric({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }): React.JSX.Element {
  return (
    <div className="hero-metric">
      <span>{icon}</span>
      <div><small>{label}</small><strong>{value}</strong></div>
    </div>
  )
}

function buildSummary(sample: StoredSample | null): { title: string; detail: string } {
  if (!sample) return { title: 'Awaiting first sample', detail: 'Heatshield is preparing the local telemetry stream.' }
  if (!sample.reachable) {
    return { title: 'Dish unreachable', detail: 'Logging continues. Heatshield will reconnect automatically on the next poll.' }
  }
  if (sample.thermal_state === 3) return { title: 'Thermal shutdown', detail: 'Critical thermal protection or lost thermal context detected.' }
  if (sample.thermal_state === 2) return { title: 'Thermal throttling', detail: 'The dish is actively reducing performance to manage heat.' }
  if (sample.thermal_state === 1) return { title: 'Thermal warning', detail: 'An unknown temperature-related flag is active.' }
  return { title: 'Systems nominal', detail: `${sample.dish_state} · no active thermal protection flags.` }
}
