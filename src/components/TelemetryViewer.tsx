import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Database, X } from 'lucide-react'
import type { SamplePage, StoredSample, ViewerRangeKey } from '../../shared/types'
import { formatDateTime, formatDuration, formatNumber } from '../lib/format'
import { useDialogFocus } from '../lib/useDialogFocus'

const RANGES: Array<{ key: ViewerRangeKey; label: string }> = [
  { key: '6h', label: '6 hours' },
  { key: '24h', label: '24 hours' },
  { key: '3d', label: '3 days' },
  { key: '7d', label: '7 days' },
  { key: '14d', label: '14 days' },
  { key: '30d', label: '30 days' },
  { key: 'all', label: 'All recorded' }
]

export function TelemetryViewer({ onClose }: { onClose: () => void }): React.JSX.Element {
  const [range, setRange] = useState<ViewerRangeKey>('all')
  const [page, setPage] = useState(0)
  const [result, setResult] = useState<SamplePage | null>(null)
  const [selected, setSelected] = useState<StoredSample | null>(null)
  const [loading, setLoading] = useState(true)
  const pageSize = 50
  const dialogRef = useDialogFocus<HTMLElement>(onClose)

  useEffect(() => {
    let active = true
    setLoading(true)
    void window.heatshield
      .getSamples(range, page, pageSize)
      .then((value) => {
        if (active) setResult(value)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [range, page])

  const pages = Math.max(1, Math.ceil((result?.total ?? 0) / pageSize))

  return (
    <div
      className="modal-backdrop telemetry-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <section ref={dialogRef} className="telemetry-viewer" role="dialog" aria-modal="true" aria-label="Recorded telemetry" tabIndex={-1}>
        <header className="telemetry-header">
          <div>
            <div className="eyebrow">SQLITE ARCHIVE</div>
            <h2><Database size={19} /> Recorded telemetry</h2>
            <p>Browse every persisted sample. Select a row to inspect its flags and original gRPC payload.</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close telemetry viewer"><X size={18} /></button>
        </header>

        <div className="telemetry-controls">
          <div className="range-tabs">
            {RANGES.map((item) => (
              <button
                key={item.key}
                className={range === item.key ? 'active' : ''}
                onClick={() => {
                  setRange(item.key)
                  setPage(0)
                  setSelected(null)
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
          <span>{result?.total.toLocaleString() ?? '—'} samples</span>
        </div>

        <div className={`telemetry-body ${selected ? 'with-detail' : ''}`}>
          <div className="telemetry-table-wrap">
            <table className="telemetry-table">
              <thead>
                <tr>
                  <th>Timestamp</th><th>Link</th><th>State</th><th>Down</th><th>Up</th>
                  <th>Latency</th><th>Drop</th><th>Power</th><th>Thermal</th>
                </tr>
              </thead>
              <tbody>
                {loading && <tr><td colSpan={9} className="empty-cell">Loading samples…</td></tr>}
                {!loading && result?.samples.length === 0 && (
                  <tr><td colSpan={9} className="empty-cell">No samples in this range</td></tr>
                )}
                {!loading && result?.samples.map((sample) => (
                  <tr
                    key={sample.id}
                    className={selected?.id === sample.id ? 'selected' : ''}
                    onClick={() => setSelected(sample)}
                  >
                    <td>{formatDateTime(sample.timestamp)}</td>
                    <td><span className={`sample-link ${sample.reachable ? 'up' : 'down'}`}>{sample.reachable ? 'UP' : 'DOWN'}</span></td>
                    <td>{sample.dish_state}</td>
                    <td>{formatNumber(sample.down_mbps, 1)}</td>
                    <td>{formatNumber(sample.up_mbps, 1)}</td>
                    <td>{formatNumber(sample.latency_ms, 0, ' ms')}</td>
                    <td>{formatNumber(sample.drop_rate, 2, '%')}</td>
                    <td>{formatNumber(sample.power_watts, 1, ' W')}</td>
                    <td><span className={`thermal-badge thermal-badge-${sample.thermal_state}`}>{thermalLabel(sample.thermal_state)}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {selected && (
            <aside className="sample-detail">
              <div className="sample-detail-header">
                <div><small>SAMPLE #{selected.id}</small><strong>{formatDateTime(selected.timestamp)}</strong></div>
                <button className="icon-button" onClick={() => setSelected(null)}><X size={15} /></button>
              </div>
              <div className="detail-grid">
                <Detail label="Uptime" value={formatDuration(selected.uptime_seconds)} />
                <Detail label="Obstruction" value={formatNumber(selected.obstruction_pct, 3, '%')} />
                <Detail label="Temperature" value={formatNumber(selected.temperature_celsius, 1, ' °C')} />
                <Detail label="Thermal state" value={thermalLabel(selected.thermal_state)} />
              </div>
              <h3>Flags</h3>
              <pre>{JSON.stringify(selected.flags, null, 2)}</pre>
              <h3>Original payload</h3>
              <pre>{JSON.stringify(selected.raw, null, 2)}</pre>
            </aside>
          )}
        </div>

        <footer className="telemetry-pagination">
          <span>Page {page + 1} of {pages}</span>
          <div>
            <button className="button secondary" disabled={page === 0} onClick={() => setPage((value) => value - 1)}>
              <ChevronLeft size={15} /> Previous
            </button>
            <button className="button secondary" disabled={page + 1 >= pages} onClick={() => setPage((value) => value + 1)}>
              Next <ChevronRight size={15} />
            </button>
          </div>
        </footer>
      </section>
    </div>
  )
}

function Detail({ label, value }: { label: string; value: string }): React.JSX.Element {
  return <div><small>{label}</small><strong>{value}</strong></div>
}

function thermalLabel(state: number): string {
  return ['Nominal', 'Warning', 'Throttle', 'Shutdown'][state] ?? 'Unknown'
}
