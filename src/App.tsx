import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  CircleDot,
  Database,
  Download,
  FileText,
  Gauge,
  Info,
  Maximize2,
  Minimize2,
  Radar,
  Pause,
  Play,
  Power,
  Radio,
  RefreshCw,
  Satellite,
  Settings as SettingsIcon,
  ShieldCheck,
  Terminal,
  Wrench
} from 'lucide-react'
import type { HealthScoreBreakdown } from '../shared/score'
import type { DashboardData, DisplayMode, RangeKey, Settings, StoredSample } from '../shared/types'
import { DowntimePanel } from './components/DowntimePanel'
import { EventsTable } from './components/EventsTable'
import { MetricChart } from './components/MetricChart'
import { NotificationCenter } from './components/NotificationCenter'
import { RawFlags } from './components/RawFlags'
import { SettingsPanel } from './components/SettingsPanel'
import { StatusSidebar } from './components/StatusSidebar'
import { ThermalRibbon } from './components/ThermalRibbon'
import { TelemetryViewer } from './components/TelemetryViewer'
import { DishInsightsViewer } from './components/DishInsightsViewer'
import { SpeedTestModal } from './components/SpeedTestModal'
import { DiagnosticsModal } from './components/DiagnosticsModal'
import { SessionsModal } from './components/SessionsModal'
import { DebugPanel } from './components/DebugPanel'
import { useDragScroll } from './hooks/useDragScroll'
import { formatClock, formatDateTime, formatDuration, formatNumber } from './lib/format'

const RANGES: RangeKey[] = ['6h', '24h', '3d', '7d', '14d', '30d']

