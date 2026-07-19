import { useEffect, useMemo, useRef, useState } from 'react'
import { Bell, BellRing, Flag, MailOpen, X } from 'lucide-react'
import type { EventRecord, Settings } from '../../shared/types'
import { useLongPress } from '../hooks/useLongPress'
import { eventTitle } from '../lib/events'
import { formatDateTime, formatDuration } from '../lib/format'
import { IncidentModal } from './IncidentModal'

const PREVIEW_LIMIT = 6
const LAST_READ_EVENT_KEY = 'heatshield.notifications.lastReadEventId'
const READ_EVENT_IDS_KEY = 'heatshield.notifications.readEventIds'
const UNREAD_EVENT_IDS_KEY = 'heatshield.notifications.unreadEventIds'
const FLAGGED_EVENT_IDS_KEY = 'heatshield.notifications.flaggedEventIds'

interface NotificationContextMenu {
  event: EventRecord
  left: number
  top: number
  trigger: HTMLButtonElement
}

export function NotificationCenter({
  events,
  settings,
  onViewAll
}: {
  events: EventRecord[]
  settings?: Settings | null
  onViewAll: () => void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [selectedEvent, setSelectedEvent] = useState<EventRecord | null>(null)
  const [lastReadEventId, setLastReadEventId] = useState(readStoredEventId)
  const [readEventIds, setReadEventIds] = useState(() => readStoredEventIds(READ_EVENT_IDS_KEY))
  const [unreadEventIds, setUnreadEventIds] = useState(() => readStoredEventIds(UNREAD_EVENT_IDS_KEY))
  const [flaggedEventIds, setFlaggedEventIds] = useState(() => readStoredEventIds(FLAGGED_EVENT_IDS_KEY))
  const [contextMenu, setContextMenu] = useState<NotificationContextMenu | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popoverRef = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const recentEvents = useMemo(
    () =>
      [...events]
        .sort((left, right) => Number(flaggedEventIds.has(right.id)) - Number(flaggedEventIds.has(left.id)))
        .slice(0, PREVIEW_LIMIT),
    [events, flaggedEventIds]
  )
  const openCount = events.filter((event) => !event.ended_at).length
  const newestEventId = events.reduce((maximum, event) => Math.max(maximum, event.id), 0)
  const isUnread = (eventId: number): boolean =>
    unreadEventIds.has(eventId) || (eventId > lastReadEventId && !readEventIds.has(eventId))
  const unreadCount = events.filter((event) => isUnread(event.id)).length
  const countLabel = unreadCount > 99 ? '99+' : String(unreadCount)

  const markAllRead = (): void => {
    if (newestEventId > lastReadEventId) {
      setLastReadEventId(newestEventId)
      storeEventId(newestEventId)
    }
    if (readEventIds.size > 0) {
      setReadEventIds(new Set())
      clearStoredEventIds(READ_EVENT_IDS_KEY)
    }
    if (unreadEventIds.size > 0) {
      setUnreadEventIds(new Set())
      clearStoredEventIds(UNREAD_EVENT_IDS_KEY)
    }
  }

  // A restored/replaced database may restart event IDs. Reset the checkpoint
  // so events in that database can become unread instead of staying hidden.
  useEffect(() => {
    if (newestEventId === 0 || newestEventId >= lastReadEventId) return
    setLastReadEventId(0)
    setReadEventIds(new Set())
    setUnreadEventIds(new Set())
    setFlaggedEventIds(new Set())
    clearStoredEventId()
    clearStoredEventIds(READ_EVENT_IDS_KEY)
    clearStoredEventIds(UNREAD_EVENT_IDS_KEY)
    clearStoredEventIds(FLAGGED_EVENT_IDS_KEY)
  }, [lastReadEventId, newestEventId])

  useEffect(() => {
    if (!contextMenu) return
    requestAnimationFrame(() => menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus())
  }, [contextMenu])

  useEffect(() => {
    if (!open || selectedEvent) return

    const closeOnOutsideClick = (event: PointerEvent): void => {
      if (contextMenu && !menuRef.current?.contains(event.target as Node)) setContextMenu(null)
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      if (contextMenu) {
        const contextTrigger = contextMenu.trigger
        setContextMenu(null)
        requestAnimationFrame(() => contextTrigger.focus())
        return
      }
      setOpen(false)
      triggerRef.current?.focus()
    }

    document.addEventListener('pointerdown', closeOnOutsideClick)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsideClick)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [contextMenu, open, selectedEvent])

  const toggle = (): void => {
    if (!open) markAllRead()
    setContextMenu(null)
    setOpen((current) => !current)
  }

  const markUnread = (eventId: number): void => {
    const nextRead = new Set(readEventIds)
    nextRead.delete(eventId)
    setReadEventIds(nextRead)
    storeEventIds(READ_EVENT_IDS_KEY, nextRead)
    const next = new Set(unreadEventIds).add(eventId)
    setUnreadEventIds(next)
    storeEventIds(UNREAD_EVENT_IDS_KEY, next)
  }

  const markRead = (eventId: number): void => {
    const nextUnread = new Set(unreadEventIds)
    nextUnread.delete(eventId)
    setUnreadEventIds(nextUnread)
    storeEventIds(UNREAD_EVENT_IDS_KEY, nextUnread)

    const nextRead = new Set(readEventIds)
    if (eventId > lastReadEventId) nextRead.add(eventId)
    else nextRead.delete(eventId)
    setReadEventIds(nextRead)
    storeEventIds(READ_EVENT_IDS_KEY, nextRead)
  }

  const toggleFlag = (eventId: number): void => {
    const next = new Set(flaggedEventIds)
    if (next.has(eventId)) next.delete(eventId)
    else next.add(eventId)
    setFlaggedEventIds(next)
    storeEventIds(FLAGGED_EVENT_IDS_KEY, next)
  }

  // Shared by right-click and press-and-hold, which arrive with different
  // event objects and at different times.
  const openContextMenuAt = (
    trigger: HTMLButtonElement,
    pointerX: number,
    pointerY: number,
    item: EventRecord
  ): void => {
    const popoverBounds = popoverRef.current?.getBoundingClientRect()
    if (!popoverBounds) return
    setContextMenu({
      event: item,
      left: Math.max(8, Math.min(pointerX - popoverBounds.left, popoverBounds.width - 184)),
      top: Math.max(8, Math.min(pointerY - popoverBounds.top, popoverBounds.height - 82)),
      trigger
    })
  }

  const openContextMenu = (event: React.MouseEvent<HTMLButtonElement>, item: EventRecord): void => {
    event.preventDefault()
    event.stopPropagation()
    const triggerBounds = event.currentTarget.getBoundingClientRect()
    openContextMenuAt(
      event.currentTarget,
      event.clientX || triggerBounds.right - 8,
      event.clientY || triggerBounds.top + 12,
      item
    )
  }

  // Touch has no right-click, so press-and-hold opens the same menu.
  const longPress = useLongPress<HTMLButtonElement, EventRecord>((origin, item) =>
    openContextMenuAt(origin.target, origin.clientX, origin.clientY, item)
  )

  const closeContextMenu = (): void => {
    const contextTrigger = contextMenu?.trigger
    setContextMenu(null)
    requestAnimationFrame(() => contextTrigger?.focus())
  }

  const viewAll = (): void => {
    setOpen(false)
    onViewAll()
  }
  const openEvent = (event: EventRecord): void => {
    markRead(event.id)
    setContextMenu(null)
    setOpen(false)
    setSelectedEvent(event)
  }
  const closeEvent = (): void => {
    setSelectedEvent(null)
    requestAnimationFrame(() => triggerRef.current?.focus())
  }

  return (
    <div className="notification-center" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={`icon-button notification-trigger ${open ? 'active' : ''}`}
        onClick={toggle}
        aria-label={`Event notifications: ${unreadCount} unread`}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls="notification-popover"
      >
        <Bell size={17} />
        {unreadCount > 0 && <span className="notification-count" aria-hidden="true">{countLabel}</span>}
      </button>

      {open && (
        <div ref={popoverRef} id="notification-popover" className="notification-popover" role="dialog" aria-label="Recent event notifications">
          <div className="notification-head">
            <div>
              <span className="eyebrow">EVENT CENTER</span>
              <strong>What happened</strong>
              <small>
                {events.length === 0
                  ? 'No persisted alert events'
                  : `${events.length} recent event${events.length === 1 ? '' : 's'}${openCount ? ` · ${openCount} ongoing` : ''}`}
              </small>
            </div>
            <button type="button" className="notification-close" onClick={() => setOpen(false)} aria-label="Close event center">
              <X size={15} />
            </button>
          </div>

          <div className="notification-list">
            {recentEvents.length === 0 ? (
              <div className="notification-empty">
                <BellRing size={22} />
                <strong>All quiet</strong>
                <span>Alerts will appear here when Heatshield detects a change.</span>
              </div>
            ) : (
              recentEvents.map((event) => {
                const unread = isUnread(event.id)
                const flagged = flaggedEventIds.has(event.id)
                return (
                <button
                  type="button"
                  className={`notification-item ${unread ? 'unread' : ''} ${flagged ? 'flagged' : ''}`}
                  key={event.id}
                  // A touch release still delivers a click after the hold has
                  // opened the menu; that click must not also open the event.
                  onClick={() => {
                    if (longPress.consumeTriggered()) return
                    openEvent(event)
                  }}
                  onContextMenu={(contextEvent) => openContextMenu(contextEvent, event)}
                  {...longPress.handlersFor(event)}
                  aria-haspopup="menu"
                  aria-label={`Open details for ${eventTitle(event)}${unread ? ', unread' : ''}${flagged ? ', flagged' : ''}. Press and hold or right-click for options.`}
                >
                  <span className={`severity-dot ${event.severity}`} />
                  <span className="notification-item-body">
                    <span className="notification-item-title">
                      <strong>{eventTitle(event)}</strong>
                      <span className="notification-item-state">
                        {flagged && <Flag size={11} fill="currentColor" aria-label="Flagged" />}
                        <i className={`event-status ${event.ended_at ? 'closed' : 'open'}`}>
                          {event.ended_at ? 'Closed' : 'Open'}
                        </i>
                      </span>
                    </span>
                    <span className="notification-message">{event.message}</span>
                    <span className="notification-meta">
                      {formatDateTime(event.started_at)}
                      <i>·</i>
                      {event.ended_at ? formatDuration(event.duration_seconds) : 'Ongoing'}
                    </span>
                  </span>
                </button>
                )
              })
            )}
          </div>

          {events.length > 0 && (
            <button type="button" className="notification-view-all" onClick={viewAll}>
              View all recent events
            </button>
          )}

          {contextMenu && (
            <div
              ref={menuRef}
              className="notification-context-menu"
              role="menu"
              aria-label={`Actions for ${eventTitle(contextMenu.event)}`}
              style={{ left: contextMenu.left, top: contextMenu.top }}
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  if (isUnread(contextMenu.event.id)) {
                    markRead(contextMenu.event.id)
                  } else {
                    markUnread(contextMenu.event.id)
                  }
                  closeContextMenu()
                }}
              >
                <MailOpen size={13} />
                {isUnread(contextMenu.event.id)
                  ? 'Mark as read'
                  : 'Mark as unread'}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  toggleFlag(contextMenu.event.id)
                  closeContextMenu()
                }}
              >
                <Flag size={13} fill={flaggedEventIds.has(contextMenu.event.id) ? 'currentColor' : 'none'} />
                {flaggedEventIds.has(contextMenu.event.id) ? 'Remove flag' : 'Flag event'}
              </button>
            </div>
          )}
        </div>
      )}

      {selectedEvent && (
        <IncidentModal event={selectedEvent} settings={settings} onClose={closeEvent} />
      )}
    </div>
  )
}

function readStoredEventId(): number {
  try {
    const value = Number(localStorage.getItem(LAST_READ_EVENT_KEY))
    return Number.isSafeInteger(value) && value > 0 ? value : 0
  } catch {
    return 0
  }
}

function storeEventId(eventId: number): void {
  try {
    localStorage.setItem(LAST_READ_EVENT_KEY, String(eventId))
  } catch {
    // Storage can be unavailable in locked-down environments; the in-memory
    // checkpoint still gives the correct behavior for the current session.
  }
}

function clearStoredEventId(): void {
  try {
    localStorage.removeItem(LAST_READ_EVENT_KEY)
  } catch {
    // See storeEventId: the in-memory value remains authoritative this run.
  }
}

function readStoredEventIds(key: string): Set<number> {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter((value): value is number => Number.isSafeInteger(value) && value > 0))
  } catch {
    return new Set()
  }
}

function storeEventIds(key: string, eventIds: Set<number>): void {
  try {
    if (eventIds.size === 0) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify([...eventIds]))
  } catch {
    // In-memory state still works for the current session.
  }
}

function clearStoredEventIds(key: string): void {
  try {
    localStorage.removeItem(key)
  } catch {
    // In-memory state still works for the current session.
  }
}
