import { useState } from 'react'
import { BellRing } from 'lucide-react'
import type { RecoverySummary } from '../../shared/incidents'
import type { EventRecord, Settings } from '../../shared/types'
import { eventTitle } from '../lib/events'
import { formatDateTime, formatDuration } from '../lib/format'
import { IncidentModal } from './IncidentModal'

export function EventsTable({
  events,
  settings,
  recovery
}: {
  events: EventRecord[]
  settings?: Settings | null
  recovery?: RecoverySummary | null
}): React.JSX.Element {
  const [selectedEvent, setSelectedEvent] = useState<EventRecord | null>(null)
  return (
    <section id="recent-events" className="panel events-panel">
      <div className="panel-header">
        <div>
          <div className="section-title"><BellRing size={16} /> Recent events</div>
          <div className="section-subtitle">{recoveryLine(recovery)}</div>
        </div>
        <span className="count-badge">{events.length}</span>
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Event</th><th>Started</th><th>Duration</th><th>Status</th></tr></thead>
          <tbody>
            {events.length === 0 && (
              <tr><td colSpan={4} className="empty-cell">No alert events yet</td></tr>
            )}
            {events.map((event) => (
              <tr key={event.id}>
                <td>
                  <button
                    type="button"
                    className="event-detail-button"
                    onClick={() => setSelectedEvent(event)}
                    aria-label={`Open details for ${eventTitle(event)}`}
                  >
                    <span className={`severity-dot ${event.severity}`} />
                    {eventTitle(event)}
                  </button>
                  <small>{event.message}</small>
                </td>
                <td>{formatDateTime(event.started_at)}</td>
                <td>{event.ended_at ? formatDuration(event.duration_seconds) : 'Ongoing'}</td>
                <td><span className={`event-status ${event.ended_at ? 'closed' : 'open'}`}>{event.ended_at ? 'Closed' : 'Open'}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {selectedEvent && (
        <IncidentModal event={selectedEvent} settings={settings} onClose={() => setSelectedEvent(null)} />
      )}
    </section>
  )
}

// Recovery headline for the panel subtitle: the "how does this dish usually
// recover" number, or the plain description when there were no shutdowns.
function recoveryLine(recovery?: RecoverySummary | null): string {
  if (!recovery || recovery.shutdownCount === 0) return 'Alert lifecycle is persisted · click a row for incident forensics'
  if (recovery.medianCooldownSeconds === null) {
    return `${recovery.shutdownCount} thermal shutdown${recovery.shutdownCount === 1 ? '' : 's'} · none recovered yet`
  }
  return `Median cooldown after shutdown: ${formatDuration(recovery.medianCooldownSeconds)} · ${recovery.shutdownCount} in range`
}
