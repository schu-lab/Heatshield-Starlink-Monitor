import { pickNumberByPath } from './normalization'
import type { EventRecord } from './types'

// Sun exposure model: where the sun is relative to the dish, when direct sun
// lands on the panel face today, and whether that combination has historically
// meant throttling. Solar position uses the standard NOAA solar calculator
// equations (Meeus-derived, accurate to well under 0.1° — far tighter than
// this feature needs). No atmospheric refraction: it only matters within ~1°
// of the horizon, where sun load is negligible anyway.

const DEG = Math.PI / 180

export interface SolarPosition {
  elevationDeg: number
  // Degrees clockwise from true north.
  azimuthDeg: number
}

export interface SunObserver {
  latitude: number
  longitude: number
  source: 'dish' | 'manual'
}

export interface DishOrientation {
  azimuthDeg: number
  elevationDeg: number
}

// First thermal onset per local day over the lookback window.
export interface ThermalPattern {
  lookbackDays: number
  daysWithThermal: number
  // Minutes-of-day of the first throttle/shutdown onset across affected days.
  typicalOnset: { earliestMinutes: number; latestMinutes: number } | null
}

export type SunRiskLevel = 'none' | 'watch' | 'high'

export interface SunExposure {
  observer: SunObserver | null
  error: string | null
  sunUpNow: boolean
  sunElevationDeg: number | null
  sunAzimuthDeg: number | null
  // Longest contiguous span of strong sun load on the dish face today (local).
  directSunWindow: { start: string; end: string } | null
  peakLoadAt: string | null
  inDirectSunNow: boolean
  // True when the window uses the dish's reported boresight; false means the
  // face-up elevation estimate (no orientation in the latest sample).
  usingOrientation: boolean
  pattern: ThermalPattern
  riskLevel: SunRiskLevel
  riskReason: string
}

export function solarPosition(date: Date, latitude: number, longitude: number): SolarPosition {
  const julianDay = date.getTime() / 86_400_000 + 2_440_587.5
  const century = (julianDay - 2_451_545) / 36_525

  const meanLongitude = wrap360(280.46646 + century * (36_000.76983 + 0.0003032 * century))
  const meanAnomaly = 357.52911 + century * (35_999.05029 - 0.0001537 * century)
  const eccentricity = 0.016708634 - century * (0.000042037 + 0.0000001267 * century)
  const center =
    Math.sin(meanAnomaly * DEG) * (1.914602 - century * (0.004817 + 0.000014 * century)) +
    Math.sin(2 * meanAnomaly * DEG) * (0.019993 - 0.000101 * century) +
    Math.sin(3 * meanAnomaly * DEG) * 0.000289
  const trueLongitude = meanLongitude + center
  const omega = 125.04 - 1934.136 * century
  const apparentLongitude = trueLongitude - 0.00569 - 0.00478 * Math.sin(omega * DEG)

  const meanObliquity =
    23 + (26 + (21.448 - century * (46.815 + century * (0.00059 - century * 0.001813))) / 60) / 60
  const obliquity = meanObliquity + 0.00256 * Math.cos(omega * DEG)

  const declination = Math.asin(Math.sin(obliquity * DEG) * Math.sin(apparentLongitude * DEG)) / DEG

  const y = Math.tan((obliquity / 2) * DEG) ** 2
  const equationOfTimeMinutes =
    (4 / DEG) *
    (y * Math.sin(2 * meanLongitude * DEG) -
      2 * eccentricity * Math.sin(meanAnomaly * DEG) +
      4 * eccentricity * y * Math.sin(meanAnomaly * DEG) * Math.cos(2 * meanLongitude * DEG) -
      0.5 * y * y * Math.sin(4 * meanLongitude * DEG) -
      1.25 * eccentricity * eccentricity * Math.sin(2 * meanAnomaly * DEG))

  const minutesUtc =
    date.getUTCHours() * 60 + date.getUTCMinutes() + date.getUTCSeconds() / 60 + date.getUTCMilliseconds() / 60_000
  const trueSolarMinutes = wrap(minutesUtc + equationOfTimeMinutes + 4 * longitude, 1440)
  const hourAngle = trueSolarMinutes / 4 < 0 ? trueSolarMinutes / 4 + 180 : trueSolarMinutes / 4 - 180

  const zenithCos = clamp(
    Math.sin(latitude * DEG) * Math.sin(declination * DEG) +
      Math.cos(latitude * DEG) * Math.cos(declination * DEG) * Math.cos(hourAngle * DEG),
    -1,
    1
  )
  const zenith = Math.acos(zenithCos) / DEG
  const elevationDeg = 90 - zenith

  const azimuthDenominator = Math.cos(latitude * DEG) * Math.sin(zenith * DEG)
  let azimuthDeg: number
  if (Math.abs(azimuthDenominator) < 1e-9) {
    // Sun at the zenith/nadir: azimuth is undefined; report toward the equator.
    azimuthDeg = latitude >= 0 ? 180 : 0
  } else {
    const azimuthCos = clamp(
      (Math.sin(latitude * DEG) * Math.cos(zenith * DEG) - Math.sin(declination * DEG)) / azimuthDenominator,
      -1,
      1
    )
    const azimuth = Math.acos(azimuthCos) / DEG
    azimuthDeg = hourAngle > 0 ? wrap360(azimuth + 180) : wrap360(540 - azimuth)
  }
  return { elevationDeg, azimuthDeg }
}

