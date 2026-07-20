import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import {
  ALERT_RULES,
  isNativeAlertType,
  nativeAlertInfoForType,
  type AlertRule,
  type AlertType
} from '../../shared/alertRules'
import type { EventRecord, Settings, StoredSpeedTest } from '../../shared/types'
import { formatDateTime, formatDuration, formatNumber } from '../lib/format'
import { METRIC_EXPLAINERS, type MetricId } from '../lib/explainers'
import { useDialogFocus } from '../lib/useDialogFocus'

// What a clicked chart marker opens: the persisted record behind the flag.
export type ChartMarkerDetail =
  | { type: 'alert-event'; event: EventRecord }
  | { type: 'speed-test'; test: StoredSpeedTest }

// Alert facts (severity, trigger, hysteresis) render straight from the same
// rule table the alert engine runs, so this block cannot describe behavior
// the engine doesn't have.
export function AlertRuleBlock({ rule, settings }: { rule: AlertRule; settings: Settings }): React.JSX.Element {
  const seconds = rule.required * settings.pollIntervalSeconds
  const threshold = rule.threshold?.(settings)
  return (
    <div className="alert-rule-block">
      <div className="alert-rule-head">
        <span className={`severity-chip ${rule.severity}`}>{rule.severity}</span>
        <strong>{rule.title}</strong>
      </div>
      <p>
        <b>Triggers:</b> {rule.trigger(settings)}
      </p>
      {threshold && (
        <p>
          <b>Threshold:</b> {threshold.value} {threshold.unit} — “{threshold.settingLabel}” in Settings.
        </p>
      )}
      <p>
        <b>Hysteresis:</b>{' '}
        {rule.required === 1
          ? 'Opens on a single failing sample.'
          : `Opens after ${rule.required} consecutive failing samples (about ${seconds} s at the current ${settings.pollIntervalSeconds} s poll interval), and the event is backdated to the first of them.`}{' '}
        {rule.clears}
      </p>
    </div>
  )
}

export function MetricExplainerModal({
  metricId,
  settings,
  onClose
}: {
  metricId: MetricId
  settings: Settings
  onClose: () => void
}): React.JSX.Element {
  const explainer = METRIC_EXPLAINERS[metricId]
  return (
    <ExplainerShell title={explainer.title} kicker="LIVE STATUS METRIC" onClose={onClose}>
      <section className="explainer-section">
        <h3>What it means</h3>
        <p>{explainer.what}</p>
      </section>
      <section className="explainer-section">
        <h3>Where it comes from</h3>
        {explainer.sourceField && (
          <p className="explainer-field-row">
            <code className="explainer-field">{explainer.sourceField}</code>
          </p>
        )}
        <p>{explainer.sourceNote}</p>
      </section>
      <section className="explainer-section">
        <h3>Reading it</h3>
        <div className="good-bad">
          <div className="good-box">
            <b>Good</b>
            <p>{explainer.good}</p>
          </div>
          <div className={explainer.badTone === 'notice' ? 'notice-box' : 'bad-box'}>
            <b>{explainer.badTone === 'notice' ? 'Notice' : 'Bad'}</b>
            <p>{explainer.bad}</p>
          </div>
        </div>
      </section>
      <section className="explainer-section">
        <h3>Alerts</h3>
        {explainer.alertTypes.length === 0 ? (
          <p>No alert rule watches this metric.</p>
        ) : (
          explainer.alertTypes.map((type) => <AlertRuleBlock key={type} rule={ALERT_RULES[type]} settings={settings} />)
        )}
      </section>
      {explainer.footnote && <p className="explainer-footnote">{explainer.footnote}</p>}
    </ExplainerShell>
  )
}

export function AlertExplainerModal({
  alertType,
  settings,
  onClose
}: {
  alertType: AlertType
  settings: Settings
  onClose: () => void
}): React.JSX.Element {
  const rule = ALERT_RULES[alertType]
  const threshold = rule.threshold?.(settings)
  return (
    <ExplainerShell title={`ALERT ${threshold ? `${threshold.value} ${threshold.unit}` : ''}`.trim()} kicker="CHART ALERT LINE" onClose={onClose}>
      <section className="explainer-section">
        <p>
          The dashed line marks the {threshold ? `“${threshold.settingLabel}”` : 'alert threshold'} configured in
          Settings. Crossing it does not fire an alert by itself — the rule below decides when an event opens.
        </p>
      </section>
      <section className="explainer-section">
        <h3>Rule</h3>
        <AlertRuleBlock rule={rule} settings={settings} />
      </section>
      <section className="explainer-section">
        <h3>When it fires</h3>
        <p>
          The event appears in the Events table, is stored locally for reports, and
          {rule.severity === 'warning'
            ? ' stays in-app (warnings do not trigger OS notifications).'
            : ' also raises an OS notification.'}
        </p>
      </section>
    </ExplainerShell>
  )
}

