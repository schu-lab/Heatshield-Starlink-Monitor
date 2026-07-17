import type { ObstructionMapData, StoredSample } from './types'

type AnyRecord = Record<string, unknown>

export interface DishIdentity {
  id: string
  hardwareVersion: string
  softwareVersion: string
  countryCode: string
  bootCount: number | null
}

export interface ObstructionInsights {
  fractionPct: number | null
  validSeconds: number | null
  timeObstructedPct: number | null
  averageDurationSeconds: number | null
  averageIntervalSeconds: number | null
  patchesValid: number | null
}

export interface AlignmentInsights {
  azimuthDeg: number | null
  elevationDeg: number | null
  tiltDeg: number | null
  desiredAzimuthDeg: number | null
  desiredElevationDeg: number | null
  state: string
  uncertaintyDeg: number | null
}

export interface GpsInsights {
  valid: boolean | null
  satellites: number | null
  convergenceState: string
}

export interface ConnectedRouter {
  id: string
  role: string
  lastSeen: string | null
}

export interface DishOutage {
  severity: string
  reason: string
  startedAt: string | null
  durationSeconds: number | null
}

export interface BootTiming {
  key: string
  label: string
  seconds: number
}

export interface DishInsights {
  identity: DishIdentity
  obstruction: ObstructionInsights
  alignment: AlignmentInsights
  gps: GpsInsights
  routers: ConnectedRouter[]
  outages: DishOutage[]
  bootTimings: BootTiming[]
}

export function extractDishInsights(sample: StoredSample | null): DishInsights {
  const root = record(sample?.raw)
  const statusEnvelope = record(root.status)
  const historyEnvelope = record(root.history)
  const status = record(statusEnvelope.dishGetStatus ?? statusEnvelope.dish_get_status)
  const history = record(historyEnvelope.dishGetHistory ?? historyEnvelope.dish_get_history)
  const device = record(status.deviceInfo ?? status.device_info)
  const obstruction = record(status.obstructionStats ?? status.obstruction_stats)
  const alignment = record(status.alignmentStats ?? status.alignment_stats)
  const gps = record(status.gpsStats ?? status.gps_stats)
  const downstream = record(status.downstreamRouters ?? status.downstream_routers)
  const connected = array(status.connectedRouters ?? status.connected_routers).map(String)
  const eventLog = record(history.eventLog ?? history.event_log)

  return {
    identity: {
      id: text(device.id),
      hardwareVersion: text(device.hardwareVersion ?? device.hardware_version),
      softwareVersion: text(device.softwareVersion ?? device.software_version),
      countryCode: text(device.countryCode ?? device.country_code),
      bootCount: number(device.bootcount ?? device.bootCount)
    },
    obstruction: {
      fractionPct: percent(obstruction.fractionObstructed ?? obstruction.fraction_obstructed),
      validSeconds: number(obstruction.validS ?? obstruction.valid_s),
      timeObstructedPct: percent(obstruction.timeObstructed ?? obstruction.time_obstructed),
      averageDurationSeconds: number(
        obstruction.avgProlongedObstructionDurationS ?? obstruction.avg_prolonged_obstruction_duration_s
      ),
      averageIntervalSeconds: number(
        obstruction.avgProlongedObstructionIntervalS ?? obstruction.avg_prolonged_obstruction_interval_s
      ),
      patchesValid: number(obstruction.patchesValid ?? obstruction.patches_valid)
    },
    alignment: {
      azimuthDeg: number(alignment.boresightAzimuthDeg ?? alignment.boresight_azimuth_deg),
      elevationDeg: number(alignment.boresightElevationDeg ?? alignment.boresight_elevation_deg),
      tiltDeg: number(alignment.tiltAngleDeg ?? alignment.tilt_angle_deg),
      desiredAzimuthDeg: number(alignment.desiredBoresightAzimuthDeg ?? alignment.desired_boresight_azimuth_deg),
      desiredElevationDeg: number(
        alignment.desiredBoresightElevationDeg ?? alignment.desired_boresight_elevation_deg
      ),
      state: text(alignment.attitudeEstimationState ?? alignment.attitude_estimation_state),
      uncertaintyDeg: number(alignment.attitudeUncertaintyDeg ?? alignment.attitude_uncertainty_deg)
    },
    gps: {
      valid: boolean(gps.gpsValid ?? gps.gps_valid),
      satellites: number(gps.gpsSats ?? gps.gps_sats),
      convergenceState: text(gps.pntFilterConvergenceState ?? gps.pnt_filter_convergence_state)
    },
    routers: connected.map((id) => {
      const details = record(downstream[id])
      return {
        id,
        role: text(details.role),
        lastSeen: nanosecondsToIso(details.lastSeen ?? details.last_seen)
      }
    }),
    outages: array(eventLog.events)
      .map((item) => {
        const event = record(item)
        return {
          severity: text(event.severity),
          reason: text(event.reason),
          startedAt: nanosecondsToIso(event.startTimestampNs ?? event.start_timestamp_ns),
          durationSeconds: nanosecondsToSeconds(event.durationNs ?? event.duration_ns)
        }
      })
      .sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? '')),
    bootTimings: extractBootTimings(
      record(status.initializationDurationSeconds ?? status.initialization_duration_seconds)
    )
  }
}

