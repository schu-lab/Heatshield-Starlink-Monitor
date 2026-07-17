import { useState } from 'react'
import { BellRing } from 'lucide-react'
import { isNativeAlertType, titleForNativeAlertType } from '../../shared/alertRules'
import type { EventRecord, Settings } from '../../shared/types'
import { formatDateTime, formatDuration } from '../lib/format'
import { MarkerDetailModal } from './ExplainerModal'

export function EventsTable({
  events,
  settings
}: {
  events: EventRecord[]
  settings?: Settings | null
}): React.JSX.Element {
  const [selectedEvent, setSelectedEvent] = useState<EventRecord | null>(null)
  return (
    <section className="panel events-panel">
      <div className="panel-header">
        <div>
          <div className="section-title"><BellRing size={16} /> Recent events</div>
          <div className="section-subtitle">Alert lifecycle is persisted across restarts</div>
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
        <MarkerDetailModal
          detail={{ type: 'alert-event', event: selectedEvent }}
          settings={settings ?? undefined}
          onClose={() => setSelectedEvent(null)}
        />
      )}
    </section>
  )
}

function eventTitle(event: EventRecord): string {
  return isNativeAlertType(event.type) ? titleForNativeAlertType(event.type) : humanize(event.type)
}

function humanize(value: string): string {
  return value.replaceAll('_', ' ').replace(/\b\w/g, (character) => character.toUpperCase())
}
