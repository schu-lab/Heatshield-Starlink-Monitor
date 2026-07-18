import { summarizeDowntime, type DowntimeSummary } from './downtime'
import { summarizeRecovery, type RecoverySummary } from './incidents'
import { extractDishInsights, type DishInsights } from './insights'
import { computeHealthScore, eventOverlapsRange } from './score'
import type { EventRecord, ObstructionMapData, Settings, StoredSample } from './types'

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
  recovery: RecoverySummary
  insights: DishInsights
  obstructionMap: ObstructionMapData | null
}

export function buildHealthReportData({
  windowLabel,
  windowStartMs,
  windowEndMs,
  generatedAt = new Date(),
  samples,
  events,
  settings,
  current,
  obstructionMap = null
}: {
  windowLabel: string
  windowStartMs: number
  windowEndMs?: number
  generatedAt?: Date
  samples: StoredSample[]
  events: EventRecord[]
  settings: Settings
  current: StoredSample | null
  obstructionMap?: ObstructionMapData | null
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
    downtime: summarizeDowntime(events, rangeStartMs, rangeEndMs),
    recovery: summarizeRecovery(events, rangeStartMs, rangeEndMs),
    insights: extractDishInsights(current),
    obstructionMap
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
    .meta-grid, .summary-grid, .metric-grid { display: grid; gap: 8px; page-break-inside: avoid; }
    .meta-grid { grid-template-columns: 0.95fr 1fr 1.35fr 1fr; margin-top: 18px; }
    .summary-grid { grid-template-columns: 1.2fr 0.8fr; margin-top: 12px; }
    .metric-grid { grid-template-columns: repeat(4, 1fr); margin-top: 10px; }
    .card { padding: 10px; border: 1px solid #dfe7ec; border-radius: 10px; background: #fff; }
    .cover .card { color: #e8f7f4; background: rgba(255, 255, 255, 0.06); border-color: rgba(255, 255, 255, 0.14); }
    .card small { display: block; color: #6d7f8c; font-size: 7px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.13em; }
    .cover .card small { color: #9fd0ca; }
    .card strong { display: block; margin-top: 4px; overflow-wrap: anywhere; font-size: 13px; }
    .meta-grid .card > strong { font-size: 11px; line-height: 1.35; }
    .state-share { display: grid; gap: 5px; margin-top: 10px; }
    .state-row { display: grid; grid-template-columns: 62px minmax(0, 1fr) 82px; align-items: center; gap: 6px; }
    .state-row i { color: #9fd0ca; font-size: 6px; font-style: normal; font-weight: 800; letter-spacing: 0.06em; text-transform: uppercase; }
    .state-track { position: relative; display: block; height: 7px; background: rgba(232, 247, 244, 0.12); border-radius: 2px; }
    .state-track b { position: absolute; top: 0; bottom: 0; left: 0; border-radius: 0 2px 2px 0; }
    .state-row em { color: #d8fff8; font: 600 6.5px/1 "Cascadia Code", Consolas, monospace; font-style: normal; text-align: right; white-space: nowrap; }
    .window-card small { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .window-card small b { padding: 1px 5px; color: #d8fff8; background: rgba(64, 224, 193, 0.14); border-radius: 8px; font-size: 7px; letter-spacing: 0.08em; }
    .window-range { display: grid; gap: 4px; margin-top: 6px; }
    .window-range span { display: grid; grid-template-columns: 30px minmax(0, 1fr); align-items: baseline; gap: 4px; }
    .window-range i { color: #9fd0ca; font-size: 6.5px; font-style: normal; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; }
    .window-range strong { margin: 0; overflow-wrap: normal; font-size: 8.5px; font-weight: 600; line-height: 1.3; white-space: nowrap; }
    .insights-section { page-break-inside: auto; }
    .insights-summary, .insights-main { page-break-inside: avoid; }
    .section-intro { margin-top: 6px; color: #607583; }
    .insights-summary { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-top: 10px; }
    .insight-summary-card, .insight-panel { padding: 10px; border: 1px solid #dfe7ec; border-radius: 10px; background: #f8fbfc; page-break-inside: avoid; }
    .insight-summary-card small, .insight-panel > small { display: block; color: #607583; font-size: 7px; font-weight: 800; letter-spacing: 0.11em; text-transform: uppercase; }
    .insight-summary-card strong { display: block; margin-top: 4px; color: #0c2430; font-size: 13px; }
    .insight-summary-card p { margin-top: 3px; color: #607583; font-size: 8px; }
    .insight-summary-card dl { display: grid; grid-template-columns: auto 1fr; gap: 2px 7px; margin: 7px 0 0; }
    .insight-summary-card dt { color: #718491; font-size: 7px; }
    .insight-summary-card dd { margin: 0; font: 600 8px "Cascadia Code", Consolas, monospace; }
    .insights-main { display: grid; grid-template-columns: 0.9fr 1.1fr; gap: 8px; margin-top: 8px; align-items: start; }
    .insight-panel h3 { margin-top: 3px; color: #0c2430; font-size: 12px; }
    .panel-detail { margin-top: 3px; color: #607583; font-size: 8px; }
    .obstruction-plot { position: relative; width: 225px; max-width: 100%; margin: 10px auto 6px; aspect-ratio: 1; }
    .obstruction-plot svg { display: block; width: 100%; height: 100%; background: #081019; border: 1px solid #b9cbd4; border-radius: 50%; }
    .obstruction-plot .compass { position: absolute; color: #e8f7f4; font: 700 7px "Cascadia Code", Consolas, monospace; }
    .obstruction-plot .north { top: 5px; left: 50%; transform: translateX(-50%); }
    .obstruction-plot .east { top: 50%; right: 5px; transform: translateY(-50%); }
    .obstruction-plot .south { bottom: 5px; left: 50%; transform: translateX(-50%); }
    .obstruction-plot .west { top: 50%; left: 5px; transform: translateY(-50%); }
    .map-legend { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 8px; color: #607583; font-size: 7px; }
    .map-legend i { display: inline-block; width: 6px; height: 6px; margin-right: 3px; border-radius: 2px; }
    .snr-clear { background: #22bfa6; } .snr-fair { background: #b2a43b; } .snr-poor { background: #f18f3b; } .snr-blocked { background: #ff4f67; }
    .obstruction-grade { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-top: 8px; padding-bottom: 7px; border-bottom: 1px solid #dfe7ec; }
    .obstruction-grade strong { color: #c92842; font-size: 21px; }
    .obstruction-grade.good strong { color: #0f7d6f; }
    .obstruction-grade.warn strong { color: #a46c00; }
    .obstruction-grade.neutral strong { color: #607583; }
    .obstruction-grade span { color: #607583; font-size: 8px; text-align: right; }
    .obstruction-grade b { display: block; color: #0c2430; font-size: 11px; }
    .insights-metrics { display: grid; grid-template-columns: repeat(2, 1fr); gap: 5px; margin-top: 7px; }
    .insights-metrics div { padding: 6px 7px; background: #fff; border: 1px solid #e2eaee; border-radius: 6px; }
    .insights-metrics small { display: block; color: #718491; font-size: 6.5px; }
    .insights-metrics strong { display: block; margin-top: 2px; font: 700 9px "Cascadia Code", Consolas, monospace; }
    .insight-subsection { margin-top: 9px; padding: 9px 10px; border: 1px solid #dfe7ec; border-radius: 9px; page-break-inside: avoid; }
    .insight-subsection-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
    .insight-subsection h3 { color: #0c2430; font-size: 11px; }
    .insight-subsection-head span { color: #0f7d6f; font: 700 8px "Cascadia Code", Consolas, monospace; }
    .router-list, .firmware-events { margin-top: 6px; }
    .router-row { display: grid; grid-template-columns: 75px minmax(0, 1fr) 120px; gap: 7px; padding: 5px 0; border-top: 1px solid #edf2f4; }
    .router-row:first-child { border-top: 0; }
    .router-row code { overflow-wrap: anywhere; color: #536673; font-size: 7px; }
    .router-row time { text-align: right; font: 600 7.5px "Cascadia Code", Consolas, monospace; }
    .boot-grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 5px; margin-top: 7px; }
    .boot-step { padding: 6px; background: #f8fbfc; border: 1px solid #e2eaee; border-radius: 6px; }
    .boot-step strong { display: block; color: #0f7d6f; font: 700 10px "Cascadia Code", Consolas, monospace; }
    .boot-step span { display: block; margin-top: 2px; color: #607583; font-size: 6px; text-transform: uppercase; }
    .firmware-event { display: grid; grid-template-columns: minmax(0, 1fr) 130px 55px; gap: 7px; padding: 5px 0; border-top: 1px solid #edf2f4; }
    .firmware-event:first-child { border-top: 0; }
    .firmware-event strong { font-size: 8px; }
    .firmware-event time, .firmware-event > span { text-align: right; font: 600 7.5px "Cascadia Code", Consolas, monospace; }
    .insights-empty { margin-top: 6px; color: #718491; font-style: italic; }
    .section { margin-top: 16px; }
    .section h2 { padding-bottom: 5px; color: #0c2430; border-bottom: 2px solid #40e0c1; font-size: 15px; break-after: avoid; page-break-after: avoid; }
    .finding-counts, .note { page-break-inside: avoid; }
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
        ${timeWindowCard(report.windowLabel, report.rangeStart, report.rangeEnd)}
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
          ${stateShareBars(report)}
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
        ${recoverySentence(report.recovery)}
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

    ${renderDishInsightsSection(report.insights, report.obstructionMap)}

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

function renderDishInsightsSection(insights: DishInsights, map: ObstructionMapData | null): string {
  if (!hasDishInsightData(insights, map)) {
    return `<section class="section insights-section">
      <h2>Dish insights</h2>
      <p class="section-intro">Hardware and radio intelligence reported directly by the Starlink dish.</p>
      <div class="note">No dish-insight details were available in the latest sample for this report.</div>
    </section>`
  }

  const signal = snrStats(map)
  const verdict = obstructionVerdict(insights.obstruction.fractionPct)
  const alignment = insights.alignment
  const driftAzimuth = delta(alignment.azimuthDeg, alignment.desiredAzimuthDeg)
  const driftElevation = delta(alignment.elevationDeg, alignment.desiredElevationDeg)
  const gpsState = insights.gps.valid === null
    ? 'Position status unavailable'
    : insights.gps.valid
      ? 'Position lock ready'
      : 'No position lock'

  return `<section class="section insights-section">
    <h2>Dish insights</h2>
    <p class="section-intro">Point-in-time hardware, alignment, obstruction, and initialization evidence from the latest sample in this report.</p>

    <div class="insights-summary">
      ${insightSummaryCard(
        'Dish hardware',
        insights.identity.hardwareVersion || 'Unknown hardware',
        insights.identity.softwareVersion || 'Firmware unavailable',
        [
          ['Boots', formatInsightNumber(insights.identity.bootCount, 0)],
          ['Region', insights.identity.countryCode || '-']
        ]
      )}
      ${insightSummaryCard(
        'Alignment',
        `${formatInsightNumber(alignment.azimuthDeg, 1, ' deg')} az / ${formatInsightNumber(alignment.elevationDeg, 1, ' deg')} el`,
        driftAzimuth !== null || driftElevation !== null
          ? `Off target ${formatSignedDegrees(driftAzimuth)} az / ${formatSignedDegrees(driftElevation)} el`
          : humanize(alignment.state) || 'Attitude state unavailable',
        [
          ['Tilt', formatInsightNumber(alignment.tiltDeg, 1, ' deg')],
          ['Uncertainty', formatInsightNumber(alignment.uncertaintyDeg, 2, ' deg')],
          ['State', humanize(alignment.state) || '-']
        ]
      )}
      ${insightSummaryCard(
        'GPS readiness',
        gpsState,
        humanize(insights.gps.convergenceState) || 'Convergence state unavailable',
        [['Satellites', formatInsightNumber(insights.gps.satellites, 0)]]
      )}
    </div>

    <div class="insights-main">
      <div class="insight-panel">
        <small>Radio visibility snapshot</small>
        <h3>Obstruction sky map</h3>
        <p class="panel-detail">Worst SNR in each reduced map cell; amber and red indicate degraded or blocked visibility.</p>
        ${map ? renderObstructionMap(map) : '<div class="insights-empty">Obstruction map unavailable at report time.</div>'}
        ${map ? `<div class="map-legend"><span><i class="snr-clear"></i>Clear</span><span><i class="snr-fair"></i>Fair</span><span><i class="snr-poor"></i>Poor</span><span><i class="snr-blocked"></i>Blocked</span><span>${escapeHtml(map.referenceFrame || 'Reference frame unavailable')}</span></div>` : ''}
      </div>

      <div class="insight-panel">
        <small>Obstruction quality</small>
        <div class="obstruction-grade ${verdict.tone}">
          <strong>${formatInsightNumber(insights.obstruction.fractionPct, obstructionDigits(insights.obstruction.fractionPct), '%')}</strong>
          <span><b>${verdict.grade}</b>${verdict.detail}</span>
        </div>
        <div class="insights-metrics">
          ${insightMetric('Obstructed', formatInsightNumber(insights.obstruction.fractionPct, 3, '%'))}
          ${insightMetric('Observed', formatDuration(insights.obstruction.validSeconds))}
          ${insightMetric('Time obstructed', formatInsightNumber(insights.obstruction.timeObstructedPct, 3, '%'))}
          ${insightMetric('Valid patches', formatInsightNumber(insights.obstruction.patchesValid, 0))}
          ${insightMetric('Avg. obstruction', formatDuration(insights.obstruction.averageDurationSeconds))}
          ${insightMetric('Avg. interval', formatDuration(insights.obstruction.averageIntervalSeconds))}
          ${insightMetric('Mean SNR', signal ? signal.mean.toFixed(2) : '-')}
          ${insightMetric('Min / max SNR', signal ? `${signal.min.toFixed(2)} / ${signal.max.toFixed(2)}` : '-')}
        </div>
      </div>
    </div>

    ${renderRouterSection(insights)}
    ${renderBootSection(insights)}
    ${renderFirmwareEvents(insights)}
  </section>`
}

function insightSummaryCard(
  label: string,
  value: string,
  detail: string,
  metadata: Array<[string, string]>
): string {
  return `<div class="insight-summary-card">
    <small>${escapeHtml(label)}</small>
    <strong>${escapeHtml(value)}</strong>
    <p>${escapeHtml(detail)}</p>
    <dl>${metadata.map(([key, item]) => `<dt>${escapeHtml(key)}</dt><dd>${escapeHtml(item)}</dd>`).join('')}</dl>
  </div>`
}

function insightMetric(label: string, value: string): string {
  return `<div><small>${escapeHtml(label)}</small><strong>${escapeHtml(value)}</strong></div>`
}

function renderRouterSection(insights: DishInsights): string {
  return `<div class="insight-subsection">
    <div class="insight-subsection-head"><h3>Connected Starlink routers</h3><span>${insights.routers.length}</span></div>
    <p class="panel-detail">Routers reported by the dish, not every LAN client.</p>
    <div class="router-list">
      ${insights.routers.length
        ? insights.routers.map((router) => `<div class="router-row"><strong>${escapeHtml(router.role || 'Router')}</strong><code>${escapeHtml(router.id)}</code><time>${router.lastSeen ? formatDateTime(router.lastSeen) : 'Seen now'}</time></div>`).join('')
        : '<div class="insights-empty">No router details reported.</div>'}
    </div>
  </div>`
}

function renderBootSection(insights: DishInsights): string {
  const onlineSeconds = insights.bootTimings.at(-1)?.seconds ?? null
  return `<div class="insight-subsection">
    <div class="insight-subsection-head"><h3>Boot sequence</h3><span>${onlineSeconds === null ? 'Unavailable' : `Online in ${formatDuration(onlineSeconds)}`}</span></div>
    <p class="panel-detail">Time from power-on to each initialization milestone reported by the dish.</p>
    ${insights.bootTimings.length
      ? `<div class="boot-grid">${insights.bootTimings.map((timing) => `<div class="boot-step"><strong>${formatDuration(timing.seconds)}</strong><span>${escapeHtml(timing.label)}</span></div>`).join('')}</div>`
      : '<div class="insights-empty">No boot timing data reported by this firmware.</div>'}
  </div>`
}

function renderFirmwareEvents(insights: DishInsights): string {
  const events = insights.outages.slice(0, 20)
  return `<div class="insight-subsection">
    <div class="insight-subsection-head"><h3>Dish event log</h3><span>${insights.outages.length}</span></div>
    <p class="panel-detail">Firmware-reported outages and link-quality events, newest first.</p>
    <div class="firmware-events">
      ${events.length
        ? events.map((event) => `<div class="firmware-event"><strong>${escapeHtml(humanizeDishEvent(event.reason) || 'Dish event')}</strong><time>${event.startedAt ? formatDateTime(event.startedAt) : 'Unknown time'}</time><span>${formatDuration(event.durationSeconds)}</span></div>`).join('')
        : '<div class="insights-empty">No firmware event-log entries were retained in this sample.</div>'}
    </div>
  </div>`
}

function renderObstructionMap(map: ObstructionMapData): string {
  const rows = Math.min(42, map.numRows)
  const columns = Math.min(42, map.numCols)
  const cells: string[] = []
  for (let row = 0; row < rows; row += 1) {
    const sourceRowStart = Math.floor((row * map.numRows) / rows)
    const sourceRowEnd = Math.max(sourceRowStart + 1, Math.floor(((row + 1) * map.numRows) / rows))
    for (let column = 0; column < columns; column += 1) {
      const sourceColumnStart = Math.floor((column * map.numCols) / columns)
      const sourceColumnEnd = Math.max(sourceColumnStart + 1, Math.floor(((column + 1) * map.numCols) / columns))
      let worst: number | null = null
      for (let sourceRow = sourceRowStart; sourceRow < sourceRowEnd; sourceRow += 1) {
        for (let sourceColumn = sourceColumnStart; sourceColumn < sourceColumnEnd; sourceColumn += 1) {
          const value = map.snr[sourceRow * map.numCols + sourceColumn]
          if (value >= 0 && Number.isFinite(value)) worst = worst === null ? value : Math.min(worst, value)
        }
      }
      if (worst !== null) cells.push(`<rect x="${column}" y="${row}" width="1.04" height="1.04" fill="${snrColor(worst)}"/>`)
    }
  }
  return `<div class="obstruction-plot">
    <svg viewBox="0 0 ${columns} ${rows}" role="img" aria-label="Reduced obstruction SNR map">
      <defs><clipPath id="report-obstruction-clip"><ellipse cx="${columns / 2}" cy="${rows / 2}" rx="${columns / 2 - 0.5}" ry="${rows / 2 - 0.5}"/></clipPath></defs>
      <g clip-path="url(#report-obstruction-clip)">${cells.join('')}</g>
      <ellipse cx="${columns / 2}" cy="${rows / 2}" rx="${columns / 2 - 0.5}" ry="${rows / 2 - 0.5}" fill="none" stroke="#b9cbd4" stroke-width="0.25"/>
      <line x1="${columns / 2}" y1="1" x2="${columns / 2}" y2="${rows - 1}" stroke="#e8f7f4" stroke-opacity="0.22" stroke-width="0.18"/>
      <line x1="1" y1="${rows / 2}" x2="${columns - 1}" y2="${rows / 2}" stroke="#e8f7f4" stroke-opacity="0.22" stroke-width="0.18"/>
    </svg>
    <span class="compass north">N</span><span class="compass east">E</span><span class="compass south">S</span><span class="compass west">W</span>
  </div>`
}

function hasDishInsightData(insights: DishInsights, map: ObstructionMapData | null): boolean {
  return Boolean(
    map ||
    insights.identity.hardwareVersion ||
    insights.identity.softwareVersion ||
    insights.alignment.azimuthDeg !== null ||
    insights.gps.valid !== null ||
    insights.obstruction.fractionPct !== null ||
    insights.routers.length ||
    insights.bootTimings.length ||
    insights.outages.length
  )
}

function obstructionVerdict(fraction: number | null): { grade: string; tone: string; detail: string } {
  if (fraction === null) return { grade: 'Unknown', tone: 'neutral', detail: 'No obstruction statistics reported.' }
  if (fraction < 1) return { grade: 'Clear', tone: 'good', detail: 'Excellent field of view.' }
  if (fraction < 3) return { grade: 'Good', tone: 'good', detail: 'Minor obstruction; usually stable.' }
  if (fraction < 5) return { grade: 'Fair', tone: 'warn', detail: 'Periodic drops are possible.' }
  return { grade: 'Poor', tone: 'bad', detail: 'Frequent interruptions are likely.' }
}

function snrStats(map: ObstructionMapData | null): { mean: number; min: number; max: number } | null {
  const values = map?.snr.filter((value) => value >= 0 && Number.isFinite(value)) ?? []
  if (!values.length) return null
  return {
    mean: values.reduce((sum, value) => sum + value, 0) / values.length,
    min: Math.min(...values),
    max: Math.max(...values)
  }
}

function snrColor(value: number): string {
  if (value < 0.2) return '#ff4f67'
  if (value < 0.5) return '#f18f3b'
  if (value < 0.8) return '#b2a43b'
  return '#22bfa6'
}

function obstructionDigits(value: number | null): number {
  return value !== null && value < 1 ? 2 : 1
}

function delta(actual: number | null, desired: number | null): number | null {
  return actual === null || desired === null ? null : actual - desired
}

function formatSignedDegrees(value: number | null): string {
  return value === null ? '-' : `${value >= 0 ? '+' : ''}${value.toFixed(1)} deg`
}

function formatInsightNumber(value: number | null, digits: number, suffix = ''): string {
  return value === null || !Number.isFinite(value) ? '-' : `${value.toFixed(digits)}${suffix}`
}

function humanizeDishEvent(value: string): string {
  return humanize(value.replace(/^EVENT_REASON_/, '').replace(/^OUTAGE_/, ''))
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

// Share of the report window spent in each link state, as labeled bars on the
// cover card. Issue rows overlap the on/off rows by design (an obstruction can
// occur while online), so this is per-state share, not a stacked partition.
const STATE_SHARE_ROWS: Array<[label: string, color: string, seconds: (report: HealthReportData) => number]> = [
  ['Online', '#40e0c1', (report) => stateWindowSeconds(report) - Math.min(stateWindowSeconds(report), report.downtime.offlineSeconds)],
  ['Offline', '#ff4f67', (report) => Math.min(stateWindowSeconds(report), report.downtime.offlineSeconds)],
  ['Thermal shutdown', '#f18f3b', (report) => report.stats.eventDurationSeconds.thermal_shutdown ?? 0],
  ['Thermal throttle', '#e9c46a', (report) => report.downtime.throttledSeconds],
  ['Obstruction', '#6aa5ff', (report) => report.stats.eventDurationSeconds.obstruction ?? 0]
]

function stateWindowSeconds(report: HealthReportData): number {
  return Math.max(1, (Date.parse(report.rangeEnd) - Date.parse(report.rangeStart)) / 1000)
}

function stateShareBars(report: HealthReportData): string {
  const windowSeconds = stateWindowSeconds(report)
  const rows = STATE_SHARE_ROWS.map(([label, color, secondsOf]) => {
    const seconds = Math.max(0, Math.min(windowSeconds, secondsOf(report)))
    const pct = (seconds / windowSeconds) * 100
    const width = seconds > 0 ? Math.max(1.5, pct) : 0
    return `<span class="state-row">
      <i>${escapeHtml(label)}</i>
      <span class="state-track"><b style="width: ${width.toFixed(2)}%; background: ${color};"></b></span>
      <em>${formatDuration(seconds)} · ${formatSharePct(pct)}</em>
    </span>`
  })
  return `<div class="state-share" role="img" aria-label="Time share of the report window by link state">${rows.join('')}</div>`
}

function formatSharePct(pct: number): string {
  if (pct > 0 && pct < 0.1) return '<0.1%'
  return `${pct >= 99.95 ? '100' : pct.toFixed(1)}%`
}

function recoverySentence(recovery: RecoverySummary): string {
  if (recovery.shutdownCount === 0) return 'No thermal shutdowns began in this window.'
  const plural = recovery.shutdownCount === 1 ? '' : 's'
  if (recovery.medianCooldownSeconds === null) {
    return `${recovery.shutdownCount} thermal shutdown${plural} began in this window; none had recovered by the report time.`
  }
  return `Recovery: ${recovery.shutdownCount} thermal shutdown${plural}, median cooldown ${formatDuration(recovery.medianCooldownSeconds)} (longest ${formatDuration(recovery.longestCooldownSeconds)}).`
}

function offlineShare(seconds: number, totalSeconds: number): string {
  if (totalSeconds <= 0) return 'No offline time in this window'
  return `${Math.round((seconds / totalSeconds) * 100)}% of offline time`
}

function metaCard(label: string, value: string): string {
  return `<div class="card"><small>${escapeHtml(label)}</small><strong>${escapeHtml(value)}</strong></div>`
}

function timeWindowCard(label: string, start: string, end: string): string {
  return `<div class="card window-card">
    <small><span>Time window</span><b>${escapeHtml(label)}</b></small>
    <div class="window-range">
      <span><i>Start</i><strong>${formatDateTime(start)}</strong></span>
      <span><i>End</i><strong>${formatDateTime(end)}</strong></span>
    </div>
  </div>`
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
