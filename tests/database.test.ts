import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { HeatshieldDatabase } from '../electron/main/database'
import type { RangeKey, Sample } from '../shared/types'

// better-sqlite3 is compiled for Electron's Node ABI (postinstall runs
// electron-builder install-app-deps), so it may not load under the system
// Node that vitest uses. Run these tests with:
//   ELECTRON_RUN_AS_NODE=1 electron node_modules/vitest/vitest.mjs run
// (npm run test:db) — under plain `npm test` they skip.
const sqliteAvailable = (() => {
  try {
    new Database(':memory:').close()
    return true
  } catch {
    return false
  }
})()

if (!sqliteAvailable) {
  console.warn('Skipping HeatshieldDatabase tests: better-sqlite3 is built for a different Node ABI (use npm run test:db).')
}

const HISTORY_TRIM_MARKER = '(ring buffers trimmed before storage)'

function makeSample(timestamp: string, raw: unknown = { status: { ok: true } }): Sample {
  return {
    timestamp,
    reachable: true,
    dish_state: 'CONNECTED',
    uptime_seconds: 100,
    down_mbps: 50,
    up_mbps: 10,
    latency_ms: 30,
    drop_rate: 0,
    obstruction_pct: 0,
    power_watts: 25,
    temperature_celsius: null,
    thermal_state: 0,
    thermal_flags: {},
    flags: {},
    raw
  }
}