export default function App(): React.JSX.Element {
  useDragScroll()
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
  const [displayMode, setDisplayMode] = useState<DisplayMode>({ kiosk: false, fullscreen: false })
  const [appVersion, setAppVersion] = useState('')
  const [toast, setToast] = useState('')
  const [quitArmed, setQuitArmed] = useState(false)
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
    if (!quitArmed) return
    const timer = setTimeout(() => setQuitArmed(false), 4000)
    return () => clearTimeout(timer)
  }, [quitArmed])

  useEffect(() => {
    void window.heatshield.getAppVersion().then(setAppVersion)
  }, [])

  useEffect(() => {
    void window.heatshield.getDisplayMode().then(setDisplayMode)
    return window.heatshield.onDisplayModeChanged(setDisplayMode)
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

  // Kiosk and window-manager fullscreen are distinct states, but the control
  // presents them as one "is the app filling the screen" affordance.
  const immersive = displayMode.kiosk || displayMode.fullscreen

  const toggleKiosk = async (): Promise<void> => {
    setDisplayMode(await window.heatshield.setKiosk(!immersive))
  }

  const requestQuit = (): void => {
    if (!quitArmed) {
      setQuitArmed(true)
      setToast('Tap Confirm quit to stop Heatshield')
      return
    }
    void window.heatshield.quitApp()
  }

  const current = data?.current ?? null
  const sampleAge = current ? Math.max(0, Date.now() - Date.parse(current.timestamp)) : null
  const isLive = Boolean(data?.collectorRunning && current?.reachable && sampleAge !== null && sampleAge < 60_000)
  const summary = useMemo(() => buildSummary(current, data?.health ?? null), [current, data?.health])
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
        <KioskClock />
        <div className="topbar-center">
          <span className={`live-dot ${!data?.collectorRunning ? 'paused' : isLive ? 'online' : 'offline'}`} />
          <span className="topbar-status-copy">
            <span>{data?.collectorMessage ?? 'Connecting to collector…'}</span>
            {current && <span className="topbar-updated">{formatClock(current.timestamp)}</span>}
          </span>
        </div>
        <div className="topbar-actions">
          <NotificationCenter
            events={data?.events ?? []}
            settings={data?.settings}
            onViewAll={() => document.getElementById('recent-events')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          />
          <button className="icon-button topbar-action" onClick={() => void load()} aria-label="Refresh dashboard">
            <RefreshCw size={17} className={loading ? 'spin' : ''} />
            <span className="topbar-action-label">Refresh</span>
          </button>
          <button
            className={`button topbar-action ${data?.collectorRunning ? 'danger-subtle' : 'primary'}`}
            onClick={() => void toggleCollector()}
            aria-label={data?.collectorRunning ? 'Stop' : 'Start'}
          >
            {data?.collectorRunning ? <Pause size={16} /> : <Play size={16} />}
            <span className="topbar-action-label">{data?.collectorRunning ? 'Stop' : 'Start'}</span>
          </button>
          <button
            className={`button topbar-action ${data?.activeSession ? 'recording' : 'secondary'}`}
            onClick={() => setSessionsOpen(true)}
            aria-label={data?.activeSession ? `Sessions, recording ${data.activeSession.name}` : 'Sessions'}
          >
            <CircleDot size={16} />
            <span className="topbar-action-label">
              {data?.activeSession
                ? `REC ${formatDuration(Math.max(0, (Date.now() - Date.parse(data.activeSession.started_at)) / 1000))}`
                : 'Sessions'}
            </span>
          </button>
          <button className="button secondary topbar-action" onClick={() => setSpeedTestOpen(true)} aria-label="Speed test">
            <Gauge size={16} /><span className="topbar-action-label">Speed test</span>
          </button>
          <button className="button secondary topbar-action" onClick={() => setDiagnosticsOpen(true)} aria-label="Diagnostics">
            <Terminal size={16} /><span className="topbar-action-label">Diagnostics</span>
          </button>
          <button className="button secondary topbar-action" onClick={() => setViewerOpen(true)} aria-label="Telemetry">
            <Database size={16} /><span className="topbar-action-label">Telemetry</span>
          </button>
          <button className="button secondary topbar-action" onClick={() => setInsightsOpen(true)} aria-label="Insights">
            <Radar size={16} /><span className="topbar-action-label">Insights</span>
          </button>
          <button className="button secondary topbar-action" onClick={() => setSettingsOpen(true)} aria-label="Settings">
            <SettingsIcon size={16} /><span className="topbar-action-label">Settings</span>
          </button>
          <button
            className="button secondary topbar-action kiosk-toggle"
            onClick={() => void toggleKiosk()}
            aria-label={immersive ? 'Exit full screen' : 'Enter full screen'}
          >
            {immersive ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
            <span className="topbar-action-label">{immersive ? 'Exit full screen' : 'Full screen'}</span>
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
          <div className={`hero-status-wrap health-${summary.tone}`}>
            <section
              className={`hero-strip health-${summary.tone}`}
              tabIndex={0}
              aria-label={`${summary.title}. Hover or focus for the system status guide.`}
              aria-describedby="hero-status-guide"
            >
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
            <HeroStatusGuide currentTitle={summary.title} />
          </div>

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

          <ThermalRibbon buckets={data?.ribbon ?? []} range={range} />

          <section className="lower-grid">
            <EventsTable events={data?.events ?? []} settings={data?.settings ?? null} recovery={data?.recovery ?? null} />
            <RawFlags sample={current} />
          </section>
        </main>
      </div>

      <footer className="footer">
        <div className="footer-left">
          <button
            className={`button quit-button ${quitArmed ? 'armed' : ''}`}
            onClick={requestQuit}
            aria-label={quitArmed ? 'Confirm quit Heatshield' : 'Quit Heatshield'}
          >
            <Power size={15} /> {quitArmed ? 'Confirm quit' : 'Quit'}
          </button>
          <span className="footer-status">
            <span className={`footer-led ${data?.collectorRunning ? '' : 'paused'}`} />
            {data?.collectorRunning ? 'SQLite logging active' : 'Collection paused'}
          </span>
        </div>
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

function KioskClock(): React.JSX.Element {
  const [iso, setIso] = useState(() => new Date().toISOString())

  useEffect(() => {
    const timer = window.setInterval(() => setIso(new Date().toISOString()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const zuluStamp = formatDateTime(iso)

  return (
    <time className="kiosk-clock" dateTime={iso} aria-label={`${zuluStamp} Zulu time`}>
      <strong>{zuluStamp}</strong>
    </time>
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

interface HeroStatusGuideItem {
  titles: string[]
  label: string
  definition: string
  solution: string
}

const HERO_STATUS_GUIDE: HeroStatusGuideItem[] = [
  {
    titles: ['SYSTEM NOMINAL', 'SYSTEM HEALTHY'],
    label: 'NOMINAL / HEALTHY',
    definition: 'Score 85–100. The link is usable; Healthy means a minor active condition is still costing points.',
    solution: 'No immediate action. Review the Health Score when Healthy replaces Nominal.'
  },
  {
    titles: ['SYSTEM DEGRADED'],
    label: 'SYSTEM DEGRADED',
    definition: 'Score 60–84. One or more active conditions are reducing link quality or reliability.',
    solution: 'Open the Health Score breakdown, then inspect the leading latency, loss, obstruction, dish-state, or native alert.'
  },
  {
    titles: ['SYSTEM ATTENTION'],
    label: 'SYSTEM ATTENTION',
    definition: 'Score below 60. The link has a severe condition or several simultaneous penalties.',
    solution: 'Confirm reachability and dish state first, clear the largest score penalties, then run Diagnostics if the cause remains unclear.'
  },
  {
    titles: ['DISH UNREACHABLE'],
    label: 'DISH UNREACHABLE',
    definition: 'The latest local gRPC poll received no response from the dish.',
    solution: 'Verify dish power and the local route to 192.168.100.1:9200; check Ethernet/Wi-Fi, firewall rules, and the configured dish host.'
  },
  {
    titles: ['THERMAL WARNING', 'THERMAL THROTTLING', 'THERMAL SHUTDOWN'],
    label: 'THERMAL PROTECTION',
    definition: 'The dish reports heat warning, active performance throttling, or a protective shutdown.',
    solution: 'Improve shade and airflow, remove nearby heat sources, verify stable power, and allow the dish to cool before judging recovery.'
  },
  {
    titles: ['AWAITING FIRST SAMPLE'],
    label: 'AWAITING FIRST SAMPLE',
    definition: 'Heatshield has not received enough telemetry to establish a current system state.',
    solution: 'Start collection, verify the dish host and gRPC port, then use Diagnostics if the first poll does not arrive.'
  }
]

function HeroStatusGuide({ currentTitle }: { currentTitle: string }): React.JSX.Element {
  return (
    <aside id="hero-status-guide" className="hero-status-guide" role="tooltip">
      <div className="hero-status-guide-head">
        <span><Info size={15} /> System status guide</span>
        <small>Current state is highlighted · health states update with the live score</small>
      </div>
      <div className="hero-status-guide-grid">
        {HERO_STATUS_GUIDE.map((item) => {
          const current = item.titles.includes(currentTitle)
          return (
            <div className={`hero-status-guide-card ${current ? 'current' : ''}`} key={item.label}>
              <div className="hero-status-guide-title">
                <strong>{item.label}</strong>
                {current && <span>CURRENT</span>}
              </div>
              <p>{item.definition}</p>
              <div className="hero-status-solution"><Wrench size={12} /><span>{item.solution}</span></div>
            </div>
          )
        })}
      </div>
    </aside>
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

type HeroTone = 'nominal' | 'degraded' | 'attention' | 'critical' | 'idle'

function buildSummary(
  sample: StoredSample | null,
  health: HealthScoreBreakdown | null
): { title: string; detail: string; tone: HeroTone } {
  if (!sample) {
    return {
      title: 'AWAITING FIRST SAMPLE',
      detail: 'Heatshield is preparing the local telemetry stream.',
      tone: 'idle'
    }
  }
  if (!sample.reachable) {
    return {
      title: 'DISH UNREACHABLE',
      detail: 'Logging continues. Heatshield will reconnect automatically on the next poll.',
      tone: 'critical'
    }
  }
  if (sample.thermal_state === 3) {
    return {
      title: 'THERMAL SHUTDOWN',
      detail: 'Critical thermal protection or lost thermal context detected.',
      tone: 'critical'
    }
  }
  if (sample.thermal_state === 2) {
    return {
      title: 'THERMAL THROTTLING',
      detail: 'The dish is actively reducing performance to manage heat.',
      tone: 'degraded'
    }
  }
  if (sample.thermal_state === 1) {
    return {
      title: 'THERMAL WARNING',
      detail: 'An unknown temperature-related flag is active.',
      tone: 'degraded'
    }
  }

  const score = health?.score ?? 100
  const primaryIssue = health?.penalties[0]?.label
  const detail = primaryIssue
    ? `Health score ${score}/100 · ${primaryIssue}.`
    : `${sample.dish_state} · no active link or thermal issues.`

  if (score < 60) return { title: 'SYSTEM ATTENTION', detail, tone: 'attention' }
  if (score < 85) return { title: 'SYSTEM DEGRADED', detail, tone: 'degraded' }
  if (primaryIssue) return { title: 'SYSTEM HEALTHY', detail, tone: 'nominal' }
  return { title: 'SYSTEM NOMINAL', detail, tone: 'nominal' }
}