// Fraction of full direct sun landing on the dish face (0..1): the cosine of
// the angle between the sun direction and the face normal. Without a reported
// orientation the dish is modeled face-up, which the Mini's shallow mounting
// tilt approximates.
export function sunLoad(sun: SolarPosition, orientation: DishOrientation | null): number {
  if (sun.elevationDeg <= 0) return 0
  if (!orientation) return Math.max(0, Math.sin(sun.elevationDeg * DEG))
  return Math.max(0, dot(unitVector(sun.azimuthDeg, sun.elevationDeg), unitVector(orientation.azimuthDeg, orientation.elevationDeg)))
}

// Boresight angles as reported in get_status alignment stats, when present in
// the stored raw payload.
export function extractDishOrientation(raw: unknown): DishOrientation | null {
  const azimuthDeg = pickNumberByPath(raw, [/boresight_azimuth_deg$/i, /boresightAzimuthDeg$/i])
  const elevationDeg = pickNumberByPath(raw, [/boresight_elevation_deg$/i, /boresightElevationDeg$/i])
  if (azimuthDeg === null || elevationDeg === null) return null
  return { azimuthDeg, elevationDeg }
}

const THERMAL_EVENT_TYPES = new Set(['thermal_throttle', 'thermal_shutdown'])

export function summarizeThermalPattern(
  events: Array<Pick<EventRecord, 'type' | 'started_at'>>,
  now: Date,
  lookbackDays = 14
): ThermalPattern {
  const cutoffMs = now.getTime() - lookbackDays * 86_400_000
  const firstOnsetByDay = new Map<string, number>()
  for (const event of events) {
    if (!THERMAL_EVENT_TYPES.has(event.type)) continue
    const startedMs = Date.parse(event.started_at)
    if (!Number.isFinite(startedMs) || startedMs < cutoffMs || startedMs > now.getTime()) continue
    const started = new Date(startedMs)
    const day = localDayKey(started)
    const minutes = started.getHours() * 60 + started.getMinutes()
    const existing = firstOnsetByDay.get(day)
    if (existing === undefined || minutes < existing) firstOnsetByDay.set(day, minutes)
  }
  const onsets = [...firstOnsetByDay.values()]
  return {
    lookbackDays,
    daysWithThermal: onsets.length,
    typicalOnset: onsets.length
      ? { earliestMinutes: Math.min(...onsets), latestMinutes: Math.max(...onsets) }
      : null
  }
}

// Strong direct sun: within ~60° of the face normal (or sun above 30° in the
// face-up model). Below that the load fraction is under half and heating
// history shows it rarely matters.
const LOAD_THRESHOLD = 0.5
const WINDOW_STEP_MINUTES = 5
// "Direct sun is imminent" horizon for the risk chip.
const APPROACH_MINUTES = 60
// Days with thermal events in the lookback before recurring heat is assumed.
const RECURRING_DAYS = 3

