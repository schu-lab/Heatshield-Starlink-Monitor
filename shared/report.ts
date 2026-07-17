import { summarizeDowntime, type DowntimeSummary } from './downtime'
import { computeHealthScore, eventOverlapsRange } from './score'
import type { EventRecord, Settings, StoredSample } from './types'

export type ReportSeverity = 'critical' | 'high' | 'warning'
export type ReportStatus = 'Healthy' | 'Degraded' | 'Critical' | 'No Data'

export interface HealthReportFinding {
  id: number
  type: string
  title: string
  severity: ReportSeverity
  status: 'Open' | 'Closed'
  startedAt: string
  endedAt: string | null
  durationSeconds: number
  durationSecondsInRange: number
  message: string
}

export interface HealthReportStats {
  sampleCount: number
  firstSampleAt: string | null
  lastSampleAt: string | null
  windowSeconds: number
  observedSeconds: number
  reachablePct: number | null
  openEventCount: number
  severityCounts: Record<ReportSeverity, number>
  openSeverityCounts: Record<ReportSeverity, number>
  eventDurationSeconds: Record<string, number>
  avgLatencyMs: number | null
  p95LatencyMs: number | null
  maxLatencyMs: number | null
  avgDownMbps: number | null
  maxDownMbps: number | null
  avgUpMbps: number | null
  maxUpMbps: number | null
  avgDropRatePct: number | null
  maxDropRatePct: number | null
  maxObstructionPct: number | null
  avgPowerWatts: number | null
  maxPowerWatts: number | null
  highestThermalState: number | null
}

export interface HealthReportData {
  reportId: string
  generatedAt: string
  windowLabel: string
  rangeStart: string
  rangeEnd: string
  status: ReportStatus
  score: number
  settings: Settings
  current: StoredSample | null
  stats: HealthReportStats
  findings: HealthReportFinding[]
  downtime: DowntimeSummary
}

export function buildHealthReportData({
  windowLabel,
  windowStartMs,
  windowEndMs,
  generatedAt = new Date(),
  samples,
  events,
  settings,
  current
}: {
  windowLabel: string
  windowStartMs: number
  windowEndMs?: number
  generatedAt?: Date
  samples: StoredSample[]
  events: EventRecord[]
  settings: Settings
  current: StoredSample | null
}): HealthReportData {
  const rangeEndMs = windowEndMs ?? generatedAt.getTime()
  const rangeStartMs = windowStartMs
  const sortedSamples = [...samples].sort(compareTimestamps)
  const findings = events
    .filter((event) => eventOverlapsRange(event, rangeStartMs, rangeEndMs))
    .map((event) => eventToFinding(event, rangeStartMs, rangeEndMs))
    .sort((left, right) => severityRank(right.severity) - severityRank(left.severity) || compareTimestamps(left, right))
  const stats = computeStats(sortedSamples, findings, rangeStartMs, rangeEndMs)
  const score = computeScore(stats, current)
  const status = computeStatus(score, stats, current)

  return {
    reportId: `HS-${generatedAt.toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}`,
    generatedAt: generatedAt.toISOString(),
    windowLabel,
    rangeStart: new Date(rangeStartMs).toISOString(),
    rangeEnd: new Date(rangeEndMs).toISOString(),
    status,
    score,
    settings,
    current,
    stats,
    findings,
    downtime: summarizeDowntime(events, rangeStartMs, rangeEndMs)
  }
}

