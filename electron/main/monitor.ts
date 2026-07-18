import { BrowserWindow, Notification } from 'electron'
import { liveFlagsOf, unreachableSample } from '../../shared/normalization'
import type { AlertStreak, CollectorHealth, DishLocation, Settings } from '../../shared/types'
import { parseDishLocation } from '../../shared/location'
import { AlertEngine } from './alerts'
import { GRPC_PERMISSION_DENIED, GrpcCallError, StarlinkCollector } from './collector'
import { HeatshieldDatabase } from './database'
import { logger } from './logger'

const LOCATION_POLL_MS = 5 * 60_000
const RETENTION_PURGE_MS = 60 * 60_000
// Newer Starlink firmware has removed the local-GPS permission toggle on many
// Mini units, so PermissionDenied is the normal steady state — steer users to
// manual coordinates rather than a menu that may no longer exist.
const LOCATION_LOCKED_HINT =
  'Dish GPS is permission-locked. Set manual coordinates in Settings — newer Starlink firmware no longer offers the unlock toggle (older versions: Settings → Advanced → Debug data → "Allow access on local network").'

export class MonitorService {
  private timer: NodeJS.Timeout | null = null
  private running = false
  private generation = 0
  private collectorMessage = 'Starting collector…'
  private dishLocation: DishLocation | null = null
  private dishLocationError: string | null = null
  private lastLocationAttempt = 0
  private locationInFlight = false
  private lastRetentionPurge = 0
  // Collector health counters, surfaced only in the hidden debug panel. Reset
  // per process, not persisted: they describe this run, not history.
  private lastSuccessAt: string | null = null
  private lastFailureAt: string | null = null
  private lastError: string | null = null
  private consecutiveFailures = 0
  private pollsOk = 0
  private pollsFailed = 0
  private readonly collector = new StarlinkCollector()
  private readonly alerts: AlertEngine

  constructor(private readonly database: HeatshieldDatabase) {
    this.alerts = new AlertEngine(database)
  }

  start(): void {
    if (this.running) return
    this.running = true
    this.generation += 1
    this.collectorMessage = 'Starting collector…'
    this.lastLocationAttempt = 0
    void this.poll(this.generation)
  }

  stop(): void {
    this.running = false
    this.generation += 1
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.collector.reset()
    this.collectorMessage = 'Collection paused'
  }

  restart(): void {
    this.stop()
    this.start()
  }

  getStatusMessage(): string {
    return this.collectorMessage
  }

  isRunning(): boolean {
    return this.running
  }

  getObstructionMap(): Promise<unknown> {
    return this.collector.getObstructionMap(this.database.getSettings())
  }

  health(settings: Settings): CollectorHealth {
    return {
      running: this.running,
      message: this.collectorMessage,
      pollIntervalSeconds: settings.pollIntervalSeconds,
      lastSuccessAt: this.lastSuccessAt,
      lastFailureAt: this.lastFailureAt,
      lastError: this.lastError,
      consecutiveFailures: this.consecutiveFailures,
      pollsOk: this.pollsOk,
      pollsFailed: this.pollsFailed,
      ...this.collector.descriptor()
    }
  }

  alertStreaks(): AlertStreak[] {
    return this.alerts.streaks()
  }

  getDishLocation(): { location: DishLocation | null; error: string | null } {
    return { location: this.dishLocation, error: this.dishLocationError }
  }

  pingDishHost(address: string): Promise<unknown> {
    return this.collector.pingHost(this.database.getSettings(), address)
  }

  private async poll(generation: number): Promise<void> {
    const settings = this.database.getSettings()
    const previous = this.database.latestSample()
    let sample
    try {
      sample = await this.collector.collect(settings)
      this.collectorMessage = `Live gRPC · ${settings.dishHost}:${settings.grpcPort}`
      this.lastSuccessAt = new Date().toISOString()
      this.consecutiveFailures = 0
      this.pollsOk += 1
      void this.updateLocation(settings)
    } catch (error) {
      logger.error('Starlink collection failed:', error)
      sample = unreachableSample(error, previous)
      this.collectorMessage = `Dish unreachable · ${error instanceof Error ? error.message : String(error)}`
      this.lastFailureAt = new Date().toISOString()
      this.lastError = error instanceof Error ? error.message : String(error)
      this.consecutiveFailures += 1
      this.pollsFailed += 1
      this.collector.reset()
    }

    if (!this.running || generation !== this.generation) return
    const stored = this.database.insertSample(sample, this.dishLocation)
    this.purgeExpired(settings)
    const transitions = this.alerts.process(stored, settings)
    transitions.forEach(({ kind, event }) => {
      // Critical and high threshold events notify; warnings stay in-app so
      // routine latency/obstruction blips don't spam the OS.
      if (kind === 'opened' && (event.severity === 'critical' || event.severity === 'high')) {
        if (event.severity === 'critical') process.stdout.write('\x07')
        if (Notification.isSupported()) {
          new Notification({
            title: event.severity === 'critical' ? 'Heatshield critical alert' : 'Heatshield alert',
            body: event.message,
            urgency: event.severity === 'critical' ? 'critical' : 'normal'
          }).show()
        }
      }
      if (kind === 'closed' && settings.notifyOnClose && Notification.isSupported()) {
        new Notification({ title: 'Heatshield alert cleared', body: event.message }).show()
      }
    })

    // The renderer treats this event as a refresh signal and refetches the
    // dashboard, so neither the raw gRPC payload (~100 KB of history ring
    // buffers) nor history-derived flags need to cross the IPC boundary.
    const lean = { ...stored, raw: null, flags: liveFlagsOf(stored.flags) }
    BrowserWindow.getAllWindows().forEach((window) => {
      if (!window.isDestroyed()) window.webContents.send('monitor:sample', lean)
    })

    if (this.running) {
      this.timer = setTimeout(() => void this.poll(generation), settings.pollIntervalSeconds * 1000)
    }
  }

  private purgeExpired(settings: Settings): void {
    const now = Date.now()
    if (now - this.lastRetentionPurge < RETENTION_PURGE_MS) return
    this.lastRetentionPurge = now
    const removed = this.database.purgeExpiredSamples(settings.retentionDays, now)
    if (removed > 0) logger.info(`Retention: removed ${removed} samples older than ${settings.retentionDays} days`)
  }

  private async updateLocation(settings: Settings): Promise<void> {
    if (this.locationInFlight) return
    const now = Date.now()
    if (now - this.lastLocationAttempt < LOCATION_POLL_MS) return
    this.lastLocationAttempt = now
    this.locationInFlight = true
    try {
      const response = await this.collector.getLocation(settings)
      const location = parseDishLocation(response)
      if (location) {
        this.dishLocation = location
        this.dishLocationError = null
      } else {
        this.dishLocationError = 'Dish location response did not include coordinates.'
      }
    } catch (error) {
      this.dishLocationError =
        error instanceof GrpcCallError && error.code === GRPC_PERMISSION_DENIED
          ? LOCATION_LOCKED_HINT
          : `Dish location unavailable · ${error instanceof Error ? error.message : String(error)}`
    } finally {
      this.locationInFlight = false
    }
  }
}
