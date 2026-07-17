import {
  degreesToRadians,
  ecfToLookAngles,
  eciToEcf,
  gstime,
  propagate,
  radiansToDegrees,
  twoline2satrec,
  type SatRec
} from 'satellite.js'
import type { SkyObserver, SkySatellite } from './types'

export interface TleEntry {
  name: string
  line1: string
  line2: string
}

export interface TrackedSatellite {
  name: string
  noradId: string
  satrec: SatRec
}

// Starlink terminals track satellites above roughly this elevation; the sky
// view highlights the best candidate inside that cone as "likely serving".
export const SERVING_MIN_ELEVATION_DEG = 25

export function parseTleText(text: string): TleEntry[] {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.length > 0)
  const entries: TleEntry[] = []
  for (let index = 0; index < lines.length - 1; index += 1) {
    if (!lines[index].startsWith('1 ') || !lines[index + 1].startsWith('2 ')) continue
    const previous = index > 0 ? lines[index - 1] : ''
    const name = previous.startsWith('1 ') || previous.startsWith('2 ') ? '' : previous.trim()
    entries.push({ name: name || `NORAD ${lines[index].slice(2, 7).trim()}`, line1: lines[index], line2: lines[index + 1] })
    index += 1
  }
  return entries
}

export function toTrackedSatellites(entries: TleEntry[]): TrackedSatellite[] {
  const tracked: TrackedSatellite[] = []
  for (const entry of entries) {
    try {
      const satrec = twoline2satrec(entry.line1, entry.line2)
      tracked.push({ name: entry.name, noradId: String(satrec.satnum).trim(), satrec })
    } catch {
      // Skip malformed element sets rather than losing the whole batch.
    }
  }
  return tracked
}

export function computeSky(
  satellites: TrackedSatellite[],
  observer: SkyObserver,
  date: Date
): { satellites: SkySatellite[]; servingNoradId: string | null } {
  const gmst = gstime(date)
  const geodetic = {
    latitude: degreesToRadians(observer.latitude),
    longitude: degreesToRadians(observer.longitude),
    height: (observer.altitudeMeters ?? 0) / 1000
  }

  const overhead: SkySatellite[] = []
  for (const { name, noradId, satrec } of satellites) {
    let position
    try {
      position = propagate(satrec, date)?.position
    } catch {
      continue
    }
    if (!position || !Number.isFinite(position.x)) continue
    const look = ecfToLookAngles(geodetic, eciToEcf(position, gmst))
    const elevationDeg = radiansToDegrees(look.elevation)
    if (elevationDeg <= 0) continue
    overhead.push({
      name,
      noradId,
      azimuthDeg: normalizeAzimuth(radiansToDegrees(look.azimuth)),
      elevationDeg,
      rangeKm: look.rangeSat,
      serving: false
    })
  }

  overhead.sort((a, b) => b.elevationDeg - a.elevationDeg)
  const serving = overhead.find((satellite) => satellite.elevationDeg >= SERVING_MIN_ELEVATION_DEG) ?? null
  if (serving) serving.serving = true
  return { satellites: overhead, servingNoradId: serving?.noradId ?? null }
}

function normalizeAzimuth(azimuthDeg: number): number {
  const wrapped = azimuthDeg % 360
  return wrapped < 0 ? wrapped + 360 : wrapped
}
