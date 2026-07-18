import { readFile, writeFile } from 'node:fs/promises'
import { computeSky, parseTleText, toTrackedSatellites, type TrackedSatellite } from '../../shared/sky'
import type { SkyObserver, SkySnapshot } from '../../shared/types'
import { logger } from './logger'

const TLE_URL = 'https://celestrak.org/NORAD/elements/gp.php?GROUP=starlink&FORMAT=tle'
const TLE_REFRESH_MS = 6 * 60 * 60 * 1000
const FETCH_TIMEOUT_MS = 20_000
// CelesTrak rate-limits aggressively (403 on rapid re-downloads) and blocks
// abusive IPs. Never retry a failed fetch faster than this.
const RETRY_BACKOFF_MS = 5 * 60 * 1000

interface TleCacheFile {
  fetchedAt: string
  text: string
}

// Fetches and caches Starlink TLEs, and answers "what is overhead right now"
// for the sky view. TLEs are served stale-while-revalidating: field use means
// the terminal is often the only uplink, so an old cache beats no data — the
// UI shows the TLE age so stale predictions are never mistaken for fresh.
export class SkyService {
  private satellites: TrackedSatellite[] = []
  private fetchedAt: Date | null = null
  private source: 'network' | 'cache' | null = null
  private refreshInFlight: Promise<void> | null = null
  private lastError: string | null = null
  private lastRefreshAttempt = 0
  private diskCacheChecked = false

  constructor(private readonly cachePath: string) {}

  async getSnapshot(observer: SkyObserver | null, now = new Date()): Promise<SkySnapshot> {
    await this.ensureTles()
    const base = {
      tleCount: this.satellites.length,
      tleFetchedAt: this.fetchedAt?.toISOString() ?? null,
      tleSource: this.source
    }
    if (this.satellites.length === 0) {
      return { ...base, satellites: [], servingNoradId: null, observer, error: this.lastError ?? 'No TLE data available yet' }
    }
    if (!observer) {
      return {
        ...base,
        satellites: [],
        servingNoradId: null,
        observer: null,
        error:
          'No observer position. Set manual coordinates in Settings — newer Starlink firmware no longer exposes dish GPS on many Mini units.'
      }
    }
    const sky = computeSky(this.satellites, observer, now)
    return { ...base, satellites: sky.satellites, servingNoradId: sky.servingNoradId, observer, error: null }
  }

  private async ensureTles(): Promise<void> {
    if (this.satellites.length === 0) {
      if (!this.diskCacheChecked) {
        this.diskCacheChecked = true
        await this.loadDiskCache()
      }
      if (this.satellites.length === 0) {
        if (Date.now() - this.lastRefreshAttempt < RETRY_BACKOFF_MS) return
        await this.refresh()
        return
      }
    }
    const age = this.fetchedAt ? Date.now() - this.fetchedAt.getTime() : Number.POSITIVE_INFINITY
    if (age > TLE_REFRESH_MS && Date.now() - this.lastRefreshAttempt >= RETRY_BACKOFF_MS) {
      // Serve what we have; refresh in the background for the next request.
      this.refreshInFlight ??= this.refresh().finally(() => {
        this.refreshInFlight = null
      })
    }
  }

  private async loadDiskCache(): Promise<void> {
    try {
      const cached = JSON.parse(await readFile(this.cachePath, 'utf8')) as TleCacheFile
      const tracked = toTrackedSatellites(parseTleText(cached.text))
      if (tracked.length > 0) {
        this.satellites = tracked
        this.fetchedAt = new Date(cached.fetchedAt)
        this.source = 'cache'
      }
    } catch {
      // No cache yet, or an unreadable one — the network fetch will rebuild it.
    }
  }

  private async refresh(): Promise<void> {
    this.lastRefreshAttempt = Date.now()
    try {
      const response = await fetch(TLE_URL, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
      if (!response.ok) throw new Error(`CelesTrak responded ${response.status}`)
      const text = await response.text()
      const tracked = toTrackedSatellites(parseTleText(text))
      if (tracked.length === 0) throw new Error('CelesTrak response contained no parsable TLEs')
      this.satellites = tracked
      this.fetchedAt = new Date()
      this.source = 'network'
      this.lastError = null
      const cache: TleCacheFile = { fetchedAt: this.fetchedAt.toISOString(), text }
      await writeFile(this.cachePath, JSON.stringify(cache), 'utf8').catch(() => undefined)
    } catch (error) {
      this.lastError = `TLE download failed · ${error instanceof Error ? error.message : String(error)}`
      logger.warn(this.lastError)
    }
  }
}
