import { useCallback, useEffect, useState } from 'react'
import { CircleDot, FileText, Square, X } from 'lucide-react'
import type { SessionSummary } from '../../shared/types'
import { formatDateTime, formatDuration, formatNumber } from '../lib/format'
import { useDialogFocus } from '../lib/useDialogFocus'

const REFRESH_MS = 5_000

export function SessionsModal({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }): React.JSX.Element {
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  // 1 s tick so the active session's duration counts up live.
  const [, setTick] = useState(0)
  const dialogRef = useDialogFocus<HTMLElement>(onClose)

  const load = useCallback(async () => {
    try {
      setSessions(await window.heatshield.listSessions())
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
    const refresh = setInterval(() => void load(), REFRESH_MS)
    const ticker = setInterval(() => setTick((value) => value + 1), 1000)
    return () => {
      clearInterval(refresh)
      clearInterval(ticker)
    }
  }, [load])

  const active = sessions.find((session) => session.ended_at === null) ?? null

  const start = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    try {
      await window.heatshield.startSession(name)
      setName('')
      await load()
      onChanged()
    } finally {
      setBusy(false)
    }
  }

  const stop = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    try {
      await window.heatshield.stopSession()
      await load()
      onChanged()
    } finally {
      setBusy(false)
    }
  }

  const exportPdf = async (session: SessionSummary): Promise<void> => {
    const result = await window.heatshield.exportSessionPdf(session.id)
    if (!result.canceled) setNotice(`Report saved · ${result.findings ?? 0} findings / ${result.samples ?? 0} samples`)
  }

  return (
    <div className="modal-backdrop telemetry-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <section ref={dialogRef} className="diag-panel sessions-panel" role="dialog" aria-modal="true" aria-label="Sessions" tabIndex={-1}>
        <header className="insights-header speedtest-header">
          <div>
            <div className="eyebrow">FIELD RECORDINGS</div>
            <h2><CircleDot size={20} /> Sessions</h2>
            <p>Named recordings over the continuous log — summaries, reports, and GPS points per session.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close sessions"><X size={18} /></button>
        </header>

        <div className="diag-body">
          {active ? (
            <div className="session-active-banner">
              <span className="session-rec-dot" />
              <div>
                <strong>{active.name}</strong>
                <small>
                  Recording {liveDuration(active)} · {active.sampleCount} samples ·{' '}
                  {active.gpsPointCount > 0 ? `${active.gpsPointCount} GPS points` : 'no GPS fix'}
                </small>
              </div>
              <button className="button danger-subtle" disabled={busy} onClick={() => void stop()}>
                <Square size={15} /> Stop
              </button>
            </div>
          ) : (
            <div className="session-start-row">
              <input
                value={name}
                placeholder="Session name · e.g. Fort Irwin rooftop test"
                maxLength={80}
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => event.key === 'Enter' && void start()}
              />
              <button className="button primary" disabled={busy} onClick={() => void start()}>
                <CircleDot size={15} /> Start recording
              </button>
            </div>
          )}

          {notice && <div className="session-notice">{notice}</div>}

          <section className="diag-card">
            <div className="insights-section-header">
              <div><h3>Session history</h3><p>Averages and peaks are computed over each session’s sample window.</p></div>
              <span className="count-badge">{sessions.length}</span>
            </div>
            {loading && <div className="insights-empty">Loading sessions…</div>}
            {!loading && sessions.length === 0 && (
              <div className="insights-empty">No sessions recorded yet — start one above before a field test.</div>
            )}
            {sessions.length > 0 && (
              <div className="session-table">
                <div className="session-row session-head">
                  <span>Session</span>
                  <span>Duration</span>
                  <span>Samples</span>
                  <span>Reach</span>
                  <span>Avg ↓ / peak</span>
                  <span>Avg lat / peak</span>
                  <span>Power avg</span>
                  <span>GPS</span>
                  <span />
                </div>
                {sessions.map((session) => (
                  <div className={`session-row ${session.ended_at === null ? 'recording' : ''}`} key={session.id}>
                    <span className="session-name">
                      <strong>{session.name}</strong>
                      <small>{formatDateTime(session.started_at)}</small>
                    </span>
                    <span>{session.ended_at === null ? liveDuration(session) : formatDuration(session.durationSeconds)}</span>
                    <span>{session.sampleCount}</span>
                    <span>{formatNumber(session.reachablePct, 0, '%')}</span>
                    <span>{formatNumber(session.avgDownMbps, 1)} / {formatNumber(session.maxDownMbps, 1)} Mbps</span>
                    <span>{formatNumber(session.avgLatencyMs, 0)} / {formatNumber(session.maxLatencyMs, 0)} ms</span>
                    <span>{formatNumber(session.avgPowerWatts, 1, ' W')}</span>
                    <span>{session.gpsPointCount > 0 ? session.gpsPointCount : '—'}</span>
                    <span>
                      <button className="icon-button" title="Export session PDF report" onClick={() => void exportPdf(session)}>
                        <FileText size={14} />
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </section>
    </div>
  )
}

function liveDuration(session: SessionSummary): string {
  return formatDuration(Math.max(0, (Date.now() - Date.parse(session.started_at)) / 1000))
}