describe.runIf(sqliteAvailable)('HeatshieldDatabase', () => {
  let dir: string
  let database: HeatshieldDatabase | null = null

  const open = (): HeatshieldDatabase => {
    dir = mkdtempSync(join(tmpdir(), 'heatshield-test-'))
    database = new HeatshieldDatabase(join(dir, 'test.db'))
    return database
  }

  afterEach(() => {
    database?.close()
    database = null
    rmSync(dir, { recursive: true, force: true })
  })

  it('trims history ring buffers before storing a sample', () => {
    const db = open()
    db.insertSample(
      makeSample(new Date().toISOString(), {
        status: { dishGetStatus: { state: 'CONNECTED' } },
        history: { popPingLatencyMs: Array.from({ length: 900 }, () => 30) }
      })
    )
    const stored = db.latestSample()
    expect((stored?.raw as { history?: unknown }).history).toBe(HISTORY_TRIM_MARKER)
    expect((stored?.raw as { status?: unknown }).status).toEqual({ dishGetStatus: { state: 'CONNECTED' } })
  })

  it('stores compressed envelopes with live flags only', () => {
    const db = open()
    const sample = makeSample(new Date().toISOString())
    sample.flags = {
      'status.dishGetStatus.alerts.roaming': true,
      'history.dishGetHistory.outages[3].cause': 'NO_SCHEDULE'
    }
    db.insertSample(sample)
    const stored = db.latestSample()
    expect(stored?.flags).toEqual({ 'status.dishGetStatus.alerts.roaming': true })
    const raw = new Database(db.path, { readonly: true })
    const row = raw.prepare('SELECT raw_json, LENGTH(raw_gz) gz FROM samples LIMIT 1').get() as {
      raw_json: string
      gz: number
    }
    raw.close()
    expect(row.raw_json).toBe('{}')
    expect(row.gz).toBeGreaterThan(0)
  })

  it('trims pre-existing fat rows once on startup', () => {
    const db = open()
    const path = db.path
    db.insertSample(makeSample(new Date().toISOString()))
    db.close()
    database = null

    // Rewrite the stored row into the legacy fat shape (plain JSON, no gzip
    // column) and clear both markers, simulating a database created before
    // trimming and compression existed.
    const rawDb = new Database(path)
    rawDb
      .prepare('UPDATE samples SET raw_gz = NULL, raw_json = ?')
      .run(
        JSON.stringify({
          payload: { status: { ok: true }, history: { popPingLatencyMs: [1, 2, 3] } },
          flags: {
            'status.dishGetStatus.alerts.thermalThrottle': false,
            'history.dishGetHistory.outages[0].cause': 'THERMAL_SHUTDOWN'
          },
          temperature_celsius: null
        })
      )
    rawDb.prepare("DELETE FROM settings WHERE key IN ('migrationHistoryTrimmed', 'migrationRawCompressed')").run()
    rawDb.close()

    database = new HeatshieldDatabase(path)
    const stored = database.latestSample()
    expect((stored?.raw as { history?: unknown }).history).toBe(HISTORY_TRIM_MARKER)
    // The compression migration gzipped the row and kept only live flags.
    const compressed = new Database(path, { readonly: true })
    const row = compressed.prepare('SELECT raw_json, raw_gz FROM samples LIMIT 1').get() as {
      raw_json: string
      raw_gz: Buffer | null
    }
    compressed.close()
    expect(row.raw_json).toBe('{}')
    expect(row.raw_gz).not.toBeNull()
    expect(stored?.flags).toEqual({ 'status.dishGetStatus.alerts.thermalThrottle': false })
  })

  it('purges samples and closed events beyond retention', () => {
    const db = open()
    const now = Date.now()
    const oldTimestamp = new Date(now - 40 * 86_400_000).toISOString()
    const recentTimestamp = new Date(now - 86_400_000).toISOString()
    const oldUnreferenced = db.insertSample(makeSample(oldTimestamp))
    const oldReferenced = db.insertSample(makeSample(oldTimestamp))
    db.insertSample(makeSample(recentTimestamp))

    const closedEvent = db.openEvent('latency', 'warning', oldTimestamp, 'old event', oldReferenced.id)
    db.closeEvent(closedEvent.id, oldTimestamp, oldReferenced.id)
    db.openEvent('latency', 'warning', oldTimestamp, 'still open', oldReferenced.id)

    const removed = db.purgeExpiredSamples(30, now)
    expect(removed).toBe(1)
    expect(db.latestSample()?.timestamp).toBe(recentTimestamp)
    // The sample anchoring the still-open event survives; the unreferenced one is gone.
    const remainingIds = db.samplePage('all', 0, 10).samples.map((sample) => sample.id)
    expect(remainingIds).not.toContain(oldUnreferenced.id)
    expect(remainingIds).toContain(oldReferenced.id)
    // Open events survive so the alert engine can still close them.
    expect(db.openEvents()).toHaveLength(1)
    expect(db.recentEvents().every((event) => event.message !== 'old event')).toBe(true)
  })

  it('keeps everything inside the retention window', () => {
    const db = open()
    const now = Date.now()
    db.insertSample(makeSample(new Date(now - 86_400_000).toISOString()))
    db.insertSample(makeSample(new Date(now).toISOString()))
    expect(db.purgeExpiredSamples(30, now)).toBe(0)
    expect(db.samplePage('all', 0, 10).total).toBe(2)
  })

  it('builds bounded thirty-day chart and ribbon aggregates', () => {
    const db = open()
    const now = Date.parse('2026-07-18T16:00:00.000Z')
    const old = makeSample(new Date(now - 31 * 86_400_000).toISOString())
    old.latency_ms = 999
    db.insertSample(old)

    const thermal = makeSample(new Date(now - 29 * 86_400_000).toISOString())
    thermal.reachable = false
    thermal.latency_ms = 240
    thermal.thermal_state = 2
    thermal.thermal_flags = { thermalThrottle: true }
    db.insertSample(thermal)

    const recent = makeSample(new Date(now - 10 * 86_400_000).toISOString())
    recent.down_mbps = 175
    db.insertSample(recent)

    const dashboard = db.dashboardSlice('30d', now)
    expect(dashboard.samples.length).toBeLessThanOrEqual(450)
    expect(dashboard.samples.some((sample) => !sample.reachable && sample.latency_ms === 240)).toBe(true)
    expect(dashboard.samples.some((sample) => sample.down_mbps === 175)).toBe(true)
    expect(dashboard.samples.some((sample) => sample.latency_ms === 999)).toBe(false)
    expect(dashboard.ribbon).toHaveLength(180)
    expect(dashboard.ribbon.some((bucket) => bucket.thermalState === 2)).toBe(true)
  })

  it('keeps thermal flags visible when a bucket also holds nominal samples', () => {
    const db = open()
    const now = Date.parse('2026-07-18T16:00:00.000Z')
    // Same four-hour ribbon bucket: one flagged sample among nominal ones.
    // A lexicographic MAX over the stored JSON would report '{}' here,
    // because '}' sorts above '"'.
    const base = now - 10 * 86_400_000
    for (let index = 0; index < 5; index += 1) {
      db.insertSample(makeSample(new Date(base + index * 60_000).toISOString()))
    }
    const throttled = makeSample(new Date(base + 5 * 60_000).toISOString())
    throttled.thermal_state = 2
    throttled.thermal_flags = { 'status.dishGetStatus.alerts.thermalThrottle': true }
    db.insertSample(throttled)

    const heating = makeSample(new Date(base + 6 * 60_000).toISOString())
    heating.thermal_state = 1
    heating.thermal_flags = { 'status.dishGetStatus.alerts.isHeating': true }
    db.insertSample(heating)

    const bucket = db.dashboardSlice('30d', now).ribbon.find((candidate) => candidate.sampleCount > 0)
    expect(bucket).toBeDefined()
    expect(bucket?.sampleCount).toBe(7)
    expect(bucket?.thermalState).toBe(2)
    // The union of every flag seen in the bucket, not one arbitrary winner.
    expect([...(bucket?.flags ?? [])].sort()).toEqual(['isHeating', 'thermalThrottle'])
  })

  it('keeps a chart bucket reachable when only some of its samples failed', () => {
    const db = open()
    const now = Date.parse('2026-07-18T16:00:00.000Z')
    const base = now - 10 * 86_400_000
    const dropped = makeSample(new Date(base).toISOString())
    dropped.reachable = false
    dropped.dish_state = 'UNREACHABLE'
    dropped.latency_ms = null
    dropped.down_mbps = null
    db.insertSample(dropped)

    const good = makeSample(new Date(base + 60_000).toISOString())
    good.latency_ms = 42
    good.down_mbps = 88
    db.insertSample(good)

    // One failed poll must not discard the rest of the bucket: the chart drops
    // unreachable points, so collapsing the bucket would erase hours of data.
    const point = db.dashboardSlice('30d', now).samples.find((sample) => sample.latency_ms === 42)
    expect(point).toBeDefined()
    expect(point?.reachable).toBe(true)
    expect(point?.dish_state).toBe('CONNECTED')
    expect(point?.down_mbps).toBe(88)
  })

  it('records session lifecycles and summarizes their sample window', () => {
    const db = open()
    const t0 = Date.parse('2026-07-07T10:00:00.000Z')
    db.insertSample(makeSample(new Date(t0 - 60_000).toISOString())) // before the session

    const session = db.startSession('Fort Irwin test', new Date(t0))
    expect(session.ended_at).toBeNull()
    expect(db.activeSession()?.id).toBe(session.id)

    db.insertSample(makeSample(new Date(t0 + 5_000).toISOString()), { latitude: 35.26, longitude: -116.68 })
    db.insertSample(makeSample(new Date(t0 + 10_000).toISOString()))
    const stopped = db.stopSession(new Date(t0 + 15_000))
    expect(stopped?.id).toBe(session.id)
    expect(db.activeSession()).toBeNull()

    db.insertSample(makeSample(new Date(t0 + 60_000).toISOString())) // after the session

    const [summary] = db.listSessions()
    expect(summary.id).toBe(session.id)
    expect(summary.durationSeconds).toBe(15)
    expect(summary.sampleCount).toBe(2)
    expect(summary.gpsPointCount).toBe(1)
    expect(summary.avgDownMbps).toBe(50)
    expect(summary.reachablePct).toBe(100)
  })

  it('starting a session closes the previous one', () => {
    const db = open()
    const first = db.startSession('first', new Date('2026-07-07T10:00:00.000Z'))
    const second = db.startSession('second', new Date('2026-07-07T11:00:00.000Z'))
    expect(db.activeSession()?.id).toBe(second.id)
    expect(db.getSession(first.id)?.ended_at).toBe('2026-07-07T11:00:00.000Z')
  })

  it('defaults blank session names and stores sample coordinates', () => {
    const db = open()
    const session = db.startSession('   ', new Date('2026-07-07T10:00:00.000Z'))
    expect(session.name.startsWith('Session ')).toBe(true)
    const stored = db.insertSample(makeSample(new Date().toISOString()), { latitude: 33.2, longitude: -117.4 })
    const roundTripped = db.samplesBetween('2000-01-01', '2100-01-01').find((sample) => sample.id === stored.id)
    expect(roundTripped?.latitude).toBe(33.2)
    expect(roundTripped?.longitude).toBe(-117.4)
  })

  it('keeps range analytics complete while bounding recent-event queries', () => {
    const db = open()
    const timestamp = '2026-07-07T10:00:00.000Z'
    const sample = db.insertSample(makeSample(timestamp))
    for (let index = 0; index < 501; index += 1) {
      db.openEvent(`event_${index}`, 'warning', timestamp, `event ${index}`, sample.id)
    }

    expect(db.eventsForRange('2026-07-07T09:00:00.000Z', '2026-07-07T11:00:00.000Z')).toHaveLength(501)
    expect(db.recentEvents(10_000)).toHaveLength(500)
  })

  it('uses a versioned schema and enforces event foreign keys', () => {
    const db = open()
    expect(db.schemaVersion()).toBe(3)
    expect(db.integrityCheck()).toEqual(['ok'])
    expect(() => db.openEvent('invalid', 'warning', new Date().toISOString(), 'orphan', 999_999)).toThrow()
  })

  it('caches wide-bucket materialized ranges while live ranges stay fresh', () => {
    const db = open()
    const now = Date.parse('2026-07-07T12:00:00.000Z')
    const at = (msAgo: number): string => new Date(now - msAgo).toISOString()
    db.insertSample(makeSample(at(60 * 60 * 1000)))

    const hasSpike = (range: RangeKey): boolean =>
      db.dashboardSlice(range, now).samples.some((sample) => sample.latency_ms === 999)

    expect(hasSpike('7d')).toBe(false)
    expect(hasSpike('24h')).toBe(false)

    db.insertSample({ ...makeSample(at(30 * 60 * 1000)), latency_ms: 999 })

    // A 7d chart bucket spans 22 minutes, so a minute of staleness cannot move
    // a plotted point, and recomputing it every poll measured 17.6% of a core
    // on a Steam Deck. A 24h bucket spans three minutes and has to stay live.
    expect(hasSpike('7d')).toBe(false)
    expect(hasSpike('24h')).toBe(true)
  })

  it('creates and validates a consistent online backup', async () => {
    const db = open()
    db.insertSample(makeSample(new Date().toISOString()))
    const backupPath = join(dir, 'backup.db')
    await db.backup(backupPath)
    expect(HeatshieldDatabase.validateBackup(backupPath)).toEqual({ schemaVersion: 3 })
  })
})
