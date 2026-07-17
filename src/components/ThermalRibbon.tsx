import { Flame, Info } from 'lucide-react'
import type { RangeKey, RibbonBucket } from '../../shared/types'
import { formatDateTime, formatNumber } from '../lib/format'

const LABELS = ['Nominal', 'Warning', 'Throttle', 'Shutdown / context lost']

export function ThermalRibbon({ buckets, range }: { buckets: RibbonBucket[]; range: RangeKey }): React.JSX.Element {
  const daily = range === '3d' || range === '7d'
  const activeCount = buckets.filter((bucket) => bucket.thermalState > 0).length
  const columns = daily ? 24 : buckets.length
  const scaleIndexes =
    buckets.length === 0
      ? []
      : daily
        ? [0, 6, 12, 18, 23]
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
        {buckets.map((bucket, index) => (
          <button
            className={`ribbon-cell thermal-${bucket.thermalState}`}
            key={`${bucket.start}-${index}`}
            aria-label={tooltip(bucket)}
            title={tooltip(bucket)}
          />
        ))}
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
  return daily
    ? new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).format(date)
    : new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric' }).format(date)
}
