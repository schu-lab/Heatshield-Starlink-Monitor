import { useMemo, useRef, useState, type PointerEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Maximize2, X } from 'lucide-react'
import type { AlertType } from '../../shared/alertRules'
import type { Sample, Settings } from '../../shared/types'
import { buildYAxis, fitViewBox, type YAxisOptions } from '../../shared/chartAxis'
import { formatDateTime, formatNumber } from '../lib/format'
import { useDialogFocus } from '../lib/useDialogFocus'
import { AlertExplainerModal, MarkerDetailModal, type ChartMarkerDetail } from './ExplainerModal'

type NumericSampleKey = 'down_mbps' | 'up_mbps' | 'latency_ms' | 'drop_rate' | 'power_watts'

interface Series {
  key: NumericSampleKey
  label: string
  color: string
}

interface MetricChartProps {
  title: string
  unit: string
  samples: Sample[]
  series: Series[]
  threshold?: number
  markers?: Array<{ timestamp: string; label: string; kind?: 'shutdown' | 'throttle'; detail?: ChartMarkerDetail }>
  yAxis?: YAxisOptions
  alertType?: AlertType
  settings?: Settings
}

export function MetricChart(props: MetricChartProps): React.JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const expandButtonRef = useRef<HTMLButtonElement>(null)
  const closeExpanded = (): void => {
    setExpanded(false)
    requestAnimationFrame(() => expandButtonRef.current?.focus())
  }

  return (
    <>
      <MetricChartView {...props} onExpand={() => setExpanded(true)} expandButtonRef={expandButtonRef} obscured={expanded} />
      {expanded && <ExpandedMetricChart {...props} onClose={closeExpanded} />}
    </>
  )
}

function ExpandedMetricChart({ onClose, ...props }: MetricChartProps & { onClose: () => void }): React.JSX.Element {
  const dialogRef = useDialogFocus<HTMLDivElement>(onClose)

  return createPortal(
    <div className="modal-backdrop chart-expand-backdrop" onClick={onClose}>
      <div
        ref={dialogRef}
        className="chart-expand-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={`Expanded ${props.title} chart`}
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <MetricChartView {...props} expanded onClose={onClose} />
      </div>
    </div>,
    document.body
  )
}