export function renderHealthReportHtml(report: HealthReportData): string {
  const current = report.current
  const stats = report.stats
  const thermalLabel = ['Nominal', 'Warning', 'Throttled', 'Shutdown'][current?.thermal_state ?? -1] ?? 'Unknown'
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>${escapeHtml(report.reportId)} Heatshield Health Report</title>
  <style>
    @page { size: A4; margin: 16mm 14mm; }
    * { box-sizing: border-box; }
    body { margin: 0; color: #14202a; font-family: Inter, "Segoe UI", Arial, sans-serif; font-size: 10px; line-height: 1.4; background: #fff; }
    h1, h2, h3, p { margin: 0; }
    .page { min-height: 100%; }
    .cover { padding: 18px 18px 16px; color: #e8f7f4; background: linear-gradient(135deg, #081019, #102632 62%, #103e3a); border-radius: 14px; }
    .brand { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
    .brand h1 { margin-top: 8px; font-size: 28px; letter-spacing: -0.04em; }
    .brand p { color: #9fd0ca; font-size: 10px; text-transform: uppercase; letter-spacing: 0.16em; font-weight: 700; }
    .badge { min-width: 112px; padding: 10px 12px; text-align: center; color: #06110f; background: #40e0c1; border-radius: 10px; }
    .badge small { display: block; font-size: 8px; font-weight: 800; letter-spacing: 0.12em; text-transform: uppercase; }
    .badge strong { display: block; margin-top: 2px; font-size: 22px; }
    .meta-grid, .summary-grid, .metric-grid { display: grid; gap: 8px; }
    .meta-grid { grid-template-columns: repeat(4, 1fr); margin-top: 18px; }
    .summary-grid { grid-template-columns: 1.2fr 0.8fr; margin-top: 12px; }
    .metric-grid { grid-template-columns: repeat(4, 1fr); margin-top: 10px; }
    .card { padding: 10px; border: 1px solid #dfe7ec; border-radius: 10px; background: #fff; }
    .cover .card { color: #e8f7f4; background: rgba(255, 255, 255, 0.06); border-color: rgba(255, 255, 255, 0.14); }
    .card small { display: block; color: #6d7f8c; font-size: 7px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.13em; }
    .cover .card small { color: #9fd0ca; }
    .card strong { display: block; margin-top: 4px; overflow-wrap: anywhere; font-size: 13px; }
    .section { margin-top: 16px; page-break-inside: avoid; }
    .section h2 { padding-bottom: 5px; color: #0c2430; border-bottom: 2px solid #40e0c1; font-size: 15px; }
    .finding-counts { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-top: 9px; }
    .count { padding: 10px; border-radius: 10px; border: 1px solid #e0e7ed; background: #f8fbfc; }
    .count span { display: block; color: #657987; font-size: 7px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.12em; }
    .count strong { display: block; margin-top: 2px; font-size: 20px; }
    .critical strong, .critical-text { color: #c92842; }
    .high strong, .high-text { color: #d75b24; }
    .warning strong, .warning-text { color: #a46c00; }
    .open strong { color: #0f7d6f; }
    table { width: 100%; margin-top: 9px; border-collapse: collapse; page-break-inside: auto; }
    thead { display: table-header-group; }
    tr { page-break-inside: avoid; }
    th { padding: 7px 8px; color: #536673; background: #eff5f7; border: 1px solid #dfe7ec; font-size: 7px; text-align: left; text-transform: uppercase; letter-spacing: 0.09em; }
    td { padding: 7px 8px; vertical-align: top; border: 1px solid #e6edf1; }
    td.mono, .mono { font-family: "Cascadia Code", Consolas, monospace; }
    .severity { display: inline-block; min-width: 52px; padding: 2px 5px; border-radius: 4px; color: #fff; font-size: 7px; font-weight: 800; text-align: center; text-transform: uppercase; }
    .severity.critical { background: #c92842; }
    .severity.high { background: #d75b24; }
    .severity.warning { background: #a46c00; }
    .status-open { color: #c92842; font-weight: 800; }
    .status-closed { color: #0f7d6f; font-weight: 800; }
    .note { margin-top: 8px; padding: 9px 10px; color: #536673; background: #f8fbfc; border: 1px solid #e0e7ed; border-radius: 8px; }
    .footer { margin-top: 18px; color: #8a9aa5; font-size: 8px; text-align: center; }
  </style>
</head>
<body>
  <div class="page">
    <section class="cover">
      <div class="brand">
        <div>
          <p>Heatshield Starlink Mini Observatory</p>
          <h1>Starlink Health Report</h1>
        </div>
        <div class="badge"><small>${escapeHtml(report.status)}</small><strong>${report.score}</strong></div>
      </div>
      <div class="meta-grid">
        ${metaCard('Report ID', report.reportId)}
        ${metaCard('Generated', formatDateTime(report.generatedAt))}
        ${metaCard('Window', `${report.windowLabel} (${formatDateTime(report.rangeStart)} - ${formatDateTime(report.rangeEnd)})`)}
        ${metaCard('Target', `${report.settings.dishHost}:${report.settings.grpcPort}`)}
      </div>
      <div class="summary-grid">
        <div class="card">
          <small>Executive summary</small>
          <strong>${escapeHtml(executiveSummary(report))}</strong>
        </div>
        <div class="card">
          <small>Current state</small>
          <strong>${escapeHtml(current ? `${current.dish_state} / ${current.reachable ? 'Reachable' : 'Unreachable'} / ${thermalLabel}` : 'No sample available')}</strong>
        </div>
      </div>
    </section>

    <section class="section">
      <h2>Finding summary</h2>
      <div class="finding-counts">
        <div class="count critical"><span>Critical</span><strong>${stats.severityCounts.critical}</strong></div>
        <div class="count high"><span>High</span><strong>${stats.severityCounts.high}</strong></div>
        <div class="count warning"><span>Warning</span><strong>${stats.severityCounts.warning}</strong></div>
        <div class="count open"><span>Open findings</span><strong>${stats.openEventCount}</strong></div>
      </div>
      <table>
        <thead><tr><th>Finding</th><th>Severity</th><th>Status</th><th>First observed</th><th>Last observed</th><th>Duration in range</th></tr></thead>
        <tbody>
          ${
            report.findings.length
              ? report.findings.map(renderFindingRow).join('')
              : '<tr><td colspan="6">No alert findings were observed in this report window.</td></tr>'
          }
        </tbody>
      </table>
    </section>

    <section class="section">
      <h2>Downtime attribution</h2>
      <div class="metric-grid">
        ${metricCard('Offline total', formatDuration(report.downtime.offlineSeconds), `${report.downtime.outageCount} outage${report.downtime.outageCount === 1 ? '' : 's'} · longest ${formatDuration(report.downtime.longestOutageSeconds)}`)}
        ${metricCard('Offline · thermal', formatDuration(report.downtime.thermalOfflineSeconds), offlineShare(report.downtime.thermalOfflineSeconds, report.downtime.offlineSeconds))}
        ${metricCard('Offline · other causes', formatDuration(report.downtime.otherOfflineSeconds), offlineShare(report.downtime.otherOfflineSeconds, report.downtime.offlineSeconds))}
        ${metricCard('Throttled by heat', formatDuration(report.downtime.throttledSeconds), 'Performance reduced, link still up')}
      </div>
      <div class="note">
        Offline time is the merged span of thermal shutdown and dish-unreachable events. An outage chain counts as
        thermal when any part of it was a confirmed thermal shutdown; throttled time excludes offline overlap.
        ${report.downtime.worstDay ? `Worst day: ${escapeHtml(report.downtime.worstDay.day)} (${formatDuration(report.downtime.worstDay.offlineSeconds)} offline).` : ''}
      </div>
    </section>

    <section class="section">
      <h2>Telemetry health metrics</h2>
      <div class="metric-grid">
        ${metricCard('Samples', String(stats.sampleCount), stats.firstSampleAt ? `${formatDateTime(stats.firstSampleAt)} to ${formatDateTime(stats.lastSampleAt)}` : 'No telemetry')}
        ${metricCard('Reachability', formatPercent(stats.reachablePct), `${formatDuration(stats.eventDurationSeconds.dish_unreachable ?? 0)} alert duration`)}
        ${metricCard('Latency p95 / max', `${formatNumber(stats.p95LatencyMs, 0)} / ${formatNumber(stats.maxLatencyMs, 0)} ms`, `Threshold ${report.settings.latencyThresholdMs} ms`)}
        ${metricCard('Drop max', `${formatNumber(stats.maxDropRatePct, 2)}%`, `Threshold ${report.settings.dropRateThresholdPct}%`)}
        ${metricCard('Down avg / max', `${formatNumber(stats.avgDownMbps, 1)} / ${formatNumber(stats.maxDownMbps, 1)} Mbps`, 'Observed throughput')}
        ${metricCard('Up avg / max', `${formatNumber(stats.avgUpMbps, 1)} / ${formatNumber(stats.maxUpMbps, 1)} Mbps`, 'Observed throughput')}
        ${metricCard('Obstruction max', `${formatNumber(stats.maxObstructionPct, 2)}%`, `Threshold ${report.settings.obstructionThresholdPct}%`)}
        ${metricCard('Power avg / max', `${formatNumber(stats.avgPowerWatts, 1)} / ${formatNumber(stats.maxPowerWatts, 1)} W`, 'From dish history')}
      </div>
      <div class="note">
        Durations are based on persisted Heatshield alert events. If collection was paused or the app was closed, the report only represents observed local telemetry.
      </div>
    </section>

    <section class="section">
      <h2>Current sample evidence</h2>
      <table>
        <tbody>
          ${sampleEvidenceRows(current, thermalLabel)}
        </tbody>
      </table>
    </section>

    <section class="section">
      <h2>Event timeline</h2>
      <table>
        <thead><tr><th>Type</th><th>Message</th><th>Started</th><th>Ended</th><th>Total duration</th></tr></thead>
        <tbody>
          ${
            report.findings.length
              ? [...report.findings]
                  .sort((left, right) => Date.parse(left.startedAt) - Date.parse(right.startedAt))
                  .map(renderTimelineRow)
                  .join('')
              : '<tr><td colspan="5">No persisted events in this report window.</td></tr>'
          }
        </tbody>
      </table>
    </section>
  </div>
  <div class="footer">Heatshield local report - ${escapeHtml(report.reportId)}</div>
</body>
</html>`
}

function computeStats(
  samples: StoredSample[],
  findings: HealthReportFinding[],
  rangeStartMs: number,
  rangeEndMs: number
): HealthReportStats {
  const severityCounts = emptySeverityCounts()
  const openSeverityCounts = emptySeverityCounts()
  const eventDurationSeconds: Record<string, number> = {}
  for (const finding of findings) {
    severityCounts[finding.severity] += 1
    if (finding.status === 'Open') openSeverityCounts[finding.severity] += 1
    eventDurationSeconds[finding.type] = (eventDurationSeconds[finding.type] ?? 0) + finding.durationSecondsInRange
  }

  const reachableSamples = samples.filter((sample) => sample.reachable).length
  const firstSampleAt = samples[0]?.timestamp ?? null
  const lastSampleAt = samples.at(-1)?.timestamp ?? null
  return {
    sampleCount: samples.length,
    firstSampleAt,
    lastSampleAt,
    windowSeconds: (rangeEndMs - rangeStartMs) / 1000,
    observedSeconds:
      firstSampleAt && lastSampleAt ? Math.max(0, (Date.parse(lastSampleAt) - Date.parse(firstSampleAt)) / 1000) : 0,
    reachablePct: samples.length ? (reachableSamples / samples.length) * 100 : null,
    openEventCount: findings.filter((finding) => finding.status === 'Open').length,
    severityCounts,
    openSeverityCounts,
    eventDurationSeconds,
    avgLatencyMs: average(values(samples, 'latency_ms')),
    p95LatencyMs: percentile(values(samples, 'latency_ms'), 0.95),
    maxLatencyMs: max(values(samples, 'latency_ms')),
    avgDownMbps: average(values(samples, 'down_mbps')),
    maxDownMbps: max(values(samples, 'down_mbps')),
    avgUpMbps: average(values(samples, 'up_mbps')),
    maxUpMbps: max(values(samples, 'up_mbps')),
    avgDropRatePct: average(values(samples, 'drop_rate')),
    maxDropRatePct: max(values(samples, 'drop_rate')),
    maxObstructionPct: max(values(samples, 'obstruction_pct')),
    avgPowerWatts: average(values(samples, 'power_watts')),
    maxPowerWatts: max(values(samples, 'power_watts')),
    highestThermalState: samples.length ? Math.max(...samples.map((sample) => sample.thermal_state)) : null
  }
}

// Scoring lives in shared/score.ts so the dashboard sidebar and this report
// use the same formula; this wrapper just maps report stats onto its input.
function computeScore(stats: HealthReportStats, current: StoredSample | null): number {
  return computeHealthScore({
    sampleCount: stats.sampleCount,
    reachablePct: stats.reachablePct,
    maxLatencyMs: stats.maxLatencyMs,
    maxDropRatePct: stats.maxDropRatePct,
    maxObstructionPct: stats.maxObstructionPct,
    severityCounts: stats.severityCounts,
    openSeverityCounts: stats.openSeverityCounts,
    current
  }).score
}

function computeStatus(score: number, stats: HealthReportStats, current: StoredSample | null): ReportStatus {
  if (stats.sampleCount === 0) return 'No Data'
  if (!current?.reachable || current?.thermal_state === 3 || stats.openSeverityCounts.critical > 0 || score < 60) {
    return 'Critical'
  }
  if (current.thermal_state > 0 || stats.openEventCount > 0 || score < 85) return 'Degraded'
  return 'Healthy'
}

function eventToFinding(event: EventRecord, rangeStartMs: number, rangeEndMs: number): HealthReportFinding {
  const startedMs = Date.parse(event.started_at)
  const endedMs = event.ended_at ? Date.parse(event.ended_at) : rangeEndMs
  const overlapStart = Math.max(startedMs, rangeStartMs)
  const overlapEnd = Math.min(endedMs, rangeEndMs)
  const durationSeconds = event.duration_seconds ?? Math.max(0, (endedMs - startedMs) / 1000)
  return {
    id: event.id,
    type: event.type,
    title: humanize(event.type),
    severity: event.severity,
    status: event.ended_at ? 'Closed' : 'Open',
    startedAt: event.started_at,
    endedAt: event.ended_at,
    durationSeconds,
    durationSecondsInRange: Math.max(0, (overlapEnd - overlapStart) / 1000),
    message: event.message
  }
}

function renderFindingRow(finding: HealthReportFinding): string {
  return `<tr>
    <td><strong>${escapeHtml(finding.title)}</strong><br>${escapeHtml(finding.message)}</td>
    <td><span class="severity ${finding.severity}">${finding.severity}</span></td>
    <td class="${finding.status === 'Open' ? 'status-open' : 'status-closed'}">${finding.status}</td>
    <td class="mono">${formatDateTime(finding.startedAt)}</td>
    <td class="mono">${finding.endedAt ? formatDateTime(finding.endedAt) : 'Still open'}</td>
    <td class="mono">${formatDuration(finding.durationSecondsInRange)}</td>
  </tr>`
}

function renderTimelineRow(finding: HealthReportFinding): string {
  return `<tr>
    <td>${escapeHtml(finding.title)}</td>
    <td>${escapeHtml(finding.message)}</td>
    <td class="mono">${formatDateTime(finding.startedAt)}</td>
    <td class="mono">${finding.endedAt ? formatDateTime(finding.endedAt) : 'Still open'}</td>
    <td class="mono">${formatDuration(finding.durationSeconds)}</td>
  </tr>`
}

function sampleEvidenceRows(sample: StoredSample | null, thermalLabel: string): string {
  if (!sample) return '<tr><td>No current sample was available when this report was generated.</td></tr>'
  const rows: Array<[string, string]> = [
    ['Sample ID', String(sample.id)],
    ['Timestamp', formatDateTime(sample.timestamp)],
    ['Reachability', sample.reachable ? 'Reachable' : 'Unreachable'],
    ['Dish state', sample.dish_state],
    ['Thermal state', thermalLabel],
    ['Latency', `${formatNumber(sample.latency_ms, 0)} ms`],
    ['Drop rate', `${formatNumber(sample.drop_rate, 2)}%`],
    ['Obstruction', `${formatNumber(sample.obstruction_pct, 2)}%`],
    ['Downlink', `${formatNumber(sample.down_mbps, 1)} Mbps`],
    ['Uplink', `${formatNumber(sample.up_mbps, 1)} Mbps`],
    ['Power', `${formatNumber(sample.power_watts, 1)} W`]
  ]
  return rows.map(([label, value]) => `<tr><th>${escapeHtml(label)}</th><td class="mono">${escapeHtml(value)}</td></tr>`).join('')
}

function executiveSummary(report: HealthReportData): string {
  if (report.stats.sampleCount === 0) return 'No telemetry samples were present in this report window.'
  if (report.status === 'Critical') {
    return 'Critical Starlink health conditions were observed. Review open findings, outage durations, and thermal state before relying on this link.'
  }
  if (report.status === 'Degraded') {
    return 'The Starlink link is usable but showed degraded conditions in the report window. Review findings and telemetry thresholds.'
  }
  return 'No open critical or high-risk health findings were observed in the selected report window.'
}

function offlineShare(seconds: number, totalSeconds: number): string {
  if (totalSeconds <= 0) return 'No offline time in this window'
  return `${Math.round((seconds / totalSeconds) * 100)}% of offline time`
}

function metaCard(label: string, value: string): string {
  return `<div class="card"><small>${escapeHtml(label)}</small><strong>${escapeHtml(value)}</strong></div>`
}

function metricCard(label: string, value: string, detail: string): string {
  return `<div class="card"><small>${escapeHtml(label)}</small><strong>${escapeHtml(value)}</strong><p>${escapeHtml(detail)}</p></div>`
}

function emptySeverityCounts(): Record<ReportSeverity, number> {
  return { critical: 0, high: 0, warning: 0 }
}

function values(samples: StoredSample[], key: keyof StoredSample): number[] {
  return samples.map((sample) => sample[key]).filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
}

function average(items: number[]): number | null {
  return items.length ? items.reduce((sum, value) => sum + value, 0) / items.length : null
}

function max(items: number[]): number | null {
  return items.length ? Math.max(...items) : null
}

function percentile(items: number[], fraction: number): number | null {
  if (!items.length) return null
  const sorted = [...items].sort((left, right) => left - right)
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * fraction) - 1))]
}

function compareTimestamps(left: { timestamp?: string; startedAt?: string }, right: { timestamp?: string; startedAt?: string }): number {
  return Date.parse(left.timestamp ?? left.startedAt ?? '') - Date.parse(right.timestamp ?? right.startedAt ?? '')
}

function severityRank(severity: ReportSeverity): number {
  return severity === 'critical' ? 3 : severity === 'high' ? 2 : 1
}

function humanize(value: string): string {
  return value.replaceAll('_', ' ').replace(/\b\w/g, (character) => character.toUpperCase())
}

function formatDateTime(timestamp: string | null): string {
  if (!timestamp) return '-'
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit'
  }).format(new Date(timestamp))
}

function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '-'
  if (seconds < 60) return `${Math.round(seconds)}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`
  return `${Math.floor(seconds / 86_400)}d ${Math.floor((seconds % 86_400) / 3600)}h`
}

function formatPercent(value: number | null): string {
  return value === null ? '-' : `${value.toFixed(2)}%`
}

function formatNumber(value: number | null | undefined, digits: number): string {
  return value === null || value === undefined || !Number.isFinite(value) ? '-' : value.toFixed(digits)
}

function escapeHtml(value: unknown): string {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}
