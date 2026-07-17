import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Bug,
  ClipboardCopy,
  Code2,
  FolderOpen,
  Gauge,
  RefreshCw,
  RotateCw,
  Terminal,
  X
} from 'lucide-react'
import type { ApiStatus, DashboardData, DebugInfo, StoredSample } from '../../shared/types'
import { formatDuration } from '../lib/format'

type RawTab = 'dashboard' | 'sample' | 'debug' | 'api'

const TABS: { key: RawTab; label: string }[] = [
  { key: 'dashboard', label: 'Dashboard payload' },
  { key: 'sample', label: 'Current sample' },
  { key: 'debug', label: 'Runtime info' },
  { key: 'api', label: 'API status' }
]

export function DebugPanel({
  data,
  onClose,
  onRefresh
}: {
  data: DashboardData | null
  onClose: () => void
  onRefresh: () => void
}): React.JSX.Element {
  const [info, setInfo] = useState<DebugInfo | null>(null)
  const [api, setApi] = useState<ApiStatus | null>(null)
  const [tab, setTab] = useState<RawTab>('dashboard')
  const [copied, setCopied] = useState('')

  const reload = useCallback(async () => {
    const [nextInfo, nextApi] = await Promise.all([
      window.heatshield.getDebugInfo(),
      window.heatshield.getApiStatus()
    ])
    setInfo(nextInfo)
    setApi(nextApi)
  }, [])

  useEffect(() => {
    void reload()
  }, [reload])

  // Close on Escape (the global Ctrl+Shift+D toggle is owned by App).
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const copy = async (label: string, text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(label)
      setTimeout(() => setCopied((current) => (current === label ? '' : current)), 1500)
    } catch {
      setCopied('')
    }
  }

  const rawJson = ((): string => {
    switch (tab) {
      case 'dashboard':
        return stringify(redactDashboard(data))
      case 'sample':
        return stringify(data?.current ?? null)
      case 'debug':
        return stringify(info)
      case 'api':
        return stringify(api)
    }
  })()

  const bundle = stringify({
    generatedAt: new Date().toISOString(),
    debug: redactPaths(info),
    api,
    settings: data ? redactSettings(data.settings) : null,
    collector: data
      ? { running: data.collectorRunning, message: data.collectorMessage, activeSession: data.activeSession }
      : null,
    currentSample: redactSample(data?.current ?? null)
  })

  return createPortal(
    <div
      className="modal-backdrop telemetry-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section className="diag-panel debug-panel">
        <header className="insights-header speedtest-header">
          <div>
            <div className="eyebrow">POWER USER · CTRL+SHIFT+D</div>
            <h2><Bug size={20} /> Debug console</h2>
            <p>Runtime internals, raw IPC payloads, and low-level actions. Hidden from the normal UI.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close debug console"><X size={18} /></button>
        </header>

        <div className="diag-body">
          <section className="diag-card">
            <div className="insights-section-header">
              <div><h3><Terminal size={16} /> Actions</h3><p>Diagnostic controls for the running instance.</p></div>
              <button className="icon-button" onClick={() => void reload()} aria-label="Refresh debug info">
                <RefreshCw size={15} />
              </button>
            </div>
            <div className="debug-actions">
              <button className="button secondary" onClick={() => void window.heatshield.openDevTools()}>
                <Code2 size={15} /> DevTools
              </button>
              <button className="button secondary" onClick={() => void window.heatshield.revealDbFile()}>
                <FolderOpen size={15} /> Reveal database
              </button>
              <button className="button secondary" onClick={onRefresh}>
                <Gauge size={15} /> Refresh dashboard
              </button>
              <button className="button secondary" onClick={() => window.location.reload()}>
                <RotateCw size={15} /> Reload renderer
              </button>
              <button className="button primary" onClick={() => void copy('bundle', bundle)}>
                <ClipboardCopy size={15} /> {copied === 'bundle' ? 'Copied!' : 'Copy debug bundle'}
              </button>
            </div>
          </section>

          <section className="diag-card">
            <div className="insights-section-header">
              <div><h3>Runtime</h3><p>Build, environment, and process health.</p></div>
              <span className={`debug-pill ${info?.isDev ? 'dev' : ''}`}>{info?.isDev ? 'DEV' : 'PACKAGED'}</span>
            </div>
            {info ? (
              <div className="debug-grid">
                <DebugRow label="App version" value={`v${info.appVersion}`} />
                <DebugRow label="Electron" value={info.electron} />
                <DebugRow label="Chromium" value={info.chrome} />
                <DebugRow label="Node" value={info.node} />
                <DebugRow label="V8" value={info.v8} />
                <DebugRow label="Platform" value={`${info.platform} · ${info.arch}`} />
                <DebugRow label="Locale" value={info.locale} />
                <DebugRow label="Process uptime" value={formatDuration(info.processUptimeSeconds)} />
                <DebugRow label="Main RSS" value={`${(info.memoryRssBytes / 1024 / 1024).toFixed(1)} MB`} />
                <DebugRow label="Database" value={info.dbPath} mono copyable onCopy={() => void copy('db', info.dbPath)} copied={copied === 'db'} />
                <DebugRow label="User data" value={info.userDataPath} mono copyable onCopy={() => void copy('ud', info.userDataPath)} copied={copied === 'ud'} />
                <DebugRow label="Logs" value={info.logPath} mono copyable onCopy={() => void copy('logs', info.logPath)} copied={copied === 'logs'} />
              </div>
            ) : (
              <div className="insights-empty">Loading runtime info…</div>
            )}
          </section>

          <section className="diag-card">
            <div className="insights-section-header">
              <div><h3>Local API server</h3><p>Read-only HTTP endpoint (Settings → API).</p></div>
              <span className={`debug-pill ${api?.running ? 'ok' : ''}`}>{api?.running ? 'RUNNING' : 'OFF'}</span>
            </div>
            {api ? (
              <div className="debug-grid">
                <DebugRow label="Base URL" value={api.baseUrl ?? '—'} mono />
                <DebugRow label="Port" value={api.port !== null ? String(api.port) : '—'} />
                <DebugRow label="Token" value={api.token ? `${api.token.slice(0, 6)}…` : 'none'} mono />
                {api.error && <DebugRow label="Error" value={api.error} />}
              </div>
            ) : (
              <div className="insights-empty">Loading API status…</div>
            )}
          </section>

          <section className="diag-card">
            <div className="insights-section-header">
              <div><h3>Raw payloads</h3><p>Exactly what the renderer received over IPC.</p></div>
              <button
                className="button secondary debug-copy-raw"
                onClick={() => void copy('raw', rawJson)}
              >
                <ClipboardCopy size={14} /> {copied === 'raw' ? 'Copied!' : 'Copy'}
              </button>
            </div>
            <div className="debug-tabs">
              {TABS.map((item) => (
                <button
                  key={item.key}
                  className={tab === item.key ? 'active' : ''}
                  onClick={() => setTab(item.key)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <pre className="diag-pre diag-pre-tall">{rawJson}</pre>
          </section>
        </div>
      </section>
    </div>,
    document.body
  )
}

function DebugRow({
  label,
  value,
  mono,
  copyable,
  onCopy,
  copied
}: {
  label: string
  value: string
  mono?: boolean
  copyable?: boolean
  onCopy?: () => void
  copied?: boolean
}): React.JSX.Element {
  return (
    <div className="debug-row">
      <span className="debug-row-label">{label}</span>
      <span className={`debug-row-value ${mono ? 'mono' : ''}`}>{value}</span>
      {copyable && (
        <button className="icon-button debug-row-copy" onClick={onCopy} aria-label={`Copy ${label}`}>
          {copied ? '✓' : <ClipboardCopy size={13} />}
        </button>
      )}
    </div>
  )
}

// Redact the bearer token before it can leak through a copied payload.
function redactDashboard(data: DashboardData | null): DashboardData | null {
  if (!data) return null
  return { ...data, settings: { ...data.settings, apiToken: data.settings.apiToken ? '***' : '' } }
}

// The debug bundle exists to be pasted into a bug report, so everything below
// strips the things a stranger shouldn't learn from one: the bearer token, the
// dish's GPS fix, and the OS account name embedded in every userData path.
function redactSettings(settings: DashboardData['settings']): DashboardData['settings'] {
  return {
    ...settings,
    apiToken: settings.apiToken ? '***' : '',
    manualLatitude: settings.manualLatitude === null ? null : 0,
    manualLongitude: settings.manualLongitude === null ? null : 0
  }
}

function redactSample(sample: StoredSample | null): StoredSample | null {
  if (!sample) return null
  return { ...sample, latitude: sample.latitude === null ? null : 0, longitude: sample.longitude === null ? null : 0 }
}

function redactPaths(info: DebugInfo | null): DebugInfo | null {
  if (!info) return null
  return {
    ...info,
    userDataPath: scrubHome(info.userDataPath),
    dbPath: scrubHome(info.dbPath),
    logPath: scrubHome(info.logPath)
  }
}

// C:\Users\alice\AppData\… → C:\Users\<user>\AppData\…, and the POSIX equivalents.
function scrubHome(value: string): string {
  return value
    .replace(/([A-Za-z]:\\Users\\)[^\\]+/i, '$1<user>')
    .replace(/(\/(?:home|Users)\/)[^/]+/i, '$1<user>')
}

function stringify(value: unknown): string {
  return JSON.stringify(value, null, 2)
}