function MetricChartView({
  title,
  unit,
  samples,
  series,
  threshold,
  markers,
  yAxis,
  alertType,
  settings,
  expanded = false,
  obscured = false,
  onExpand,
  onClose,
  expandButtonRef
}: MetricChartProps & {
  expanded?: boolean
  obscured?: boolean
  onExpand?: () => void
  onClose?: () => void
  expandButtonRef?: RefObject<HTMLButtonElement | null>
}): React.JSX.Element {
  const width = 560
  const height = 170
  const pad = { left: 38, right: 10, top: 14, bottom: 24 }
  const [hoverIndex, setHoverIndex] = useState<number | null>(null)
  const [alertOpen, setAlertOpen] = useState(false)
  const [markerDetail, setMarkerDetail] = useState<ChartMarkerDetail | null>(null)
  const alertExplainable = alertType !== undefined && settings !== undefined
  // Letterbox transform captured on the last pointer event, so the HTML
  // tooltip can be placed in the same pixel space as the SVG drawing.
  const viewRef = useRef({ scale: 1, offsetX: 0, offsetY: 0 })
  const metricValues = samples.flatMap((sample) =>
    series.map(({ key }) => sample[key]).filter((value): value is number => value !== null)
  )
  const values = [...metricValues]
  if (threshold !== undefined) values.push(threshold)
  const { max, ticks: yTicks } = buildYAxis(values, yAxis)
  const latest = samples.at(-1)
  const plotWidth = width - pad.left - pad.right
  const plotHeight = height - pad.top - pad.bottom

  // Time-based x positions so collection gaps occupy their real width instead
  // of being compressed, and a gap threshold so the line breaks across them
  // rather than drawing a false ramp between the last/first live samples.
  const times = useMemo(() => samples.map((sample) => Date.parse(sample.timestamp)), [samples])
  const spanStart = times[0] ?? 0
  const span = Math.max(1, (times.at(-1) ?? 0) - spanStart)
  const deltas = times
    .slice(1)
    .map((time, index) => time - times[index])
    .filter((delta) => delta > 0)
    .sort((a, b) => a - b)
  // 80th percentile rather than the median: bucketed downsampling emits a few
  // points per bucket, so deltas alternate between near-zero (within a bucket)
  // and a full bucket width; a median from the small side would break the line
  // at every bucket boundary.
  const typicalDelta = deltas.length ? deltas[Math.min(deltas.length - 1, Math.floor(deltas.length * 0.8))] : 0
  const gapMs = Math.max(typicalDelta * 3, 15_000)
  const unitSuffix = unit === '%' ? '%' : ` ${unit}`
  const xForTime = (time: number): number => pad.left + ((time - spanStart) / span) * plotWidth
  const yForValue = (value: number): number => pad.top + plotHeight - (value / max) * plotHeight
  const hoverCandidates = useMemo(
    () =>
      samples
        .map((sample, index) => ({ index, sample, time: times[index] }))
        .filter(
          ({ sample, time }) =>
            Number.isFinite(time) && sample.reachable && series.some(({ key }) => sample[key] !== null)
        )
        .sort((a, b) => a.time - b.time),
    [samples, series, times]
  )

  const segmentsFor = (key: NumericSampleKey): Array<Array<{ x: number; y: number }>> => {
    const segments: Array<Array<{ x: number; y: number }>> = []
    let current: Array<{ x: number; y: number }> = []
    samples.forEach((sample, index) => {
      const value = sample[key]
      if (value === null || !sample.reachable) {
        if (current.length) segments.push(current)
        current = []
        return
      }
      if (current.length && times[index] - times[index - 1] > gapMs) {
        segments.push(current)
        current = []
      }
      current.push({
        x: xForTime(times[index]),
        y: yForValue(value)
      })
    })
    if (current.length) segments.push(current)
    return segments
  }

  const updateHover = (event: PointerEvent<SVGSVGElement>): void => {
    if (!hoverCandidates.length) {
      setHoverIndex(null)
      return
    }

    const rect = event.currentTarget.getBoundingClientRect()
    const view = fitViewBox(rect.width, rect.height, width, height)
    viewRef.current = view
    const x = (event.clientX - rect.left - view.offsetX) / view.scale
    const y = (event.clientY - rect.top - view.offsetY) / view.scale
    if (x < pad.left || x > width - pad.right || y < pad.top || y > pad.top + plotHeight) {
      setHoverIndex(null)
      return
    }

    const pointerTime = spanStart + ((x - pad.left) / plotWidth) * span
    const nearest = nearestCandidate(hoverCandidates, pointerTime)
    setHoverIndex((current) => (current === nearest.index ? current : nearest.index))
  }

  const xAxisTicks =
    samples.length > 1 && Number.isFinite(spanStart)
      ? [
          { key: 'start', x: pad.left, time: spanStart, anchor: 'start' as const },
          { key: 'middle', x: pad.left + plotWidth / 2, time: spanStart + span / 2, anchor: 'middle' as const },
          { key: 'end', x: width - pad.right, time: spanStart + span, anchor: 'end' as const }
        ]
      : []
  const hoverSample = hoverIndex === null ? null : samples[hoverIndex] ?? null
  const hoverTime = hoverIndex === null ? null : times[hoverIndex]
  const hoverX = hoverTime !== null && Number.isFinite(hoverTime) ? xForTime(hoverTime) : null
  const hoverValues =
    hoverSample && hoverSample.reachable
      ? series
          .map((item) => ({ ...item, value: hoverSample[item.key] }))
          .filter((item): item is Series & { value: number } => item.value !== null)
      : []
  const empty = metricValues.length === 0
  return (
    <article className={`panel chart-panel ${expanded ? 'expanded' : ''}`} inert={obscured || undefined}>
      <div className="panel-header">
        <div>
          <h2>{title}</h2>
          <div className="chart-legend">
            {series.map((item) => (
              <span key={item.key}><i style={{ background: item.color }} />{item.label}</span>
            ))}
          </div>
        </div>
        <div className="chart-panel-actions">
          <div className="chart-latest">
            {series.map((item) => {
              const peak = peakFor(samples, item.key)
              return (
                <span className="chart-latest-item" key={item.key}>
                  <strong style={{ color: item.color }}>{formatNumber(latest?.[item.key], digitsFor(item.key), unitSuffix)}</strong>
                  {peak !== null && <small className="chart-peak-badge">▲ {formatNumber(peak, digitsFor(item.key))}</small>}
                </span>
              )
            })}
          </div>
          <button
            ref={expandButtonRef}
            type="button"
            className="chart-expand-button"
            onClick={expanded ? onClose : onExpand}
            aria-label={expanded ? `Close expanded ${title} chart` : `Expand ${title} chart`}
          >
            {expanded ? <X size={15} /> : <Maximize2 size={14} />}
          </button>
        </div>
      </div>
      <div className={`chart-wrap ${expanded ? '' : 'expandable'}`} onClick={expanded ? undefined : onExpand}>
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`${title} time series`}
          onPointerMove={updateHover}
          onPointerLeave={() => setHoverIndex(null)}
        >
          <defs>
            <linearGradient id={`fade-${title.replaceAll(' ', '-')}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={series[0].color} stopOpacity=".18" />
              <stop offset="100%" stopColor={series[0].color} stopOpacity="0" />
            </linearGradient>
          </defs>
          <rect x={pad.left} y={pad.top} width={plotWidth} height={plotHeight} className="chart-hover-capture" />
          {yTicks.map((tick) => {
            const y = pad.top + plotHeight - (tick / max) * plotHeight
            return (
              <g key={tick}>
                <line x1={pad.left} x2={width - pad.right} y1={y} y2={y} className="grid-line" />
                <text x={pad.left - 6} y={y + 4} textAnchor="end" className="chart-label">{tick.toFixed(tick < 10 ? 1 : 0)}</text>
              </g>
            )
          })}
          {threshold !== undefined && threshold <= max && (
            <g
              className={alertExplainable ? 'threshold-group clickable' : 'threshold-group'}
              onClick={alertExplainable ? (event) => {
                event.stopPropagation()
                setAlertOpen(true)
              } : undefined}
            >
              <line
                x1={pad.left}
                x2={width - pad.right}
                y1={pad.top + plotHeight - (threshold / max) * plotHeight}
                y2={pad.top + plotHeight - (threshold / max) * plotHeight}
                className="threshold-line"
              />
              {alertExplainable && (
                <rect
                  x={width - pad.right - 60}
                  y={pad.top + plotHeight - (threshold / max) * plotHeight - 14}
                  width={60}
                  height={14}
                  className="threshold-hit"
                >
                  <title>Click for the alert rule behind this line</title>
                </rect>
              )}
              <text x={width - pad.right} y={pad.top + plotHeight - (threshold / max) * plotHeight - 4} textAnchor="end" className="threshold-label">
                ALERT {threshold}
              </text>
            </g>
          )}
          {series.map((item) => (
            <g key={item.key}>
              {segmentsFor(item.key).map((segment, index) =>
                segment.length === 1 ? (
                  <circle key={index} cx={segment[0].x} cy={segment[0].y} r="1.7" fill={item.color} />
                ) : (
                  <polyline
                    key={index}
                    points={segment.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ')}
                    fill="none"
                    stroke={item.color}
                    strokeWidth="2.2"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                )
              )}
            </g>
          ))}
          {samples.length > 1 &&
            (markers ?? []).map((marker, index) => {
              const time = Date.parse(marker.timestamp)
              if (!Number.isFinite(time) || time < spanStart || time > spanStart + span) return null
              const x = pad.left + ((time - spanStart) / span) * plotWidth
              const detail = marker.detail
              return (
                <g
                  key={`${marker.timestamp}-${index}`}
                  className={`chart-marker${marker.kind ? ` ${marker.kind}` : ''}${detail ? ' clickable' : ''}`}
                  onClick={detail ? (event) => {
                    event.stopPropagation()
                    setMarkerDetail(detail)
                  } : undefined}
                >
                  {detail && <rect className="marker-hit" x={x - 7} y={pad.top - 2} width={14} height={12} />}
                  <path d={`M ${x - 4} ${pad.top} L ${x + 4} ${pad.top} L ${x} ${pad.top + 6} Z`} />
                  <line x1={x} y1={pad.top + 6} x2={x} y2={pad.top + plotHeight} />
                  <title>{detail ? `${marker.label} · click for details` : marker.label}</title>
                </g>
              )
            })}
          {hoverSample && hoverX !== null && (
            <g>
              <line x1={hoverX} x2={hoverX} y1={pad.top} y2={pad.top + plotHeight} className="chart-hover-line" />
              {hoverValues.map((item) => (
                <circle
                  key={item.key}
                  cx={hoverX}
                  cy={yForValue(item.value)}
                  r="3.2"
                  fill={item.color}
                  className="chart-hover-point"
                />
              ))}
            </g>
          )}
          {xAxisTicks.map((tick) => (
            <text key={tick.key} x={tick.x} y={height - 5} textAnchor={tick.anchor} className="chart-label chart-axis-label">
              {formatAxisTime(tick.time)}
            </text>
          ))}
        </svg>
        {hoverSample && hoverX !== null && (
          <div
            className={`chart-tooltip ${hoverX > width * 0.68 ? 'left' : ''}`}
            style={{
              left: `${viewRef.current.offsetX + hoverX * viewRef.current.scale}px`,
              top: `${viewRef.current.offsetY + (pad.top + 7) * viewRef.current.scale}px`
            }}
          >
            <div className="chart-tooltip-time">{formatDateTime(hoverSample.timestamp)}</div>
            <div className={`chart-tooltip-status ${hoverSample.reachable ? 'up' : 'down'}`}>
              {hoverSample.reachable ? 'Reachable' : 'Offline'} / {hoverSample.dish_state}
            </div>
            {series.map((item) => (
              <div key={item.key} className="chart-tooltip-row">
                <span><i style={{ background: item.color }} />{item.label}</span>
                <strong>{formatNumber(hoverSample[item.key], digitsFor(item.key), unitSuffix)}</strong>
              </div>
            ))}
          </div>
        )}
        {empty && <div className="empty-overlay">No {title.toLowerCase()} data in this range</div>}
      </div>
      {alertOpen && alertType !== undefined && settings !== undefined && (
        <AlertExplainerModal alertType={alertType} settings={settings} onClose={() => setAlertOpen(false)} />
      )}
      {markerDetail && (
        <MarkerDetailModal detail={markerDetail} settings={settings} onClose={() => setMarkerDetail(null)} />
      )}
    </article>
  )
}

function nearestCandidate<T extends { time: number }>(candidates: T[], targetTime: number): T {
  let low = 0
  let high = candidates.length - 1
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (candidates[middle].time < targetTime) low = middle + 1
    else high = middle
  }

  const current = candidates[low]
  const previous = candidates[low - 1]
  return previous && Math.abs(previous.time - targetTime) <= Math.abs(current.time - targetTime) ? previous : current
}

function peakFor(samples: Sample[], key: NumericSampleKey): number | null {
  let peak: number | null = null
  for (const sample of samples) {
    const value = sample[key]
    if (value !== null && sample.reachable && (peak === null || value > peak)) peak = value
  }
  return peak
}

function digitsFor(key: NumericSampleKey): number {
  return key === 'drop_rate' ? 2 : 1
}

function formatAxisTime(time: number): string {
  return `${new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC'
  }).format(new Date(time))}Z`
}
