import {
  ALERT_RULES,
  ALERT_TYPES,
  evaluateAlertConditions,
  evaluateNativeAlertConditions,
  isNativeAlertType,
  titleForNativeAlertType
} from '../../shared/alertRules'
import type { AlertStreak, EventRecord, Settings, StoredSample } from '../../shared/types'

export interface AlertPersistence {
  openEvents(): EventRecord[]
  openEvent(
    type: string,
    severity: EventRecord['severity'],
    startedAt: string,
    message: string,
    openedSampleId: number
  ): EventRecord
  closeEvent(id: number, endedAt: string, closedSampleId: number): EventRecord
}

interface Condition {
  type: string
  active: boolean
  required: number
  severity: EventRecord['severity']
  message: string
}

interface RuntimeState {
  count: number
  firstTimestamp: string | null
  firstSampleId: number | null
  event: EventRecord | null
}

export interface AlertTransition {
  kind: 'opened' | 'closed'
  event: EventRecord
}

export class AlertEngine {
  private readonly states = new Map<string, RuntimeState>()

  constructor(private readonly persistence: AlertPersistence) {
    for (const event of persistence.openEvents()) {
      this.states.set(event.type, {
        count: Number.MAX_SAFE_INTEGER,
        firstTimestamp: event.started_at,
        firstSampleId: event.opened_sample_id,
        event
      })
    }
  }

  // Read-only view of the streak counters for the debug panel. Rules with no
  // state yet report 0, so every known rule is listed rather than only the
  // ones that have already failed at least once.
  streaks(): AlertStreak[] {
    return ALERT_TYPES.map((type) => {
      const state = this.states.get(type)
      return {
        type,
        title: ALERT_RULES[type].title,
        // Restored open events seed count at MAX_SAFE_INTEGER; report the
        // threshold instead of a meaningless number.
        count: state ? Math.min(state.count, ALERT_RULES[type].required) : 0,
        required: ALERT_RULES[type].required,
        open: Boolean(state?.event),
        since: state?.firstTimestamp ?? null
      }
    })
  }

  process(sample: StoredSample, settings: Settings): AlertTransition[] {
    const transitions: AlertTransition[] = []
    const conditions = conditionsFor(sample, settings)
    const seenTypes = new Set(conditions.map((condition) => condition.type))
    for (const [type, state] of this.states) {
      if (!isNativeAlertType(type) || seenTypes.has(type)) continue
      conditions.push({
        type,
        active: false,
        required: 1,
        severity: state.event?.severity ?? 'warning',
        message: state.event?.message ?? `Starlink alert cleared: ${titleForNativeAlertType(type)}`
      })
    }

    for (const condition of conditions) {
      const state = this.states.get(condition.type) ?? {
        count: 0,
        firstTimestamp: null,
        firstSampleId: null,
        event: null
      }

      if (condition.active) {
        state.count += 1
        state.firstTimestamp ??= sample.timestamp
        state.firstSampleId ??= sample.id
        if (!state.event && state.count >= condition.required) {
          state.event = this.persistence.openEvent(
            condition.type,
            condition.severity,
            state.firstTimestamp,
            condition.message,
            state.firstSampleId
          )
          transitions.push({ kind: 'opened', event: state.event })
        }
      } else {
        if (state.event) {
          const closed = this.persistence.closeEvent(state.event.id, sample.timestamp, sample.id)
          transitions.push({ kind: 'closed', event: closed })
        }
        state.count = 0
        state.firstTimestamp = null
        state.firstSampleId = null
        state.event = null
      }
      this.states.set(condition.type, state)
    }

    return transitions
  }
}

// Which rules are firing for this sample. Severity, hysteresis, and messages
// come from the shared rule table (shared/alertRules.ts) so the in-app
// explainers describe exactly what runs here.
function conditionsFor(sample: StoredSample, settings: Settings): Condition[] {
  const active = evaluateAlertConditions(sample, settings)
  const core = ALERT_TYPES.map((type) => {
    const rule = ALERT_RULES[type]
    return {
      type,
      active: active[type],
      required: rule.required,
      severity: rule.severity,
      message: rule.message(settings, sample)
    }
  })
  const native = evaluateNativeAlertConditions(sample).map((condition) => ({
    ...condition,
    active: true,
    required: 1
  }))
  return [...core, ...native]
}