export function computeSunExposure({
  now = new Date(),
  observer,
  orientation,
  thermalEvents,
  lookbackDays = 14
}: {
  now?: Date
  observer: SunObserver | null
  orientation: DishOrientation | null
  thermalEvents: Array<Pick<EventRecord, 'type' | 'started_at'>>
  lookbackDays?: number
}): SunExposure {
  const pattern = summarizeThermalPattern(thermalEvents, now, lookbackDays)
  if (!observer) {
    return {
      observer: null,
      error:
        'No observer position. Set manual coordinates in Settings to enable solar predictions — newer Starlink firmware no longer exposes dish GPS on many Mini units.',
      sunUpNow: false,
      sunElevationDeg: null,
      sunAzimuthDeg: null,
      directSunWindow: null,
      peakLoadAt: null,
      inDirectSunNow: false,
      usingOrientation: false,
      pattern,
      riskLevel: 'none',
      riskReason: 'Sun position unknown without coordinates.'
    }
  }

  const sunNow = solarPosition(now, observer.latitude, observer.longitude)
  const loadNow = sunLoad(sunNow, orientation)

  // Scan the local day for the longest contiguous strong-load run.
  const dayStart = new Date(now)
  dayStart.setHours(0, 0, 0, 0)
  let windowStartMs: number | null = null
  let bestWindow: { startMs: number; endMs: number } | null = null
  let peak = { load: 0, atMs: null as number | null }
  for (let minutes = 0; minutes <= 1440; minutes += WINDOW_STEP_MINUTES) {
    const atMs = dayStart.getTime() + minutes * 60_000
    const load =
      minutes === 1440
        ? 0 // force any open run to close at midnight
        : sunLoad(solarPosition(new Date(atMs), observer.latitude, observer.longitude), orientation)
    if (load > peak.load) peak = { load, atMs }
    if (load >= LOAD_THRESHOLD) {
      windowStartMs ??= atMs
    } else if (windowStartMs !== null) {
      if (!bestWindow || atMs - windowStartMs > bestWindow.endMs - bestWindow.startMs) {
        bestWindow = { startMs: windowStartMs, endMs: atMs - WINDOW_STEP_MINUTES * 60_000 }
      }
      windowStartMs = null
    }
  }

  const directSunWindow = bestWindow
    ? { start: new Date(bestWindow.startMs).toISOString(), end: new Date(bestWindow.endMs).toISOString() }
    : null
  const inDirectSunNow = loadNow >= LOAD_THRESHOLD
  const minutesUntilWindow =
    bestWindow && now.getTime() < bestWindow.startMs ? (bestWindow.startMs - now.getTime()) / 60_000 : null

  const recurring = pattern.daysWithThermal >= RECURRING_DAYS
  let riskLevel: SunRiskLevel = 'none'
  let riskReason: string
  if (inDirectSunNow && recurring) {
    riskLevel = 'high'
    riskReason = `Direct sun on the dish now, and heat events occurred on ${pattern.daysWithThermal} of the last ${pattern.lookbackDays} days.`
  } else if (inDirectSunNow) {
    riskLevel = 'watch'
    riskReason = 'Direct sun on the dish face right now.'
  } else if (minutesUntilWindow !== null && minutesUntilWindow <= APPROACH_MINUTES) {
    riskLevel = recurring ? 'high' : 'watch'
    riskReason = recurring
      ? `Direct sun begins in ~${Math.round(minutesUntilWindow)} min, and heat events occurred on ${pattern.daysWithThermal} of the last ${pattern.lookbackDays} days.`
      : `Direct sun begins in ~${Math.round(minutesUntilWindow)} min.`
  } else if (sunNow.elevationDeg <= 0) {
    riskReason = 'Sun is below the horizon.'
  } else if (!directSunWindow) {
    riskReason = 'No strong direct sun expected on the dish face today.'
  } else if (minutesUntilWindow !== null) {
    riskReason = `Next direct sun window starts later today.`
  } else {
    riskReason = 'Direct sun has passed for today.'
  }

  return {
    observer,
    error: null,
    sunUpNow: sunNow.elevationDeg > 0,
    sunElevationDeg: round1(sunNow.elevationDeg),
    sunAzimuthDeg: round1(sunNow.azimuthDeg),
    directSunWindow,
    peakLoadAt: peak.atMs === null ? null : new Date(peak.atMs).toISOString(),
    inDirectSunNow,
    usingOrientation: orientation !== null,
    pattern,
    riskLevel,
    riskReason
  }
}

function unitVector(azimuthDeg: number, elevationDeg: number): [number, number, number] {
  return [
    Math.cos(elevationDeg * DEG) * Math.sin(azimuthDeg * DEG),
    Math.cos(elevationDeg * DEG) * Math.cos(azimuthDeg * DEG),
    Math.sin(elevationDeg * DEG)
  ]
}

function dot(left: [number, number, number], right: [number, number, number]): number {
  return left[0] * right[0] + left[1] * right[1] + left[2] * right[2]
}

function localDayKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function wrap360(value: number): number {
  return ((value % 360) + 360) % 360
}

function wrap(value: number, period: number): number {
  return ((value % period) + period) % period
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}
