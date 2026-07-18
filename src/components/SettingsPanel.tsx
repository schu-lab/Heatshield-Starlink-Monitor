import { useEffect, useState } from 'react'
import { DatabaseBackup, DatabaseZap, X } from 'lucide-react'
import type { ApiStatus, Settings } from '../../shared/types'
import { useDialogFocus } from '../lib/useDialogFocus'

export function SettingsPanel({
  settings,
  onClose,
  onSave
}: {
  settings: Settings
  onClose: () => void
  onSave: (settings: Settings) => Promise<void>
}): React.JSX.Element {
  const [form, setForm] = useState(settings)
  const [saving, setSaving] = useState(false)
  const [apiStatus, setApiStatus] = useState<ApiStatus | null>(null)
  const [databaseBusy, setDatabaseBusy] = useState<'backup' | 'restore' | null>(null)
  const [databaseMessage, setDatabaseMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null)
  const dialogRef = useDialogFocus<HTMLFormElement>(onClose)
  const set = <K extends keyof Settings>(key: K, value: Settings[K]): void => setForm((current) => ({ ...current, [key]: value }))

  useEffect(() => {
    void window.heatshield.getApiStatus().then(setApiStatus)
  }, [])

  const submit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    setSaving(true)
    try {
      await onSave(form)
    } finally {
      setSaving(false)
    }
  }

  const backup = async (): Promise<void> => {
    if (databaseBusy) return
    setDatabaseBusy('backup')
    setDatabaseMessage(null)
    try {
      const result = await window.heatshield.backupDatabase()
      if (!result.canceled) {
        setDatabaseMessage({ tone: 'success', text: `Backup created at ${result.path}` })
      }
    } catch (error) {
      setDatabaseMessage({ tone: 'error', text: databaseError(error, 'Could not create the database backup') })
    } finally {
      setDatabaseBusy(null)
    }
  }

  const restore = async (): Promise<void> => {
    if (databaseBusy) return
    if (!window.confirm('Restore a database backup? Heatshield will preserve the current database and restart.')) return
    setDatabaseBusy('restore')
    setDatabaseMessage(null)
    try {
      await window.heatshield.restoreDatabase()
    } catch (error) {
      setDatabaseMessage({ tone: 'error', text: databaseError(error, 'Could not restore the database') })
    } finally {
      setDatabaseBusy(null)
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <form ref={dialogRef} className="settings-panel" role="dialog" aria-modal="true" aria-label="Heatshield settings" tabIndex={-1} onSubmit={(event) => void submit(event)}>
        <div className="settings-header">
          <div><div className="eyebrow">LOCAL COLLECTOR</div><h2>Heatshield settings</h2></div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close settings"><X size={18} /></button>
        </div>
        <div className="form-grid">
          <Field label="Dish host"><input value={form.dishHost} onChange={(event) => set('dishHost', event.target.value)} /></Field>
          <Field label="gRPC port"><NumberInput value={form.grpcPort} onChange={(value) => set('grpcPort', value)} /></Field>
          <Field label="Poll interval (seconds)"><NumberInput value={form.pollIntervalSeconds} onChange={(value) => set('pollIntervalSeconds', value)} min={1} /></Field>
          <Field label="Latency alert (ms)"><NumberInput value={form.latencyThresholdMs} onChange={(value) => set('latencyThresholdMs', value)} min={1} /></Field>
          <Field label="Drop rate alert (%)"><NumberInput value={form.dropRateThresholdPct} onChange={(value) => set('dropRateThresholdPct', value)} min={0} step="0.1" /></Field>
          <Field label="Obstruction alert (%)"><NumberInput value={form.obstructionThresholdPct} onChange={(value) => set('obstructionThresholdPct', value)} min={0} step="0.1" /></Field>
          <Field label="Retention (days)"><NumberInput value={form.retentionDays} onChange={(value) => set('retentionDays', value)} min={1} max={3650} /></Field>
          <Field label="Manual latitude (°)">
            <OptionalNumberInput value={form.manualLatitude} onChange={(value) => set('manualLatitude', value)} min={-90} max={90} placeholder="e.g. 40.7128" />
          </Field>
          <Field label="Manual longitude (°)">
            <OptionalNumberInput value={form.manualLongitude} onChange={(value) => set('manualLongitude', value)} min={-180} max={180} placeholder="e.g. -74.006" />
          </Field>
        </div>
        <label className="toggle-field compact">
          <span><strong>Notify when alerts close</strong><small>Opening critical alerts always produces one notification</small></span>
          <input type="checkbox" checked={form.notifyOnClose} onChange={(event) => set('notifyOnClose', event.target.checked)} />
        </label>
        <label className="toggle-field compact">
          <span>
            <strong>Launch at login, minimized to tray</strong>
            <small>Keeps collection running without remembering to open the app · Windows and macOS, packaged builds only</small>
          </span>
          <input type="checkbox" checked={form.launchOnLogin} onChange={(event) => set('launchOnLogin', event.target.checked)} />
        </label>
        <label className="toggle-field compact">
          <span><strong>Local HTTP API</strong><small>Read-only telemetry on 127.0.0.1 for scripts and dashboards (Grafana, Home Assistant)</small></span>
          <input type="checkbox" checked={form.apiEnabled} onChange={(event) => set('apiEnabled', event.target.checked)} />
        </label>
        {form.apiEnabled && (
          <div className="form-grid">
            <Field label="API port"><NumberInput value={form.apiPort} onChange={(value) => set('apiPort', value)} min={1} max={65535} /></Field>
          </div>
        )}
        {form.apiEnabled && apiStatus && (
          <div className="settings-note">
            {apiStatus.error
              ? `API failed to start · ${apiStatus.error}`
              : apiStatus.running && apiStatus.baseUrl
                ? (
                  <>
                    Serving at <code>{apiStatus.baseUrl}</code>. Authenticate with{' '}
                    <code>Authorization: Bearer {apiStatus.token ?? '…'}</code>. Bound to localhost only — the token is
                    generated on first enable; save, then reopen Settings to reveal it. Try <code>{apiStatus.baseUrl}/current</code>.
                  </>
                )
                : 'Save to start the API. A bearer token is generated automatically on first enable.'}
          </div>
        )}
        <div className="settings-note">
          <strong>Database safety</strong>
          <p>Create a consistent SQLite backup while collection is running, or restore a validated Heatshield backup. Restore always preserves a safety copy of the current database and restarts the app.</p>
          <div className="settings-actions database-actions">
            <button type="button" className="button secondary" disabled={databaseBusy !== null} onClick={() => void backup()}>
              <DatabaseBackup size={15} /> {databaseBusy === 'backup' ? 'Backing up…' : 'Back up database'}
            </button>
            <button type="button" className="button secondary" disabled={databaseBusy !== null} onClick={() => void restore()}>
              <DatabaseZap size={15} /> {databaseBusy === 'restore' ? 'Validating…' : 'Restore database'}
            </button>
          </div>
          {databaseMessage && (
            <div className={`database-message ${databaseMessage.tone}`} role={databaseMessage.tone === 'error' ? 'alert' : 'status'}>
              {databaseMessage.text}
            </div>
          )}
        </div>
        <div className="settings-note">
          Dish host, port, or polling changes restart the read-only collector. Heatshield only issues read-only
          queries (status, history, obstruction map, location) and never sends reboot, stow, or account commands.
          Newer Starlink firmware no longer exposes dish GPS on many Mini units, so manual coordinates are the
          normal way to position the satellite sky view. If your dish does answer location requests, the live
          fix overrides them automatically.
        </div>
        <div className="settings-actions">
          <button type="button" className="button secondary" onClick={onClose}>Cancel</button>
          <button className="button primary" disabled={saving}>{saving ? 'Saving…' : 'Save & restart'}</button>
        </div>
      </form>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }): React.JSX.Element {
  return <label className="field"><span>{label}</span>{children}</label>
}

function OptionalNumberInput({
  value,
  onChange,
  min,
  max,
  placeholder
}: {
  value: number | null
  onChange: (value: number | null) => void
  min?: number
  max?: number
  placeholder?: string
}): React.JSX.Element {
  return (
    <input
      type="number"
      value={value ?? ''}
      min={min}
      max={max}
      step="any"
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value === '' ? null : Number(event.target.value))}
    />
  )
}

function NumberInput({
  value,
  onChange,
  min,
  max,
  step
}: {
  value: number
  onChange: (value: number) => void
  min?: number
  max?: number
  step?: string
}): React.JSX.Element {
  return <input type="number" value={value} min={min} max={max} step={step} onChange={(event) => onChange(Number(event.target.value))} />
}

function databaseError(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : String(error)
  const detail = message.replace(/^Error invoking remote method '[^']+':\s*/i, '').trim()
  return detail && detail !== '[object Object]' ? detail : fallback
}

