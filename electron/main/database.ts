import Database from 'better-sqlite3'
import { dirname } from 'node:path'
import { mkdirSync, statSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { downsampleForDashboard } from '../../shared/downsample'
import { liveFlagsOf } from '../../shared/normalization'
import { activeFlagNames, aggregateRibbon, maxNullable } from '../../shared/ribbon'
import { logger } from './logger'
import {
  DEFAULT_SETTINGS,
  RANGE_BUCKET_MS,
  RANGE_MS,
  isAggregatedRange,
  type DatabaseHealth,
  type EventRecord,
  type RangeKey,
  type RibbonBucket,
  type Sample,
  type SamplePage,
  type SessionRecord,
  type SessionSummary,
  type Settings,
  type SpeedTestResult,
  type StoredSample,
  type StoredSpeedTest,
  type ViewerRangeKey
} from '../../shared/types'

type SampleRow = {
  id: number
  timestamp: string
  reachable: number
  dish_state: string
  uptime_seconds: number | null
  down_mbps: number | null
  up_mbps: number | null
  latency_ms: number | null
  drop_rate: number | null
  obstruction_pct: number | null
  power_watts: number | null
  thermal_state: 0 | 1 | 2 | 3
  thermal_flags_json: string
  raw_json: string
  raw_gz: Buffer | null
  latitude: number | null
  longitude: number | null
}

type LeanSampleRow = Omit<SampleRow, 'raw_json'>

type ChartAggregateRow = {
  bucket_index: number
  id: number
  timestamp: string
  sample_count: number
  reachable: number
  dish_state: string | null
  uptime_seconds: number | null
  down_mbps: number | null
  up_mbps: number | null
  latency_ms: number | null
  drop_rate: number | null
  max_obstruction: number | null
  power_watts: number | null
  thermal_state: 0 | 1 | 2 | 3
  flag_sets: string
}

const LEAN_COLUMNS =
  'id, timestamp, reachable, dish_state, uptime_seconds, down_mbps, up_mbps, latency_ms, drop_rate, obstruction_pct, power_watts, thermal_state, thermal_flags_json'
const LATEST_SCHEMA_VERSION = 3

export class HeatshieldDatabase {
  private readonly db: Database.Database
  private readonly aggregateCache = new Map<string, { samples: StoredSample[]; ribbon: RibbonBucket[] }>()

  constructor(readonly path: string) {
    mkdirSync(dirname(path), { recursive: true })
    this.db = new Database(path)
    this.db.pragma('journal_mode = WAL')
    this.db.pragma('synchronous = NORMAL')
    this.db.pragma('foreign_keys = ON')
    this.migrate()
    this.assertIntegrity()
    this.trimLegacyHistoryPayloads()
    const purged = this.purgeLegacyDemoData()
    if (purged > 0) logger.info(`Removed ${purged} legacy demo samples from Heatshield`)
    this.compressLegacyRawPayloads()
  }

  private migrate(): void {
    const migrations: Array<() => void> = [
      () => this.createInitialSchema(),
      () => this.addLocationColumns(),
      () => this.addCompressedPayloadColumn()
    ]
    let version = Number(this.db.pragma('user_version', { simple: true }))
    if (!Number.isInteger(version) || version < 0 || version > migrations.length) {
      throw new Error(`Unsupported Heatshield database schema version: ${version}`)
    }
    while (version < migrations.length) {
      const nextVersion = version + 1
      this.db.transaction(() => {
        migrations[version]()
        this.db.pragma(`user_version = ${nextVersion}`)
      })()
      version = nextVersion
    }
  }

  private createInitialSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS samples (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp TEXT NOT NULL,
        reachable INTEGER NOT NULL,
        dish_state TEXT NOT NULL,
        uptime_seconds REAL,
        down_mbps REAL,
        up_mbps REAL,
        latency_ms REAL,
        drop_rate REAL,
        obstruction_pct REAL,
        power_watts REAL,
        thermal_state INTEGER NOT NULL DEFAULT 0,
        thermal_flags_json TEXT NOT NULL DEFAULT '{}',
        raw_json TEXT NOT NULL DEFAULT '{}'
      );
      CREATE INDEX IF NOT EXISTS idx_samples_timestamp ON samples(timestamp);
      CREATE TABLE IF NOT EXISTS events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        type TEXT NOT NULL,
        severity TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        duration_seconds REAL,
        message TEXT NOT NULL,
        opened_sample_id INTEGER NOT NULL,
        closed_sample_id INTEGER,
        FOREIGN KEY(opened_sample_id) REFERENCES samples(id),
        FOREIGN KEY(closed_sample_id) REFERENCES samples(id)
      );
      CREATE INDEX IF NOT EXISTS idx_events_started_at ON events(started_at DESC);
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS speed_tests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp TEXT NOT NULL,
        download_mbps REAL,
        upload_mbps REAL,
        latency_ms REAL,
        jitter_ms REAL,
        server TEXT NOT NULL DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS idx_speed_tests_timestamp ON speed_tests(timestamp);
      CREATE TABLE IF NOT EXISTS sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        started_at TEXT NOT NULL,
        ended_at TEXT
      );
    `)
  }

  private addLocationColumns(): void {
    const sampleColumns = (this.db.pragma('table_info(samples)') as Array<{ name: string }>).map((column) => column.name)
    if (!sampleColumns.includes('latitude')) {
      this.db.exec('ALTER TABLE samples ADD COLUMN latitude REAL; ALTER TABLE samples ADD COLUMN longitude REAL;')
    }
  }

  private addCompressedPayloadColumn(): void {
    const sampleColumns = (this.db.pragma('table_info(samples)') as Array<{ name: string }>).map((column) => column.name)
    if (!sampleColumns.includes('raw_gz')) {
      this.db.exec('ALTER TABLE samples ADD COLUMN raw_gz BLOB')
    }
  }

  private assertIntegrity(): void {
    const result = this.db.pragma('quick_check') as Array<{ quick_check: string }>
    if (result.length !== 1 || result[0].quick_check !== 'ok') {
      throw new Error(`Heatshield database integrity check failed: ${result.map((row) => row.quick_check).join('; ')}`)
    }
    const foreignKeyViolations = this.db.pragma('foreign_key_check') as unknown[]
    if (foreignKeyViolations.length > 0) {
      throw new Error(`Heatshield database contains ${foreignKeyViolations.length} foreign-key violations`)
    }
  }

  schemaVersion(): number {
    return Number(this.db.pragma('user_version', { simple: true }))
  }

  integrityCheck(): string[] {
    return (this.db.pragma('integrity_check') as Array<{ integrity_check: string }>).map((row) => row.integrity_check)
  }

  backup(destination: string): Promise<void> {
    mkdirSync(dirname(destination), { recursive: true })
    return this.db.backup(destination).then(() => undefined)
  }

  static validateBackup(path: string): { schemaVersion: number } {
    const candidate = new Database(path, { readonly: true, fileMustExist: true })
    try {
      candidate.pragma('foreign_keys = ON')
      const integrity = candidate.pragma('quick_check') as Array<{ quick_check: string }>
      if (integrity.length !== 1 || integrity[0].quick_check !== 'ok') {
        throw new Error(`Database integrity check failed: ${integrity.map((row) => row.quick_check).join('; ')}`)
      }
      const tables = (candidate.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(
        ({ name }) => name
      )
      for (const required of ['samples', 'events', 'settings']) {
        if (!tables.includes(required)) throw new Error(`Not a Heatshield database: missing ${required} table`)
      }
      const schemaVersion = Number(candidate.pragma('user_version', { simple: true }))
      if (schemaVersion > LATEST_SCHEMA_VERSION) throw new Error(`Database schema ${schemaVersion} is newer than this app supports`)
      const foreignKeyViolations = candidate.pragma('foreign_key_check') as unknown[]
      if (foreignKeyViolations.length > 0) {
        throw new Error(`Database contains ${foreignKeyViolations.length} foreign-key violations`)
      }
      return { schemaVersion }
    } finally {
      candidate.close()
    }
  }

  insertSpeedTest(result: SpeedTestResult): StoredSpeedTest {
    const inserted = this.db
      .prepare(`
        INSERT INTO speed_tests (timestamp, download_mbps, upload_mbps, latency_ms, jitter_ms, server)
        VALUES (@timestamp, @download_mbps, @upload_mbps, @latency_ms, @jitter_ms, @server)
      `)
      .run({
        timestamp: result.timestamp,
        download_mbps: result.downloadMbps,
        upload_mbps: result.uploadMbps,
        latency_ms: result.latencyMs,
        jitter_ms: result.jitterMs,
        server: result.server
      })
    return { ...result, id: Number(inserted.lastInsertRowid), error: null }
  }

  speedTestsSince(since: string): StoredSpeedTest[] {
    const rows = this.db
      .prepare('SELECT * FROM speed_tests WHERE timestamp >= ? ORDER BY timestamp ASC, id ASC')
      .all(since) as Array<{
      id: number
      timestamp: string
      download_mbps: number | null
      upload_mbps: number | null
      latency_ms: number | null
      jitter_ms: number | null
      server: string
    }>
    return rows.map((row) => ({
      id: row.id,
      timestamp: row.timestamp,
      downloadMbps: row.download_mbps,
      uploadMbps: row.upload_mbps,
      latencyMs: row.latency_ms,
      jitterMs: row.jitter_ms,
      server: row.server,
      error: null
    }))
  }

  startSession(name: string, now = new Date()): SessionRecord {
    // Only one recording at a time: starting a new session closes any open one.
    this.stopSession(now)
    const trimmed = name.trim() || `Session ${now.toISOString().slice(0, 16).replace('T', ' ')}`
    const result = this.db
      .prepare('INSERT INTO sessions (name, started_at) VALUES (?, ?)')
      .run(trimmed.slice(0, 80), now.toISOString())
    return this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(result.lastInsertRowid) as SessionRecord
  }

  stopSession(now = new Date()): SessionRecord | null {
    const active = this.activeSession()
    if (!active) return null
    this.db.prepare('UPDATE sessions SET ended_at = ? WHERE id = ?').run(now.toISOString(), active.id)
    return this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(active.id) as SessionRecord
  }

  activeSession(): SessionRecord | null {
    return (
      (this.db.prepare('SELECT * FROM sessions WHERE ended_at IS NULL ORDER BY started_at DESC, id DESC LIMIT 1').get() as
        | SessionRecord
        | undefined) ?? null
    )
  }

  getSession(id: number): SessionRecord | null {
    return (this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id) as SessionRecord | undefined) ?? null
  }

  listSessions(limit = 100, now = Date.now()): SessionSummary[] {
    const sessions = this.db
      .prepare('SELECT * FROM sessions ORDER BY started_at DESC, id DESC LIMIT ?')
      .all(limit) as SessionRecord[]
    const aggregate = this.db.prepare(`
      SELECT
        COUNT(*) AS sampleCount,
        AVG(reachable) * 100.0 AS reachablePct,
        AVG(down_mbps) AS avgDownMbps, MAX(down_mbps) AS maxDownMbps,
        AVG(up_mbps) AS avgUpMbps, MAX(up_mbps) AS maxUpMbps,
        AVG(latency_ms) AS avgLatencyMs, MAX(latency_ms) AS maxLatencyMs,
        MAX(drop_rate) AS maxDropRatePct,
        AVG(power_watts) AS avgPowerWatts, MAX(power_watts) AS maxPowerWatts,
        COUNT(latitude) AS gpsPointCount
      FROM samples WHERE timestamp >= ? AND timestamp <= ?
    `)
    return sessions.map((session) => {
      const until = session.ended_at ?? new Date(now).toISOString()
      const stats = aggregate.get(session.started_at, until) as Omit<
        SessionSummary,
        keyof SessionRecord | 'durationSeconds'
      >
      return {
        ...session,
        ...stats,
        reachablePct: stats.sampleCount > 0 ? stats.reachablePct : null,
        durationSeconds: Math.max(0, (Date.parse(until) - Date.parse(session.started_at)) / 1000)
      }
    })
  }

  insertSample(sample: Sample, location?: { latitude: number; longitude: number } | null): StoredSample {
    const result = this.db
      .prepare(`
        INSERT INTO samples (
          timestamp, reachable, dish_state, uptime_seconds, down_mbps, up_mbps,
          latency_ms, drop_rate, obstruction_pct, power_watts, thermal_state,
          thermal_flags_json, raw_json, raw_gz, latitude, longitude
        ) VALUES (
          @timestamp, @reachable, @dish_state, @uptime_seconds, @down_mbps, @up_mbps,
          @latency_ms, @drop_rate, @obstruction_pct, @power_watts, @thermal_state,
          @thermal_flags_json, @raw_json, @raw_gz, @latitude, @longitude
        )
      `)
      .run({
        latitude: location?.latitude ?? null,
        longitude: location?.longitude ?? null,
        timestamp: sample.timestamp,
        reachable: sample.reachable ? 1 : 0,
        dish_state: sample.dish_state,
        uptime_seconds: sample.uptime_seconds,
        down_mbps: sample.down_mbps,
        up_mbps: sample.up_mbps,
        latency_ms: sample.latency_ms,
        drop_rate: sample.drop_rate,
        obstruction_pct: sample.obstruction_pct,
        power_watts: sample.power_watts,
        thermal_state: sample.thermal_state,
        thermal_flags_json: JSON.stringify(sample.thermal_flags),
        // The envelope is gzip-compressed (~5x on this JSON), and only live
        // status flags are kept: history-derived flags grow with dish uptime
        // and bloated rows past 60 KB.
        raw_json: '{}',
        raw_gz: gzipSync(
          JSON.stringify({
            payload: trimRawForStorage(sample.raw),
            flags: liveFlagsOf(sample.flags),
            temperature_celsius: sample.temperature_celsius ?? null
          })
        )
      })
    return { ...sample, id: Number(result.lastInsertRowid) }
  }

  latestSample(): StoredSample | null {
    const row = this.db.prepare('SELECT * FROM samples ORDER BY timestamp DESC, id DESC LIMIT 1').get() as
      | SampleRow
      | undefined
    return row ? rowToSample(row) : null
  }

  samplesSince(since: string): StoredSample[] {
    const rows = this.db
      .prepare('SELECT * FROM samples WHERE timestamp >= ? ORDER BY timestamp ASC, id ASC')
      .all(since) as SampleRow[]
    return rows.map(rowToSample)
  }

  // The health report reads only normalized columns, so skip the compressed
  // payload entirely: gunzipping a month of snapshots is what made long-range
  // exports stall the main process.
  leanSamplesSince(since: string): StoredSample[] {
    const rows = this.db
      .prepare(`SELECT ${LEAN_COLUMNS} FROM samples WHERE timestamp >= ? ORDER BY timestamp ASC, id ASC`)
      .all(since) as LeanSampleRow[]
    return rows.map(rowToLeanSample)
  }

  // CSV keeps the stored payload, so yield rows one at a time and let the
  // caller stream them out rather than materializing the whole window.
  *iterateSamplesSince(since: string): Generator<StoredSample> {
    const statement = this.db.prepare('SELECT * FROM samples WHERE timestamp >= ? ORDER BY timestamp ASC, id ASC')
    for (const row of statement.iterate(since) as Iterable<SampleRow>) {
      yield rowToSample(row)
    }
  }

  samplesBetween(since: string, until: string): StoredSample[] {
    const rows = this.db
      .prepare('SELECT * FROM samples WHERE timestamp >= ? AND timestamp <= ? ORDER BY timestamp ASC, id ASC')
      .all(since, until) as SampleRow[]
    return rows.map(rowToSample)
  }

  // Lean window fetch (no raw payload) for the incident forensics charts: the
  // ±30 min window is small, so this isn't downsampled, but skipping raw_json
  // keeps the gunzip cost and IPC payload down.
  leanSamplesBetween(since: string, until: string): StoredSample[] {
    const rows = this.db
      .prepare(`SELECT ${LEAN_COLUMNS} FROM samples WHERE timestamp >= ? AND timestamp <= ? ORDER BY timestamp ASC, id ASC`)
      .all(since, until) as LeanSampleRow[]
    return rows.map(rowToLeanSample)
  }

  samplePage(range: ViewerRangeKey, page: number, pageSize: number, now = Date.now()): SamplePage {
    const safePage = Math.max(0, Math.floor(page))
    const safePageSize = Math.min(250, Math.max(10, Math.floor(pageSize)))
    const since = range === 'all' ? null : new Date(now - RANGE_MS[range]).toISOString()
    const where = since ? 'WHERE timestamp >= ?' : ''
    const countStatement = this.db.prepare(`SELECT COUNT(*) AS count FROM samples ${where}`)
    const total = (
      since ? countStatement.get(since) : countStatement.get()
    ) as { count: number }
    const query = this.db.prepare(`
      SELECT * FROM samples
      ${where}
      ORDER BY timestamp DESC, id DESC
      LIMIT ? OFFSET ?
    `)
    const rows = (
      since
        ? query.all(since, safePageSize, safePage * safePageSize)
        : query.all(safePageSize, safePage * safePageSize)
    ) as SampleRow[]
    return {
      samples: rows.map(rowToSample),
      total: total.count,
      page: safePage,
      pageSize: safePageSize
    }
  }

  // One lean scan (no raw_json) feeds both the charts and the ribbon: parsing
  // the raw payload of every row in range made each dashboard refresh cost
  // seconds once the database grew past a few hours of samples.
  dashboardSlice(range: RangeKey, now = Date.now()): { samples: StoredSample[]; ribbon: RibbonBucket[] } {
    if (isAggregatedRange(range)) return this.aggregatedDashboardSlice(range, now)
    // 7d sits just below the aggregation threshold, so it materializes every
    // sample in its window - 120,960 of them at a five-second interval - on
    // every refresh. Measured on a Steam Deck that held 17.6% of a core
    // indefinitely, against 3.5% for the aggregated 30d range it is supposed
    // to be cheaper than. Cache the wide-bucket ranges rather than aggregating
    // them, which keeps the extra chart detail this path exists to provide.
    const bucketMs = RANGE_MS[range] / DASHBOARD_BUCKETS
    const cacheable = bucketMs >= MATERIALIZED_CACHE_MIN_BUCKET_MS
    const cacheKey = `${range}:${Math.floor(now / AGGREGATE_CACHE_MS)}`
    if (cacheable) {
      const cached = this.aggregateCache.get(cacheKey)
      if (cached) return cloneAggregate(cached)
    }
    const since = new Date(now - RANGE_MS[range]).toISOString()
    const rows = this.db
      .prepare(`SELECT ${LEAN_COLUMNS} FROM samples WHERE timestamp >= ? ORDER BY timestamp ASC, id ASC`)
      .all(since) as LeanSampleRow[]
    const samples = rows.map(rowToLeanSample)
    const slice = {
      samples: downsampleForDashboard(samples, bucketMs),
      ribbon: aggregateRibbon(samples, range, now)
    }
    if (!cacheable) return slice
    if (this.aggregateCache.size >= AGGREGATE_CACHE_ENTRIES) this.aggregateCache.clear()
    this.aggregateCache.set(cacheKey, slice)
    return cloneAggregate(slice)
  }

  // Long windows can contain more than half a million five-second samples.
  // Aggregate them inside SQLite so the main process only materializes a few
  // hundred chart and ribbon buckets instead of repeatedly deserializing the
  // entire retention window. One scan feeds both outputs: chart buckets are
  // sized to divide a ribbon bucket evenly, so the ribbon folds from them in
  // memory instead of costing a second pass over the same rows.
  private aggregatedDashboardSlice(range: RangeKey, now: number): { samples: StoredSample[]; ribbon: RibbonBucket[] } {
    // A chart point on these ranges spans hours, so recomputing on every
    // five-second sample burns CPU for a result no operator can see change.
    const cacheKey = `${range}:${Math.floor(now / AGGREGATE_CACHE_MS)}`
    const cached = this.aggregateCache.get(cacheKey)
    if (cached) return cloneAggregate(cached)

    const rangeMs = RANGE_MS[range]
    const startTime = now - rangeMs
    const since = new Date(startTime).toISOString()
    const until = new Date(now).toISOString()
    const startSeconds = Math.floor(startTime / 1000)
    const ribbonBucketSeconds = Math.max(1, Math.round(RANGE_BUCKET_MS[range] / 1000))
    const ribbonBucketCount = Math.ceil(rangeMs / RANGE_BUCKET_MS[range])
    // Subdivide each ribbon bucket as finely as the chart budget allows so the
    // two views stay aligned and a single GROUP BY serves both.
    const subdivisions = Math.max(1, Math.floor(DASHBOARD_BUCKETS / ribbonBucketCount))
    const chartBucketSeconds = Math.max(1, Math.round(ribbonBucketSeconds / subdivisions))

    const rows = this.db
      .prepare(`
        SELECT
          CAST((unixepoch(timestamp) - ?) / ? AS INTEGER) AS bucket_index,
          MIN(id) AS id,
          MIN(timestamp) AS timestamp,
          COUNT(*) AS sample_count,
          MAX(reachable) AS reachable,
          MAX(CASE WHEN reachable = 1 THEN dish_state END) AS dish_state,
          MAX(uptime_seconds) AS uptime_seconds,
          MAX(down_mbps) AS down_mbps,
          MAX(up_mbps) AS up_mbps,
          MAX(latency_ms) AS latency_ms,
          MAX(drop_rate) AS drop_rate,
          MAX(obstruction_pct) AS max_obstruction,
          MAX(power_watts) AS power_watts,
          MAX(thermal_state) AS thermal_state,
          json_group_array(DISTINCT CASE WHEN thermal_flags_json <> '{}' THEN thermal_flags_json END) AS flag_sets
        FROM samples
        WHERE timestamp >= ? AND timestamp <= ?
        GROUP BY bucket_index
        ORDER BY bucket_index ASC
      `)
      .all(startSeconds, chartBucketSeconds, since, until) as ChartAggregateRow[]

    const ribbon = aggregateRibbon([], range, now)
    const samples: StoredSample[] = []
    for (const row of rows) {
      const flags = flagNamesFromSets(row.flag_sets)
      samples.push(rowToLeanSample({
        id: row.id,
        timestamp: row.timestamp,
        // A bucket counts as reachable when any sample in it was: collapsing
        // hours of good telemetry because one poll failed hides the data the
        // chart exists to show.
        reachable: row.reachable,
        dish_state: row.dish_state ?? 'UNREACHABLE',
        uptime_seconds: row.uptime_seconds,
        down_mbps: row.down_mbps,
        up_mbps: row.up_mbps,
        latency_ms: row.latency_ms,
        drop_rate: row.drop_rate,
        obstruction_pct: row.max_obstruction,
        power_watts: row.power_watts,
        thermal_state: row.thermal_state,
        thermal_flags_json: '{}',
        raw_gz: null,
        latitude: null,
        longitude: null
      }))

      const bucket = ribbon[Math.floor(row.bucket_index / subdivisions)]
      if (!bucket) continue
      bucket.sampleCount += row.sample_count
      bucket.thermalState = Math.max(bucket.thermalState, row.thermal_state) as RibbonBucket['thermalState']
      bucket.maxLatency = maxNullable(bucket.maxLatency, row.latency_ms)
      bucket.maxDropRate = maxNullable(bucket.maxDropRate, row.drop_rate)
      bucket.maxObstruction = maxNullable(bucket.maxObstruction, row.max_obstruction)
      if (flags.length > 0) bucket.flags = [...new Set([...bucket.flags, ...flags])]
    }

    const slice = { samples, ribbon }
    if (this.aggregateCache.size >= AGGREGATE_CACHE_ENTRIES) this.aggregateCache.clear()
    this.aggregateCache.set(cacheKey, slice)
    return cloneAggregate(slice)
  }

  recentEvents(limit = 40): EventRecord[] {
    const safeLimit = Math.min(500, Math.max(1, Math.floor(limit)))
    return this.db.prepare('SELECT * FROM events ORDER BY started_at DESC LIMIT ?').all(safeLimit) as EventRecord[]
  }

  eventsForRange(since: string, until: string): EventRecord[] {
    return this.db
      .prepare(
        `
        SELECT * FROM events
        WHERE started_at <= ?
          AND (ended_at IS NULL OR ended_at >= ?)
        ORDER BY started_at ASC, id ASC
      `
      )
      .all(until, since) as EventRecord[]
  }

  openEvents(): EventRecord[] {
    return this.db.prepare('SELECT * FROM events WHERE ended_at IS NULL').all() as EventRecord[]
  }

  openEvent(
    type: string,
    severity: EventRecord['severity'],
    startedAt: string,
    message: string,
    openedSampleId: number
  ): EventRecord {
    const result = this.db
      .prepare(`
        INSERT INTO events (type, severity, started_at, message, opened_sample_id)
        VALUES (?, ?, ?, ?, ?)
      `)
      .run(type, severity, startedAt, message, openedSampleId)
    return this.db.prepare('SELECT * FROM events WHERE id = ?').get(result.lastInsertRowid) as EventRecord
  }

  closeEvent(id: number, endedAt: string, closedSampleId: number): EventRecord {
    this.db
      .prepare(`
        UPDATE events
        SET ended_at = ?,
            closed_sample_id = ?,
            duration_seconds = MAX(0, (julianday(?) - julianday(started_at)) * 86400)
        WHERE id = ?
      `)
      .run(endedAt, closedSampleId, endedAt, id)
    return this.db.prepare('SELECT * FROM events WHERE id = ?').get(id) as EventRecord
  }

  getSettings(): Settings {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>
    const stored = Object.fromEntries(rows.map(({ key, value }) => [key, safeJson(value)]))
    return sanitizeSettings({ ...DEFAULT_SETTINGS, ...stored })
  }

  saveSettings(settings: Settings): Settings {
    const sanitized = sanitizeSettings(settings)
    const statement = this.db.prepare(`
      INSERT INTO settings (key, value) VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `)
    const save = this.db.transaction((values: Settings) => {
      Object.entries(values).forEach(([key, value]) => statement.run(key, JSON.stringify(value)))
    })
    save(sanitized)
    return sanitized
  }

  // Mirrors purgeExpiredSamples' cutoff and its keep-referenced-samples rule so
  // the debug panel predicts the same rows the next purge will actually delete.
  health(retentionDays: number, now = Date.now()): DatabaseHealth {
    const cutoff = new Date(now - retentionDays * 86_400_000).toISOString()
    const span = this.db.prepare('SELECT MIN(timestamp) AS oldest, MAX(timestamp) AS newest FROM samples').get() as {
      oldest: string | null
      newest: string | null
    }
    const expiring = this.db
      .prepare(
        `SELECT COUNT(*) AS count FROM samples
         WHERE timestamp < ?
           AND id NOT IN (
             SELECT opened_sample_id FROM events
             UNION
             SELECT closed_sample_id FROM events WHERE closed_sample_id IS NOT NULL
           )`
      )
      .get(cutoff) as { count: number }
    return {
      schemaVersion: this.schemaVersion(),
      integrityOk:
        this.integrityCheck().every((result) => result === 'ok') &&
        (this.db.pragma('foreign_key_check') as unknown[]).length === 0,
      fileBytes: sizeOf(this.path),
      walBytes: sizeOf(`${this.path}-wal`),
      sampleCount: (this.db.prepare('SELECT COUNT(*) AS count FROM samples').get() as { count: number }).count,
      eventCount: (this.db.prepare('SELECT COUNT(*) AS count FROM events').get() as { count: number }).count,
      oldestSample: span.oldest,
      newestSample: span.newest,
      retentionDays,
      retentionCutoff: cutoff,
      expiringSamples: expiring.count
    }
  }

  purgeExpiredSamples(retentionDays: number, now = Date.now()): number {
    const cutoff = new Date(now - retentionDays * 86_400_000).toISOString()
    const purge = this.db.transaction((limit: string) => {
      this.db.prepare('DELETE FROM events WHERE ended_at IS NOT NULL AND started_at < ?').run(limit)
      this.db.prepare('DELETE FROM speed_tests WHERE timestamp < ?').run(limit)
      // Samples referenced by surviving events (e.g. alerts still open past
      // the window) must stay: the FK constraint would fail otherwise.
      return this.db
        .prepare(
          `DELETE FROM samples
           WHERE timestamp < ?
             AND id NOT IN (
               SELECT opened_sample_id FROM events
               UNION
               SELECT closed_sample_id FROM events WHERE closed_sample_id IS NOT NULL
             )`
        )
        .run(limit).changes
    })
    return purge(cutoff)
  }

  close(): void {
    if (this.db.open) this.db.close()
  }

  // One-time cleanup of rows written before ring-buffer trimming existed:
  // strips the stored get_history arrays and reclaims the file space.
  private trimLegacyHistoryPayloads(): void {
    const markerKey = 'migrationHistoryTrimmed'
    const marker = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(markerKey)
    if (marker) return
    const trim = this.db.transaction(() => {
      let changes = 0
      for (const path of ['$.payload.history', '$.history']) {
        changes += this.db
          .prepare(
            `UPDATE samples SET raw_json = json_set(raw_json, '${path}', ?)
             WHERE json_type(raw_json, '${path}') IN ('object', 'array')`
          )
          .run(HISTORY_TRIM_MARKER).changes
      }
      this.db
        .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .run(markerKey, 'true')
      return changes
    })
    const trimmed = trim()
    if (trimmed > 0) {
      this.db.exec('VACUUM')
      logger.info(`Trimmed stored history payloads from ${trimmed} samples and compacted the database`)
    }
  }

  // One-time migration: gzip pre-existing plain-JSON envelopes and drop their
  // history-derived flags (the unbounded-growth bug that reached 60+ KB/row),
  // then reclaim the file space.
  private compressLegacyRawPayloads(): void {
    const markerKey = 'migrationRawCompressed'
    if (this.db.prepare('SELECT value FROM settings WHERE key = ?').get(markerKey)) return
    const rows = this.db
      .prepare("SELECT id, raw_json FROM samples WHERE raw_gz IS NULL AND raw_json != '{}'")
      .all() as Array<{ id: number; raw_json: string }>
    const update = this.db.prepare("UPDATE samples SET raw_gz = ?, raw_json = '{}' WHERE id = ?")
    const compressAll = this.db.transaction(() => {
      for (const row of rows) {
        const envelope = safeJson(row.raw_json)
        if (typeof envelope === 'object' && envelope !== null && 'flags' in envelope) {
          const record = envelope as { flags?: Sample['flags'] }
          record.flags = liveFlagsOf(record.flags ?? {})
        }
        update.run(gzipSync(JSON.stringify(envelope)), row.id)
      }
      this.db
        .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .run(markerKey, 'true')
    })
    compressAll()
    if (rows.length > 0) {
      this.db.exec('VACUUM')
      logger.info(`Compressed raw payloads for ${rows.length} samples and compacted the database`)
    }
  }

  private purgeLegacyDemoData(): number {
    const demoRows = `
      SELECT id FROM samples
      WHERE json_extract(raw_json, '$.payload.source') = 'heatshield_demo'
         OR json_extract(raw_json, '$.source') = 'heatshield_demo'
    `
    const purge = this.db.transaction(() => {
      this.db
        .prepare(`
          DELETE FROM events
          WHERE opened_sample_id IN (${demoRows})
             OR closed_sample_id IN (${demoRows})
        `)
        .run()
      const result = this.db.prepare(`DELETE FROM samples WHERE id IN (${demoRows})`).run()
      this.db.prepare(`DELETE FROM settings WHERE key = 'demoMode'`).run()
      return result.changes
    })
    return purge()
  }
}

const HISTORY_TRIM_MARKER = '(ring buffers trimmed before storage)'

// Bucket count for chart downsampling: buckets can emit a handful of rows
// each (per-metric maxima), so this stays well under a few thousand points.
const DASHBOARD_BUCKETS = 450

// A chart point on an aggregated range spans hours, so a slightly stale slice
// is indistinguishable on screen while saving a full scan every poll.
const AGGREGATE_CACHE_MS = 60_000
const AGGREGATE_CACHE_ENTRIES = 8

// The same bargain applies below the aggregation threshold, but only where a
// chart bucket is wide enough that a minute of staleness cannot move a plotted
// point. At four times the cache window the error stays under a quarter of a
// bucket, which keeps 3d and 7d cached while 6h and 24h - the ranges an
// operator actually watches move - are recomputed on every poll.
const MATERIALIZED_CACHE_MIN_BUCKET_MS = AGGREGATE_CACHE_MS * 4

// Callers mutate the ribbon and sample arrays they receive, so hand out a copy
// rather than letting one dashboard refresh corrupt the cached slice.
function cloneAggregate(slice: { samples: StoredSample[]; ribbon: RibbonBucket[] }): {
  samples: StoredSample[]
  ribbon: RibbonBucket[]
} {
  return {
    samples: slice.samples.map((sample) => ({ ...sample })),
    ribbon: slice.ribbon.map((bucket) => ({ ...bucket, flags: [...bucket.flags] }))
  }
}

// SQLite hands back the distinct non-empty flag objects in the bucket. A
// lexicographic MAX over these strings would let the nominal '{}' mask real
// flags, so the union is taken here instead.
function flagNamesFromSets(flagSets: string): string[] {
  const parsed = safeJson(flagSets)
  if (!Array.isArray(parsed)) return []
  const names = new Set<string>()
  for (const entry of parsed) {
    if (typeof entry !== 'string') continue
    for (const name of activeFlagNames(safeJson(entry))) names.add(name)
  }
  return [...names]
}

// The get_history response repeats ring buffers (~100 KB of arrays per poll)
// whose latest values are already collapsed into the numeric columns; storing
// them per-sample bloats the database by gigabytes per day.
function trimRawForStorage(raw: unknown): unknown {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return raw
  if (!('history' in raw)) return raw
  const rest = { ...(raw as Record<string, unknown>) }
  delete rest.history
  return { ...rest, history: HISTORY_TRIM_MARKER }
}

function safeJson(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

function rowToLeanSample(row: LeanSampleRow): StoredSample {
  return {
    id: row.id,
    timestamp: row.timestamp,
    reachable: Boolean(row.reachable),
    dish_state: row.dish_state,
    uptime_seconds: row.uptime_seconds,
    down_mbps: row.down_mbps,
    up_mbps: row.up_mbps,
    latency_ms: row.latency_ms,
    drop_rate: row.drop_rate,
    obstruction_pct: row.obstruction_pct,
    power_watts: row.power_watts,
    temperature_celsius: null,
    thermal_state: row.thermal_state,
    thermal_flags: (safeJson(row.thermal_flags_json) as Sample['thermal_flags']) ?? {},
    flags: {},
    raw: null
  }
}

function rowToSample(row: SampleRow): StoredSample {
  const envelopeJson = row.raw_gz ? gunzipSync(row.raw_gz).toString('utf8') : row.raw_json
  const rawEnvelope = safeJson(envelopeJson) as {
    payload?: unknown
    flags?: Sample['flags']
    temperature_celsius?: number | null
  }
  return {
    id: row.id,
    timestamp: row.timestamp,
    reachable: Boolean(row.reachable),
    dish_state: row.dish_state,
    uptime_seconds: row.uptime_seconds,
    down_mbps: row.down_mbps,
    up_mbps: row.up_mbps,
    latency_ms: row.latency_ms,
    drop_rate: row.drop_rate,
    obstruction_pct: row.obstruction_pct,
    power_watts: row.power_watts,
    temperature_celsius: rawEnvelope.temperature_celsius ?? null,
    thermal_state: row.thermal_state,
    thermal_flags: (safeJson(row.thermal_flags_json) as Sample['thermal_flags']) ?? {},
    flags: rawEnvelope.flags ?? {},
    raw: rawEnvelope.payload ?? rawEnvelope,
    latitude: row.latitude ?? null,
    longitude: row.longitude ?? null
  }
}

function sanitizeSettings(input: Partial<Settings>): Settings {
  return {
    dishHost: String(input.dishHost ?? DEFAULT_SETTINGS.dishHost).trim() || DEFAULT_SETTINGS.dishHost,
    grpcPort: clampNumber(input.grpcPort, 1, 65535, DEFAULT_SETTINGS.grpcPort),
    pollIntervalSeconds: clampNumber(input.pollIntervalSeconds, 1, 3600, DEFAULT_SETTINGS.pollIntervalSeconds),
    latencyThresholdMs: clampNumber(input.latencyThresholdMs, 1, 60_000, DEFAULT_SETTINGS.latencyThresholdMs),
    dropRateThresholdPct: clampNumber(input.dropRateThresholdPct, 0, 100, DEFAULT_SETTINGS.dropRateThresholdPct),
    obstructionThresholdPct: clampNumber(
      input.obstructionThresholdPct,
      0,
      100,
      DEFAULT_SETTINGS.obstructionThresholdPct
    ),
    retentionDays: clampNumber(input.retentionDays, 1, 3650, DEFAULT_SETTINGS.retentionDays),
    notifyOnClose: Boolean(input.notifyOnClose),
    launchOnLogin: Boolean(input.launchOnLogin),
    manualLatitude: coordinateOrNull(input.manualLatitude, 90),
    manualLongitude: coordinateOrNull(input.manualLongitude, 180),
    apiEnabled: Boolean(input.apiEnabled),
    apiPort: clampNumber(input.apiPort, 1, 65535, DEFAULT_SETTINGS.apiPort),
    apiToken: typeof input.apiToken === 'string' ? input.apiToken.trim().slice(0, 128) : DEFAULT_SETTINGS.apiToken
  }
}

function coordinateOrNull(value: unknown, limit: number): number | null {
  const parsed = Number(value)
  if (value === null || value === undefined || value === '' || !Number.isFinite(parsed)) return null
  return Math.abs(parsed) <= limit ? parsed : null
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback
}

// The -wal file is absent until the first write, so a missing file is 0 bytes
// rather than an error.
function sizeOf(path: string): number {
  try {
    return statSync(path).size
  } catch {
    return 0
  }
}
