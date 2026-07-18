import Database from 'better-sqlite3'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { HeatshieldDatabase } from '../electron/main/database'

const enabled = process.env.HEATSHIELD_SCALE_TEST === '1'
const sampleCount = Number(process.env.SCALE_SAMPLE_COUNT ?? 518_400)
const intervalMs = 5_000

describe.runIf(enabled)('production-scale database', () => {
  let directory: string
  let database: HeatshieldDatabase
  let now: number

  beforeAll(() => {
    directory = mkdtempSync(join(tmpdir(), 'heatshield-scale-'))
    database = new HeatshieldDatabase(join(directory, 'scale.db'))
    now = Date.now()
    const raw = new Database(database.path)
    const insert = raw.prepare(`
      INSERT INTO samples (
        timestamp, reachable, dish_state, uptime_seconds, down_mbps, up_mbps,
        latency_ms, drop_rate, obstruction_pct, power_watts, thermal_state,
        thermal_flags_json, raw_json, raw_gz, latitude, longitude
      ) VALUES (?, 1, 'CONNECTED', ?, ?, ?, ?, ?, ?, ?, 0, '{}', '{}', NULL, NULL, NULL)
    `)
    raw.transaction(() => {
      const first = now - sampleCount * intervalMs
      for (let index = 0; index < sampleCount; index += 1) {
        insert.run(
          new Date(first + index * intervalMs).toISOString(),
          index * 5,
          80 + (index % 120),
          8 + (index % 12),
          25 + (index % 40),
          (index % 100) / 100,
          (index % 20) / 100,
          35 + (index % 15)
        )
      }
    })()
    raw.close()
  }, 120_000)

  afterAll(() => {
    database.close()
    rmSync(directory, { recursive: true, force: true })
  })

  it('keeps seven-day dashboard aggregation responsive', () => {
    const started = performance.now()
    const dashboard = database.dashboardSlice('7d', now)
    const elapsed = performance.now() - started
    expect(dashboard.samples.length).toBeGreaterThan(0)
    expect(dashboard.samples.length).toBeLessThan(5_000)
    expect(elapsed).toBeLessThan(5_000)
  })

  it('keeps the full thirty-day dashboard bounded and responsive', () => {
    const started = performance.now()
    const dashboard = database.dashboardSlice('30d', now)
    const elapsed = performance.now() - started
    expect(dashboard.samples.length).toBeGreaterThan(0)
    expect(dashboard.samples.length).toBeLessThanOrEqual(450)
    expect(dashboard.ribbon).toHaveLength(180)
    expect(elapsed).toBeLessThan(5_000)
  })

  it('keeps paging and health checks responsive', () => {
    const pageStarted = performance.now()
    const page = database.samplePage('all', 0, 100, now)
    const pageElapsed = performance.now() - pageStarted
    const healthStarted = performance.now()
    const health = database.health(30, now)
    const healthElapsed = performance.now() - healthStarted
    expect(page.total).toBe(sampleCount)
    expect(pageElapsed).toBeLessThan(1_000)
    expect(health.sampleCount).toBe(sampleCount)
    expect(healthElapsed).toBeLessThan(5_000)
  })

  it('purges expired rows without violating integrity', () => {
    const started = performance.now()
    database.purgeExpiredSamples(30, now + 24 * 60 * 60 * 1000)
    const elapsed = performance.now() - started
    expect(elapsed).toBeLessThan(10_000)
    expect(database.integrityCheck()).toEqual(['ok'])
  })
})
