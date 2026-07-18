import { useCallback, useEffect, useState } from 'react'
import { Activity, Globe, Layers, Network, RefreshCw, Terminal, X } from 'lucide-react'
import { validateHost, waterfallSegments } from '../../shared/diagnostics'
import type { DnsLookupResult, LatencyWaterfall, PingRunResult } from '../../shared/types'
import { formatNumber } from '../lib/format'
import { useDialogFocus } from '../lib/useDialogFocus'

type BusyTool = 'ping' | 'traceroute' | 'dns' | null

export function DiagnosticsModal({ onClose, dishHost }: { onClose: () => void; dishHost: string }): React.JSX.Element {
  const [host, setHost] = useState('8.8.8.8')
  const [busy, setBusy] = useState<BusyTool>(null)
  const [waterfall, setWaterfall] = useState<LatencyWaterfall | null>(null)
  const [waterfallLoading, setWaterfallLoading] = useState(true)
  const [pingLines, setPingLines] = useState<string[]>([])
  const [pingResult, setPingResult] = useState<PingRunResult | null>(null)
  const [traceLines, setTraceLines] = useState<string[]>([])
  const [traceDone, setTraceDone] = useState(false)
  const [dns, setDns] = useState<DnsLookupResult | null>(null)
  const [toolError, setToolError] = useState('')
  const hostError = validateHost(host)

  useEffect(() => {
    return window.heatshield.onDiagnosticLine(({ tool, line }) => {
      if (tool === 'ping') setPingLines((lines) => [...lines, line])
      else setTraceLines((lines) => [...lines, line])
    })
  }, [])

  const loadWaterfall = useCallback(async () => {
    setWaterfallLoading(true)
    try {
      setWaterfall(await window.heatshield.getLatencyWaterfall())
    } finally {
      setWaterfallLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadWaterfall()
    return () => {
      void window.heatshield.cancelDiagnostics()
    }
  }, [loadWaterfall])

  const runTool = async (tool: Exclude<BusyTool, null>): Promise<void> => {
    if (busy || hostError) return
    setBusy(tool)
    setToolError('')
    try {
      if (tool === 'ping') {
        setPingLines([])
        setPingResult(null)
        setPingResult(await window.heatshield.runPing(host.trim()))
      } else if (tool === 'traceroute') {
        setTraceLines([])
        setTraceDone(false)
        await window.heatshield.runTraceroute(host.trim())
        setTraceDone(true)
      } else {
        setDns(null)
        setDns(await window.heatshield.lookupDns(host.trim()))
      }
    } catch (error) {
      setToolError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(null)
    }
  }

  const close = (): void => {
    void window.heatshield.cancelDiagnostics()
    onClose()
  }
  const dialogRef = useDialogFocus<HTMLElement>(close)

  return (
    <div className="modal-backdrop telemetry-backdrop" onMouseDown={(event) => event.target === event.currentTarget && close()}>
      <section ref={dialogRef} className="diag-panel" role="dialog" aria-modal="true" aria-label="Network diagnostics" tabIndex={-1}>
        <header className="insights-header speedtest-header">
          <div>
            <div className="eyebrow">NETWORK DIAGNOSTICS</div>
            <h2><Terminal size={20} /> Diagnostics</h2>
            <p>Ping, traceroute, and DNS from this computer — plus the dish’s own view of the path.</p>
          </div>
          <button className="icon-button" onClick={close} aria-label="Close diagnostics"><X size={18} /></button>
        </header>

        <div className="diag-body">
          <section className="diag-card diag-waterfall">
            <div className="insights-section-header">
              <div>
                <h3><Layers size={16} /> Latency waterfall</h3>
                <p>Where the round trip is spent: this device → dish → PoP → internet.</p>
              </div>
              <button className="icon-button" onClick={() => void loadWaterfall()} aria-label="Refresh waterfall">
                <RefreshCw size={15} className={waterfallLoading ? 'spin' : ''} />
              </button>
            </div>
            {waterfall && (
              <div className="waterfall-rows">
                <WaterfallRow label={`Terminal · ${dishHost}`} value={waterfall.lanMs} max={waterfallMax(waterfall)} color="var(--cyan)" />
                <WaterfallRow label="PoP · reported by dish" value={waterfall.popMs} max={waterfallMax(waterfall)} color="var(--blue)" />
                <WaterfallRow label={`Internet · ${waterfall.internetTarget}`} value={waterfall.internetMs} max={waterfallMax(waterfall)} color="var(--violet)" />
                <div className="waterfall-note">
                  {waterfallSegments(waterfall).popToInternetMs !== null
                    ? `≈ ${formatNumber(waterfallSegments(waterfall).popToInternetMs, 1, ' ms')} spent between the PoP and the internet target.`
                    : 'Segment breakdown needs all three probes to succeed.'}
                </div>
              </div>
            )}
            {!waterfall && !waterfallLoading && <div className="insights-empty">Waterfall unavailable</div>}
          </section>

          <div className="diag-toolbar">
            <input
              value={host}
              onChange={(event) => setHost(event.target.value)}
              placeholder="Host or IP · e.g. 8.8.8.8 or example.com"
              spellCheck={false}
            />
            <button className="button secondary" disabled={busy !== null || !!hostError} onClick={() => void runTool('ping')}>
              <Activity size={15} /> {busy === 'ping' ? 'Pinging…' : 'Ping'}
            </button>
            <button className="button secondary" disabled={busy !== null || !!hostError} onClick={() => void runTool('traceroute')}>
              <Network size={15} /> {busy === 'traceroute' ? 'Tracing…' : 'Traceroute'}
            </button>
            <button className="button secondary" disabled={busy !== null || !!hostError} onClick={() => void runTool('dns')}>
              <Globe size={15} /> {busy === 'dns' ? 'Resolving…' : 'DNS'}
            </button>
          </div>
          {(hostError && host.trim()) || toolError ? (
            <div className="diag-error">{toolError || hostError}</div>
          ) : null}

          {(pingLines.length > 0 || pingResult) && (
            <section className="diag-card">
              <div className="insights-section-header">
                <div>
                  <h3><Activity size={16} /> Ping {pingResult?.host ?? host.trim()}</h3>
                  {pingResult?.summary && (
                    <p>
                      min {formatNumber(pingResult.summary.minMs, 1, ' ms')} · avg {formatNumber(pingResult.summary.avgMs, 1, ' ms')} ·
                      max {formatNumber(pingResult.summary.maxMs, 1, ' ms')} · loss {formatNumber(pingResult.summary.lossPct, 0, '%')}
                    </p>
                  )}
                </div>
              </div>
              <div className="diag-split">
                <div>
                  <div className="diag-pane-title">FROM THIS DEVICE</div>
                  <pre className="diag-pre">{pingLines.join('\n') || 'Waiting for output…'}</pre>
                </div>
                <div>
                  <div className="diag-pane-title">VIA STARLINK DISH</div>
                  <pre className="diag-pre">{pingResult ? (pingResult.dishResponse ?? pingResult.dishError ?? '—') : 'Running…'}</pre>
                </div>
              </div>
            </section>
          )}

          {(traceLines.length > 0 || busy === 'traceroute') && (
            <section className="diag-card">
              <div className="insights-section-header">
                <div><h3><Network size={16} /> Traceroute {host.trim()}</h3>{traceDone && <p>Complete</p>}</div>
              </div>
              <pre className="diag-pre diag-pre-tall">{traceLines.join('\n') || 'Waiting for output…'}</pre>
            </section>
          )}

          {dns && (
            <section className="diag-card">
              <div className="insights-section-header">
                <div>
                  <h3><Globe size={16} /> DNS {dns.host}</h3>
                  <p>
                    Resolvers {dns.servers.join(', ') || '—'} · {formatNumber(dns.timeMs, 0, ' ms')}
                  </p>
                </div>
              </div>
              {dns.error ? (
                <div className="diag-error">{dns.error}</div>
              ) : (
                <div className="dns-records">
                  {dns.records.map((record, index) => (
                    <div className="dns-record" key={`${record.type}-${record.value}-${index}`}>
                      <span>{record.type}</span>
                      <code>{record.value}</code>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      </section>
    </div>
  )
}

function WaterfallRow({
  label,
  value,
  max,
  color
}: {
  label: string
  value: number | null
  max: number
  color: string
}): React.JSX.Element {
  const width = value === null ? 0 : Math.max(2, (value / max) * 100)
  return (
    <div className="waterfall-row">
      <span className="waterfall-label">{label}</span>
      <div className="waterfall-track">
        <div className="waterfall-bar" style={{ width: `${width}%`, background: color }} />
      </div>
      <span className="waterfall-value">{value === null ? 'unreachable' : `${value.toFixed(1)} ms`}</span>
    </div>
  )
}

function waterfallMax(waterfall: LatencyWaterfall): number {
  return Math.max(1, waterfall.lanMs ?? 0, waterfall.popMs ?? 0, waterfall.internetMs ?? 0)
}