const BOOT_TIMING_LABELS: Array<[key: string, label: string]> = [
  ['rfReady', 'RF ready'],
  ['gpsValid', 'GPS valid'],
  ['attitudeInitialization', 'Attitude initialization'],
  ['burstDetected', 'Burst detected'],
  ['ekfConverged', 'EKF converged'],
  ['initialNetworkEntry', 'Initial network entry'],
  ['firstCplane', 'First control plane'],
  ['networkSchedule', 'Network schedule'],
  ['firstPopPing', 'First PoP ping'],
  ['stableConnection', 'Stable connection']
]

function extractBootTimings(timings: AnyRecord): BootTiming[] {
  return BOOT_TIMING_LABELS.flatMap(([key, label]) => {
    const snakeKey = key.replace(/[A-Z]/g, (character) => `_${character.toLowerCase()}`)
    const seconds = number(timings[key] ?? timings[snakeKey])
    return seconds !== null && seconds > 0 ? [{ key, label, seconds }] : []
  }).sort((a, b) => a.seconds - b.seconds)
}

export function parseObstructionMap(response: unknown): ObstructionMapData | null {
  const envelope = record(response)
  const map = record(envelope.dishGetObstructionMap ?? envelope.dish_get_obstruction_map)
  const rows = number(map.numRows ?? map.num_rows)
  const cols = number(map.numCols ?? map.num_cols)
  const snr = array(map.snr).map(Number).filter(Number.isFinite)
  if (!rows || !cols || snr.length < rows * cols) return null
  return {
    snr,
    numRows: rows,
    numCols: cols,
    minElevationDeg: number(map.minElevationDeg ?? map.min_elevation_deg),
    maxThetaDeg: number(map.maxThetaDeg ?? map.max_theta_deg),
    referenceFrame: text(map.mapReferenceFrame ?? map.map_reference_frame)
  }
}

function record(value: unknown): AnyRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as AnyRecord) : {}
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function text(value: unknown): string {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : ''
}

function number(value: unknown): number | null {
  const parsed = Number(value)
  return value !== null && value !== undefined && Number.isFinite(parsed) ? parsed : null
}

function boolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null
}

function percent(value: unknown): number | null {
  const parsed = number(value)
  return parsed === null ? null : parsed <= 1 ? parsed * 100 : parsed
}

function nanosecondsToIso(value: unknown): string | null {
  try {
    const milliseconds = Number(BigInt(String(value)) / 1_000_000n)
    const date = new Date(milliseconds)
    return Number.isNaN(date.getTime()) ? null : date.toISOString()
  } catch {
    return null
  }
}

function nanosecondsToSeconds(value: unknown): number | null {
  try {
    return Number(BigInt(String(value))) / 1_000_000_000
  } catch {
    return null
  }
}
