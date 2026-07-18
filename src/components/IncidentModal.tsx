import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { cooldownSeconds, incidentWindow } from '../../shared/incidents'
import type { EventRecord, IncidentData, Settings } from '../../shared/types'
import { eventTitle } from '../lib/events'
import { formatDateTime, formatDuration } from '../lib/format'
import { useDialogFocus } from '../lib/useDialogFocus'
import { MetricChart } from './MetricChart'

// Forensics view for one alert event: the telemetry on either side of it, how
// long it took to clear, and the other events that overlapped the same window.
export function IncidentModal({
  event,
  settings,
  onClose
}: {
  event: EventRecord
  settings?: Settings | null
  onClose: () => void
}): React.JSX.Element {
  const [data, setData] = useState<IncidentData | null>(null)
  const [error, setError] = useState('')
  const dialogRef = useDialogFocus<HTMLDivElement>(onClose)

  useEffect(() => {
    let active = true
    const bounds = incidentWindow(event)
    const startIso = new Date(bounds.startMs).toISOString()
    const endIso = new Date(bounds.endMs).toISOString()
    setData(null)
    setError('')
    void (async () => {
      try {
        const result = await window.heatshield.getIncident(startIso, endIso)
        if (active) setData(result)
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : String(loadError))
      }
    })()
    return () => {
      active = false
    }
  }, [event])

  const samples = data?.samples ?? []
  const windowEvents = data?.events ?? []
  const markers = windowEvents
    .filter((item) => item.type === 'thermal_shutdown' || item.type === 'thermal_throttle')
    .map((item) => ({
      timestamp: item.started_at,
      kind: item.type === 'thermal_shutdown' ? ('shutdown' as const) : ('throttle' as const),
      label: `${eventTitle(item)} · ${formatDateTime(item.started_at)}`
    }))
  const siblings = windowEvents
    .filter((item) => item.id !== event.id)
    .sort((left, right) => Date.parse(left.started_at) - Date.parse(right.started_at))
  const cooldown = cooldownSeconds(event)

  return createPortal(
    <div className="modal-backdrop explainer-backdrop" onClick={onClose}>
      <div ref={dialogRef} className="explainer-panel incident-panel" role="dialog" aria-modal="true" tabIndex={-1} aria-label={`${eventTitle(event)} incident`} onClick={(e) => e.stopPropagation()}>
        <div className="explainer-header">
          <div>
            <div className="eyebrow">INCIDENT FORENSICS</div>
            <h2>{eventTitle(event)}</h2>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close incident"><X size={16} /></button>
        </div>

        <section className="explainer-section">
          <div className="detail-grid">
            <div><small>Started</small><strong>{formatDateTime(event.started_at)}</strong></div>
            <div><small>Ended</small><strong>{event.ended_at ? formatDateTime(event.ended_at) : 'Still open'}</strong></div>
            <div>
              <small>{event.type === 'thermal_shutdown' ? 'Cooldown' : 'Recovery'}</small>
              <strong>{cooldown === null ? 'Not yet recovered' : formatDuration(cooldown)}</strong>
            </div>
            <div><small>Severity</small><strong className={`sev-${event.severity}`}>{event.severity}</strong></div>
          </div>
        </section>

        <section className="explainer-section">
          <h3>Telemetry around the incident</h3>
          {error ? (
            <p className="incident-empty">Could not load incident telemetry: {error}</p>
          ) : !data ? (
            <p className="incident-empty">Loading telemetry…</p>
          ) : samples.length === 0 ? (
            <p className="incident-empty">No samples were recorded in this window — Heatshield may not have been collecting.</p>
          ) : (
            <div className="incident-charts">
              <MetricChart title="Throughput" unit="Mbps" samples={samples} markers={markers} settings={settings ?? undefined}
                series={[{ key: 'down_mbps', label: 'Download', color: '#40e0c1' }, { key: 'up_mbps', label: 'Upload', color: '#8178ff' }]}
                yAxis={{ minMax: 100, tickSteps: [25, 50, 75, 100], targetIntervals: 4 }} />
              <MetricChart title="Latency" unit="ms" samples={samples} markers={markers} settings={settings ?? undefined}
                series={[{ key: 'latency_ms', label: 'Latency', color: '#5ea8ff' }]}
                threshold={settings?.latencyThresholdMs} alertType="high_latency" yAxis={{ minMax: 200, tickStep: 50 }} />
              <MetricChart title="Drop rate" unit="%" samples={samples} markers={markers} settings={settings ?? undefined}
                series={[{ key: 'drop_rate', label: 'Drop', color: '#ffb454' }]}
                threshold={settings?.dropRateThresholdPct} alertType="high_drop_rate" yAxis={{ minMax: 100, tickStep: 25 }} />
              <MetricChart title="Power draw" unit="W" samples={samples} markers={markers} settings={settings ?? undefined}
                series={[{ key: 'power_watts', label: 'Power', color: '#ef6f9a' }]} yAxis={{ minMax: 50, tickStep: 10 }} />
            </div>
          )}
        </section>

        <section className="explainer-section">
          <h3>Other events in this window</h3>
          {siblings.length === 0 ? (
            <p className="incident-empty">This incident stood alone — no other alert events overlapped its window.</p>
          ) : (
            <ul className="incident-siblings">
              {siblings.map((item) => (
                <li key={item.id}>
                  <span className={`severity-dot ${item.severity}`} />
                  <span className="incident-sibling-title">{eventTitle(item)}</span>
                  <span className="incident-sibling-time">{formatDateTime(item.started_at)}</span>
                  <span className="incident-sibling-dur">{item.ended_at ? formatDuration(item.duration_seconds) : 'ongoing'}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>,
    document.body
  )
}
