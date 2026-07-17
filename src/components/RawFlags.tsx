import { Braces } from 'lucide-react'
import type { StoredSample } from '../../shared/types'

export function RawFlags({ sample }: { sample: StoredSample | null }): React.JSX.Element {
  const flags = Object.entries(sample?.flags ?? {}).sort((a, b) => Number(Boolean(b[1])) - Number(Boolean(a[1])))
  return (
    <section className="panel flags-panel">
      <div className="panel-header">
        <div>
          <div className="section-title"><Braces size={16} /> Raw flags</div>
          <div className="section-subtitle">All discovered boolean and alert-enum fields</div>
        </div>
        <span className="count-badge">{flags.length}</span>
      </div>
      <div className="flag-list">
        {flags.length === 0 && <div className="empty-cell">No flags were returned</div>}
        {flags.map(([key, value]) => (
          <div className="flag-row" key={key}>
            <code title={key}>{key}</code>
            <span className={Boolean(value) ? 'flag-on' : 'flag-off'}>{String(value)}</span>
          </div>
        ))}
      </div>
      <details className="raw-details">
        <summary>Original gRPC payload</summary>
        <pre>{JSON.stringify(sample?.raw ?? {}, null, 2)}</pre>
      </details>
    </section>
  )
}