export function MarkerDetailModal({
  detail,
  settings,
  onClose
}: {
  detail: ChartMarkerDetail
  settings?: Settings
  onClose: () => void
}): React.JSX.Element {
  if (detail.type === 'speed-test') {
    const test = detail.test
    return (
      <ExplainerShell title="Speed test result" kicker="CHART MARKER" onClose={onClose}>
        <section className="explainer-section">
          <div className="detail-grid">
            <div><small>When</small><strong>{formatDateTime(test.timestamp)}</strong></div>
            <div><small>Server</small><strong>{test.server || '—'}</strong></div>
            <div><small>Download</small><strong>{formatNumber(test.downloadMbps, 1, ' Mbps')}</strong></div>
            <div><small>Upload</small><strong>{formatNumber(test.uploadMbps, 1, ' Mbps')}</strong></div>
            <div><small>Latency</small><strong>{formatNumber(test.latencyMs, 0, ' ms')}</strong></div>
            <div><small>Jitter</small><strong>{formatNumber(test.jitterMs, 1, ' ms')}</strong></div>
          </div>
        </section>
        <section className="explainer-section">
          <p>
            Measured from this computer over HTTP, so it includes your LAN hop and anything else this
            machine was doing — not a pure dish capability test.
          </p>
        </section>
      </ExplainerShell>
    )
  }

  const event = detail.event
  const rule = (ALERT_RULES as Partial<Record<string, AlertRule>>)[event.type]
  const native = isNativeAlertType(event.type) ? nativeAlertInfoForType(event.type) : null
  const durationSeconds =
    event.duration_seconds ?? Math.max(0, (Date.now() - Date.parse(event.started_at)) / 1000)
  return (
    <ExplainerShell title={rule?.title ?? native?.title ?? event.type} kicker="ALERT EVENT" onClose={onClose}>
      <section className="explainer-section">
        <div className="alert-rule-head">
          <span className={`severity-chip ${event.severity}`}>{event.severity}</span>
          <span className={`event-status ${event.ended_at ? 'closed' : 'open'}`}>
            {event.ended_at ? 'Closed' : 'Still open'}
          </span>
        </div>
        <p>{event.message}</p>
      </section>
      <section className="explainer-section">
        <h3>Timeline</h3>
        <div className="detail-grid">
          <div><small>Started</small><strong>{formatDateTime(event.started_at)}</strong></div>
          <div>
            <small>Ended</small>
            <strong>{event.ended_at ? formatDateTime(event.ended_at) : 'Still open'}</strong>
          </div>
          <div>
            <small>{event.ended_at ? 'Duration' : 'Open for'}</small>
            <strong>{formatDuration(durationSeconds)}</strong>
          </div>
          <div><small>Event ID</small><strong>#{event.id}</strong></div>
        </div>
      </section>
      {rule && settings && (
        <section className="explainer-section">
          <h3>The rule that fired</h3>
          <AlertRuleBlock rule={rule} settings={settings} />
        </section>
      )}
      {native && (
        <section className="explainer-section">
          <h3>Native Starlink alert</h3>
          <div className="detail-grid">
            <div><small>Flag</small><strong>{native.name}</strong></div>
            <div><small>Recognition</small><strong>{native.known ? 'Known' : 'New or unmapped'}</strong></div>
          </div>
          <p>
            This event comes directly from a live Starlink dish alert flag in the local gRPC status payload.
            Heatshield records it for any model that exposes the flag, including names it has not seen before.
          </p>
          <p>
            It opens on the first sample where the flag is active and closes on the first later sample where the flag
            is no longer present.
          </p>
        </section>
      )}
    </ExplainerShell>
  )
}

function ExplainerShell({
  title,
  kicker,
  onClose,
  children
}: {
  title: string
  kicker: string
  onClose: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const dialogRef = useDialogFocus<HTMLDivElement>(onClose)
  // Portal to <body>: these modals open from inside the sidebar (a sticky
  // stacking context) and chart panels, where a fixed backdrop would paint
  // beneath later positioned elements — the charts drew on top of the dialog.
  return createPortal(
    <div className="modal-backdrop explainer-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        className="explainer-panel"
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        aria-label={`${title} explanation`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="explainer-header">
          <div>
            <div className="eyebrow">{kicker}</div>
            <h2>{title}</h2>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close explanation">
            <X size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body
  )
}
