import {
  ALERT_RULES,
  evaluateAlertConditions,
  isNativeAlertType,
  titleForNativeAlertType,
  type AlertType
} from './alertRules'
import type { EventRecord, Settings, StoredSample } from './types'

export type Severity = EventRecord['severity']
export type SeverityCounts = Record<Severity, number>

// One itemized deduction from the 100-point base. `points` is the amount
// actually subtracted (after per-item caps), so the penalties always satisfy
// score = clamp(100 - sum(points), 0, 100).
export interface ScorePenalty {
  id: string
  label: string
  detail: string
  points: number
}

export interface HealthScoreBreakdown {
  score: number
  penalties: ScorePenalty[]
}

export interface HealthScoreInput {
  sampleCount: number
  reachablePct: number | null
  maxLatencyMs: number | null
  maxDropRatePct: number | null
  maxObstructionPct: number | null
  severityCounts: SeverityCounts
  openSeverityCounts: SeverityCounts
  current: StoredSample | null
}

export function emptySeverityCounts(): SeverityCounts {
  return { critical: 0, high: 0, warning: 0 }
}

// The single health-score formula. The PDF report (shared/report.ts) and the
// dashboard sidebar both call this, so the two numbers cannot drift; only the
// window the inputs are aggregated over differs by caller.
export function computeHealthScore(input: HealthScoreInput): HealthScoreBreakdown {
  if (input.sampleCount === 0) {
    return {
      score: 0,
      penalties: [
        {
          id: 'no_data',
          label: 'No telemetry in this window',
          detail: 'Without samples there is nothing to score; the score reports 0 rather than guessing.',
          points: 100
        }
      ]
    }
  }

  const penalties: ScorePenalty[] = []
  const openWeights: Array<[Severity, number]> = [
    ['critical', 30],
    ['high', 18],
    ['warning', 8]
  ]
  for (const [severity, weight] of openWeights) {
    const count = input.openSeverityCounts[severity]
    if (count > 0) {
      penalties.push({
        id: `open_${severity}`,
        label: `${count} open ${severity} alert${count === 1 ? '' : 's'}`,
        points: count * weight,
        detail: `Each ${severity} alert costs ${weight} points while it stays open.`
      })
    }
  }

  const historyRaw =
    input.severityCounts.critical * 8 + input.severityCounts.high * 4 + input.severityCounts.warning * 2
  if (historyRaw > 0) {
    const total = input.severityCounts.critical + input.severityCounts.high + input.severityCounts.warning
    penalties.push({
      id: 'history',
      label: `${total} alert finding${total === 1 ? '' : 's'} in this window`,
      points: Math.min(24, historyRaw),
      detail: 'Every finding (open or closed) costs 8/4/2 points for critical/high/warning, capped at 24 total.'
    })
  }

  if (input.reachablePct !== null && input.reachablePct < 99) {
    penalties.push({
      id: 'reachability',
      label: `Reachable for ${input.reachablePct.toFixed(1)}% of samples`,
      points: Math.min(25, (99 - input.reachablePct) * 2),
      detail: '2 points per percentage point of reachability below 99%, capped at 25.'
    })
  }

  if ((input.maxLatencyMs ?? 0) > 250) {
    penalties.push({
      id: 'latency_excursion',
      label: `Peak latency ${Math.round(input.maxLatencyMs!)} ms`,
      points: 8,
      detail: 'Flat 8-point deduction when latency peaked above 250 ms (a fixed excursion limit, separate from the alert threshold).'
    })
  }

  if ((input.maxDropRatePct ?? 0) > 5) {
    penalties.push({
      id: 'drop_excursion',
      label: `Peak drop rate ${input.maxDropRatePct!.toFixed(1)}%`,
      points: 8,
      detail: 'Flat 8-point deduction when the drop rate peaked above 5% (fixed excursion limit).'
    })
  }

  if ((input.maxObstructionPct ?? 0) > 2) {
    penalties.push({
      id: 'obstruction_excursion',
      label: `Peak obstruction ${input.maxObstructionPct!.toFixed(1)}%`,
      points: 6,
      detail: 'Flat 6-point deduction when obstruction peaked above 2% (fixed excursion limit).'
    })
  }

  if (input.current && !input.current.reachable) {
    penalties.push({
      id: 'unreachable_now',
      label: 'Dish is unreachable right now',
      points: 25,
      detail: 'The most recent poll failed, so the current link state is unknown.'
    })
  }

  if (input.current && input.current.thermal_state >= 2) {
    const shutdown = input.current.thermal_state === 3
    penalties.push({
      id: 'thermal_now',
      label: shutdown ? 'Thermal shutdown right now' : 'Thermal throttling right now',
      points: shutdown ? 30 : 18,
      detail: shutdown
        ? 'The dish currently reports thermal shutdown (or went unreachable while thermally degraded).'
        : 'The dish is currently reducing performance to manage heat.'
    })
  }

  const raw = 100 - penalties.reduce((sum, penalty) => sum + penalty.points, 0)
  return { score: Math.max(0, Math.min(100, Math.round(raw))), penalties }
}

// The report counts an event when it overlaps the window (or is a
// zero-duration event that started inside it).
export function eventOverlapsRange(
  event: Pick<EventRecord, 'started_at' | 'ended_at'>,
  rangeStartMs: number,
  rangeEndMs: number
): boolean {
  const startedMs = Date.parse(event.started_at)
  const endedMs = event.ended_at ? Date.parse(event.ended_at) : rangeEndMs
  const overlapMs = Math.min(endedMs, rangeEndMs) - Math.max(startedMs, rangeStartMs)
  return overlapMs > 0 || startedMs >= rangeStartMs
}

