import { Flame, Info } from 'lucide-react'
import { isMultiDayRange, RANGE_BUCKET_MS, type RangeKey, type RibbonBucket } from '../../shared/types'
import { formatDateTime, formatNumber } from '../lib/format'

const LABELS = ['Nominal', 'Warning', 'Throttle', 'Shutdown / context lost']

export function ThermalRibbon({ buckets, range }: { buckets: RibbonBucket[]; range: RangeKey }): React.JSX.Element {
  const daily = isMultiDayRange(range)
  const activeCount = buckets.filter((bucket) => bucket.thermalState > 0).length
  const columns = daily ? Math.round(24 * 60 * 60 * 1000 / RANGE_BUCKET_MS[range]) : buckets.length
  const scaleIndexes =
    buckets.length === 0
      ? []
      : daily
        ? [0, Math.floor(columns / 4), Math.floor(columns / 2), Math.floor(columns * 3 / 4), columns - 1]
        : [0, Math.floor(buckets.length / 2), buckets.length - 1]

  return (
    <section className="panel ribbon-panel">
      <div className="panel-header">
        <div>
          <div className="section-title"><Flame size={16} /> Thermal ribbon</div>
          <div className="section-subtitle">
            {daily ? 'Rows align by hour to reveal repeating daily heat patterns' : 'Worst observed thermal state per time bucket'}
          </div>
        </div>
        <div className="ribbon-summary">{activeCount} elevated buckets</div>
      </div>
      <div className="ribbon-scale" style={{ gridTemplateColumns: `repeat(${columns}, 1fr)` }}>
        {scaleIndexes.map((index) => (
          <span key={index} style={{ gridColumn: `${index + 1} / span 1` }}>
            {buckets[index] ? timeLabel(buckets[index].start, daily) : ''}
          </span>
        ))}
      </div>
      <div className={`ribbon-grid ${daily ? 'daily' : ''}`} style={{ gridTemplateColumns: `repeat(${columns}, minmax(2px, 1fr))` }}>
        {buckets.map((bucket, index) => {
          const tooltipId = `ribbon-tooltip-${index}`
          const column = index % columns
          const alignment = column < columns * 0.2 ? 'right-edge' : column >= columns * 0.8 ? 'left-edge' : ''

          return (
            <button
              type="button"
              className={`ribbon-cell thermal-${bucket.thermalState}`}
              key={`${bucket.start}-${index}`}
              aria-label={tooltip(bucket)}
              aria-describedby={tooltipId}
            >
              <span id={tooltipId} role="tooltip" className={`ribbon-tooltip ${alignment}`}>
                <span className="ribbon-tooltip-time">
                  {formatDateTime(bucket.start)} – {formatDateTime(bucket.end)}
                </span>
                <span className={`ribbon-tooltip-status state-${bucket.thermalState}`}>
                  <i className={`thermal-${bucket.thermalState}`} />
                  {bucket.thermalState < 0 ? 'Not collecting' : `Worst state · ${LABELS[bucket.thermalState]}`}
                </span>
                {bucket.thermalState < 0 ? (
                  <span className="ribbon-tooltip-copy">
                    Heatshield was closed, collection was paused, or the poll interval exceeds this bucket.
                  </span>
                ) : (
                  <span className="ribbon-tooltip-details">
                    <TooltipRow label="Samples" value={String(bucket.sampleCount)} />
                    <TooltipRow label="Max latency" value={formatNumber(bucket.maxLatency, 0, ' ms')} />
                    <TooltipRow label="Max drop" value={formatNumber(bucket.maxDropRate, 2, '%')} />
                    <TooltipRow label="Max obstruction" value={formatNumber(bucket.maxObstruction, 2, '%')} />
                    <TooltipRow label="Flags" value={bucket.flags.length ? bucket.flags.join(', ') : 'None'} />
                  </span>
                )}
              </span>
            </button>
          )
        })}
      </div>
      <div className="ribbon-legend">
        <span><i className="thermal-0" />Nominal</span>
        <span><i className="thermal-1" />Warning</span>
        <span><i className="thermal-2" />Throttle</span>
        <span><i className="thermal-3" />Shutdown / lost context</span>
        <span><i className="thermal--1" />Not collecting</span>
        <span className="legend-help"><Info size={13} /> Hover a cell for bucket detail</span>
      </div>
    </section>
  )
}

function TooltipRow({ label, value }: { label: string; value: string }): React.JSX.Element {
  return (
    <span className="ribbon-tooltip-row">
      <span>{label}</span>
      <strong>{value}</strong>
    </span>
  )
}

function tooltip(bucket: RibbonBucket): string {
  // Unreachable polls still write samples, so an empty bucket means Heatshield
  // itself wasn't collecting — not that the dish was down.
  if (bucket.thermalState < 0) {
    return [
      `${formatDateTime(bucket.start)} – ${formatDateTime(bucket.end)}`,
      'Not collecting: Heatshield was closed, collection was paused,',
      'or the poll interval is longer than this bucket.'
    ].join('\n')
  }
  return [
    `${formatDateTime(bucket.start)} – ${formatDateTime(bucket.end)}`,
    `Worst state: ${LABELS[bucket.thermalState]}`,
    `Samples: ${bucket.sampleCount}`,
    `Max latency: ${formatNumber(bucket.maxLatency, 0, ' ms')}`,
    `Max drop: ${formatNumber(bucket.maxDropRate, 2, '%')}`,
    `Max obstruction: ${formatNumber(bucket.maxObstruction, 2, '%')}`,
    `Flags: ${bucket.flags.length ? bucket.flags.join(', ') : 'none'}`
  ].join('\n')
}

function timeLabel(timestamp: string, daily: boolean): string {
  const date = new Date(timestamp)
  const time = `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}Z`
  return daily ? time : `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][date.getUTCDay()]} ${time}`
}