// Live health penalties, one per alert rule, heaviest first. A condition
// penalizes the score while it is true on the current sample (or while its
// alert is still open) and stops counting the moment it clears — the sidebar
// score answers "what is affecting the link right now", unlike the windowed
// report score above.
interface LivePenaltyRule {
  type: Exclude<AlertType, 'dish_unreachable'>
  points: number
  label: (sample: StoredSample, settings: Settings) => string
  detail: string
}

const LIVE_PENALTY_RULES: LivePenaltyRule[] = [
  {
    // Effectively "internet is down": the dish answers local polls but has
    // stopped transmitting, so the link is unusable until it cools. Pins the
    // score to 5 on its own (unreachable pins to 10 — shutdown is confirmed
    // dead, unreachable might just be local wiring).
    type: 'thermal_shutdown',
    points: 95,
    label: () => 'Thermal shutdown — no connectivity',
    detail: 'The dish has stopped transmitting to protect itself from heat; the internet link is down until it cools. Clears from the score as soon as the condition ends.'
  },
  {
    type: 'thermal_throttle',
    points: 30,
    label: () => 'Thermally throttling right now',
    detail: 'The dish is deliberately reducing performance to shed heat. Clears from the score as soon as the flag drops.'
  },
  {
    type: 'dish_state',
    points: 25,
    label: (sample) => `Dish state is ${sample.dish_state}`,
    detail: 'The dish answers polls but is not in CONNECTED/ONLINE. Clears once it reconnects.'
  },
  {
    type: 'high_drop_rate',
    points: 20,
    label: (sample, settings) =>
      sample.drop_rate === null
        ? 'High drop rate alert still open'
        : `Dropping ${sample.drop_rate.toFixed(1)}% of packets (threshold ${settings.dropRateThresholdPct}%)`,
    detail: 'Packet loss to the ground station is above your alert threshold. Clears as soon as loss falls back under it.'
  },
  {
    type: 'high_latency',
    points: 18,
    label: (sample, settings) =>
      sample.latency_ms === null
        ? 'High latency alert still open'
        : `Latency ${Math.round(sample.latency_ms)} ms (threshold ${settings.latencyThresholdMs} ms)`,
    detail: 'POP latency is above your alert threshold. Clears as soon as it drops back under it.'
  },
  {
    type: 'obstruction',
    points: 10,
    label: (sample, settings) =>
      sample.obstruction_pct === null
        ? 'Obstruction alert still open'
        : `Obstruction ${sample.obstruction_pct.toFixed(1)}% (threshold ${settings.obstructionThresholdPct}%)`,
    detail: 'The dish reports more blocked sky than your alert threshold allows. Clears when the estimate falls back under it.'
  }
]

// Current link health: 100 minus a penalty for every alert condition that is
// true on the latest sample or still open as an event. Conditions come from
// evaluateAlertConditions — the exact function the alert engine runs.
export function computeLiveHealthScore({
  current,
  settings,
  openEvents
}: {
  current: StoredSample | null
  settings: Settings
  openEvents: EventRecord[]
}): HealthScoreBreakdown {
  if (!current) {
    return {
      score: 0,
      penalties: [
        {
          id: 'no_data',
          label: 'No telemetry yet',
          detail: 'Heatshield has not received a sample, so there is nothing to score.',
          points: 100
        }
      ]
    }
  }
  if (!current.reachable) {
    return {
      score: 10,
      penalties: [
        {
          id: 'unreachable',
          label: 'Dish unreachable right now',
          detail: 'The last poll got no answer, so the link is down or invisible from here. The score stays at 10 until the dish responds.',
          points: 90
        }
      ]
    }
  }

  const conditions = evaluateAlertConditions(current, settings)
  const openTypes = new Set(openEvents.filter((event) => event.ended_at === null).map((event) => event.type))
  const penalties: ScorePenalty[] = []
  for (const rule of LIVE_PENALTY_RULES) {
    const activeNow = conditions[rule.type]
    const alertOpen = openTypes.has(rule.type)
    if (!activeNow && !alertOpen) continue
    penalties.push({
      id: rule.type,
      label: activeNow ? rule.label(current, settings) : `${ALERT_RULES[rule.type].title} alert still open`,
      detail: rule.detail,
      points: rule.points
    })
  }
  for (const event of openEvents.filter((event) => event.ended_at === null && isNativeAlertType(event.type))) {
    penalties.push({
      id: event.type,
      label: event.message || `${titleForNativeAlertType(event.type)} alert active`,
      detail: 'The dish reported this native Starlink alert in its live status flags. Clears when the flag disappears.',
      points: liveSeverityPoints(event.severity)
    })
  }
  // Thermal state 1 has no alert rule (an unclassified thermal flag): a small
  // deduction so "Warning" on the thermal card is reflected here too.
  if (current.thermal_state === 1) {
    penalties.push({
      id: 'thermal_warning',
      label: 'Thermal warning flag active',
      detail: 'A thermal-related status flag is set that is neither throttling nor shutdown. Clears when the flag drops.',
      points: 10
    })
  }

  const raw = 100 - penalties.reduce((sum, penalty) => sum + penalty.points, 0)
  return { score: Math.max(0, Math.min(100, Math.round(raw))), penalties }
}

function liveSeverityPoints(severity: Severity): number {
  return severity === 'critical' ? 30 : severity === 'high' ? 18 : 8
}

// One set of score bands for every surface that draws the score, so the tray
// popover and the dashboard sidebar can never disagree about what counts as
// healthy.
export function scoreTone(score: number): 'good' | 'warn' | 'bad' {
  return score >= 85 ? 'good' : score >= 60 ? 'warn' : 'bad'
}

export function scoreLabel(score: number): string {
  return score >= 85 ? 'Healthy' : score >= 60 ? 'Degraded' : 'Attention'
}
