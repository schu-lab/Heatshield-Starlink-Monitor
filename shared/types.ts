import type { DowntimeSummary } from './downtime'
import type { RecoverySummary } from './incidents'
import type { HealthScoreBreakdown } from './score'

export type RangeKey = '6h' | '24h' | '3d' | '7d' | '14d' | '30d'
export type ViewerRangeKey = RangeKey | 'all'
export const RANGE_KEYS: readonly RangeKey[] = ['6h', '24h', '3d', '7d', '14d', '30d']
export const VIEWER_RANGE_KEYS: readonly ViewerRangeKey[] = [...RANGE_KEYS, 'all']

export function isRangeKey(value: unknown): value is RangeKey {
  return typeof value === 'string' && RANGE_KEYS.includes(value as RangeKey)
}

export function isViewerRangeKey(value: unknown): value is ViewerRangeKey {
  return typeof value === 'string' && VIEWER_RANGE_KEYS.includes(value as ViewerRangeKey)
}
export type ThermalState = 0 | 1 | 2 | 3
export type FlagValue = boolean | string | number

export interface Sample {
  id?: number
  timestamp: string
  reachable: boolean
  dish_state: string
  uptime_seconds: number | null
  down_mbps: number | null
  up_mbps: number | null
  latency_ms: number | null
  drop_rate: number | null
  obstruction_pct: number | null
  power_watts: number | null
  temperature_celsius?: number | null
  thermal_state: ThermalState
  thermal_flags: Record<string, FlagValue>
  flags: Record<string, FlagValue>
  raw: unknown
}

export interface StoredSample extends Sample {
  id: number
  // Dish GPS fix at sample time, when known (Phase 6 route tracking).
  latitude?: number | null
  longitude?: number | null
}

export interface SessionRecord {
  id: number
  name: string
  started_at: string
  ended_at: string | null
}

export interface SessionSummary extends SessionRecord {
  durationSeconds: number
  sampleCount: number
  reachablePct: number | null
  avgDownMbps: number | null
  maxDownMbps: number | null
  avgUpMbps: number | null
  maxUpMbps: number | null
  avgLatencyMs: number | null
  maxLatencyMs: number | null
  maxDropRatePct: number | null
  avgPowerWatts: number | null
  maxPowerWatts: number | null
  gpsPointCount: number
}

export interface EventRecord {
  id: number
  type: string
  severity: 'warning' | 'high' | 'critical'
  started_at: string
  ended_at: string | null
  duration_seconds: number | null
  message: string
  opened_sample_id: number
  closed_sample_id: number | null
}

export interface Settings {
  dishHost: string
  grpcPort: number
  pollIntervalSeconds: number
  latencyThresholdMs: number
  dropRateThresholdPct: number
  obstructionThresholdPct: number
  retentionDays: number
  notifyOnClose: boolean
  // Register Heatshield as a login item (Windows/macOS) that starts minimized
  // to the tray, so collection doesn't depend on remembering to open the app.
  launchOnLogin: boolean
  // Fallback observer position for the satellite sky view while dish GPS is
  // permission-locked; null means "not set".
  manualLatitude: number | null
  manualLongitude: number | null
  // Read-only local HTTP API. When enabled the collector serves telemetry on
  // 127.0.0.1:apiPort; apiToken (when non-empty) is required as a bearer token.
  apiEnabled: boolean
  apiPort: number
  apiToken: string
}

export interface ApiStatus {
  running: boolean
  port: number | null
  token: string | null
  baseUrl: string | null
  error: string | null
}

// Runtime/build snapshot surfaced in the hidden debug panel (Ctrl+Shift+D).
export interface DebugInfo {
  appVersion: string
  electron: string
  chrome: string
  node: string
  v8: string
  platform: string
  arch: string
  locale: string
  isDev: boolean
  userDataPath: string
  dbPath: string
  logPath: string
  processUptimeSeconds: number
  memoryRssBytes: number
}

// What the local database currently holds, and what retention will take next.
// Retention deletes silently while the collector runs, so `expiringSamples` is
// the only place a user can see data is about to go.
export interface DatabaseHealth {
  schemaVersion: number
  integrityOk: boolean
  fileBytes: number
  walBytes: number
  sampleCount: number
  eventCount: number
  oldestSample: string | null
  newestSample: string | null
  retentionDays: number
  retentionCutoff: string
  expiringSamples: number
}

// One alert rule's live progress toward opening, straight from the engine's
// in-memory streak counters — otherwise invisible until an event opens.
export interface AlertStreak {
  type: string
  title: string
  count: number
  required: number
  open: boolean
  since: string | null
}

export interface CollectorHealth {
  running: boolean
  message: string
  pollIntervalSeconds: number
  lastSuccessAt: string | null
  lastFailureAt: string | null
  lastError: string | null
  consecutiveFailures: number
  pollsOk: number
  pollsFailed: number
  // Populated once reflection has resolved the dish's service descriptor.
  reflectionOk: boolean
  resolvedMethod: string | null
}

// Firmware-drift early warning. normalizeTelemetry() resolves each metric by
// regex against payload keys, so a rename shows up as a metric going null while
// the dish is otherwise healthy — invisible everywhere else in the UI.
export interface MetricMapping {
  metric: string
  resolved: boolean
  // Absent on some hardware/firmware by design (see README known limitations),
  // so an unresolved optional metric is not evidence of drift.
  optional: boolean
}

export interface SchemaDrift {
  sampleTimestamp: string | null
  reachable: boolean
  totalFlags: number
  metrics: MetricMapping[]
}

export interface DebugDiagnostics {
  database: DatabaseHealth
  collector: CollectorHealth
  alerts: AlertStreak[]
  drift: SchemaDrift
}

export interface RibbonBucket {
  start: string
  end: string
  thermalState: ThermalState | -1
  sampleCount: number
  maxLatency: number | null
  maxDropRate: number | null
  maxObstruction: number | null
  flags: string[]
}

export interface DishLocation {
  latitude: number
  longitude: number
  altitudeMeters: number | null
  source: string | null
  updatedAt: string
}

export type SpeedTestPhase = 'latency' | 'download' | 'upload' | 'done' | 'error'

export interface SpeedTestProgress {
  phase: SpeedTestPhase
  progressPct: number
  currentMbps: number | null
  latencyMs: number | null
  jitterMs: number | null
  downloadMbps: number | null
  uploadMbps: number | null
  error: string | null
}

export interface SpeedTestResult {
  id?: number
  timestamp: string
  downloadMbps: number | null
  uploadMbps: number | null
  latencyMs: number | null
  jitterMs: number | null
  server: string
  error: string | null
}

export interface StoredSpeedTest extends SpeedTestResult {
  id: number
}

export interface PingSummary {
  sent: number
  received: number
  lossPct: number | null
  minMs: number | null
  avgMs: number | null
  maxMs: number | null
}

export interface PingRunResult {
  host: string
  deviceOutput: string
  summary: PingSummary | null
  dishResponse: string | null
  dishError: string | null
}

export interface DnsRecordEntry {
  type: string
  value: string
}

export interface DnsLookupResult {
  host: string
  servers: string[]
  records: DnsRecordEntry[]
  timeMs: number
  error: string | null
}

export interface LatencyWaterfall {
  lanMs: number | null
  popMs: number | null
  internetMs: number | null
  internetTarget: string
  measuredAt: string
}

export interface DiagnosticLine {
  tool: 'ping' | 'traceroute'
  line: string
}

export interface DashboardData {
  current: StoredSample | null
  samples: StoredSample[]
  ribbon: RibbonBucket[]
  events: EventRecord[]
  settings: Settings
  dbPath: string
  collectorMessage: string
  collectorRunning: boolean
  dishLocation: DishLocation | null
  dishLocationError: string | null
  speedTests: StoredSpeedTest[]
  activeSession: SessionRecord | null
  // Itemized live health score (shared/score.ts, computeLiveHealthScore).
  health: HealthScoreBreakdown
  // Alert events overlapping the selected range (unlike `events`, which is
  // the most recent N regardless of range) — used for chart event flags.
  rangeEvents: EventRecord[]
  // Offline/throttled time in the selected range attributed by cause
  // (shared/downtime.ts, computed over rangeEvents).
  downtime: DowntimeSummary
  // How the dish typically recovers from thermal shutdown over the selected
  // range (shared/incidents.ts, computed over rangeEvents).
  recovery: RecoverySummary
}

// Focused telemetry around a single incident, for the forensics modal.
export interface IncidentData {
  samples: StoredSample[]
  events: EventRecord[]
}

export interface SamplePage {
  samples: StoredSample[]
  total: number
  page: number
  pageSize: number
}

export interface ObstructionMapData {
  snr: number[]
  numRows: number
  numCols: number
  minElevationDeg: number | null
  maxThetaDeg: number | null
  referenceFrame: string
}

export interface DishInsightsPayload {
  sample: StoredSample | null
  obstructionMap: ObstructionMapData | null
  obstructionError: string | null
}

export interface SkySatellite {
  name: string
  noradId: string
  azimuthDeg: number
  elevationDeg: number
  rangeKm: number
  serving: boolean
}

export interface SkyObserver {
  latitude: number
  longitude: number
  altitudeMeters: number | null
  source: 'dish' | 'manual'
}

export interface SkySnapshot {
  satellites: SkySatellite[]
  servingNoradId: string | null
  tleCount: number
  tleFetchedAt: string | null
  tleSource: 'network' | 'cache' | null
  observer: SkyObserver | null
  error: string | null
}

export interface HeatshieldApi {
  getAppVersion: () => Promise<string>
  getDisplayMode: () => Promise<DisplayMode>
  setKiosk: (enabled: boolean) => Promise<DisplayMode>
  onDisplayModeChanged: (callback: (mode: DisplayMode) => void) => () => void
  quitApp: () => Promise<void>
  getDashboard: (range: RangeKey) => Promise<DashboardData>
  getSettings: () => Promise<Settings>
  saveSettings: (settings: Settings) => Promise<Settings>
  getApiStatus: () => Promise<ApiStatus>
  getDebugInfo: () => Promise<DebugInfo>
  getDebugDiagnostics: () => Promise<DebugDiagnostics>
  openDevTools: () => Promise<void>
  revealDbFile: () => Promise<void>
  backupDatabase: () => Promise<{ canceled: boolean; path?: string }>
  restoreDatabase: () => Promise<{ canceled: boolean; path?: string }>
  exportDiagnosticBundle: () => Promise<{ canceled: boolean; path?: string }>
  exportCsv: (range: RangeKey) => Promise<{ canceled: boolean; path?: string; rows?: number }>
  exportPdfReport: (range: RangeKey) => Promise<{ canceled: boolean; path?: string; findings?: number; samples?: number }>
  getSamples: (range: ViewerRangeKey, page: number, pageSize: number) => Promise<SamplePage>
  getIncident: (startIso: string, endIso: string) => Promise<IncidentData>
  getDishInsights: () => Promise<DishInsightsPayload>
  getSky: () => Promise<SkySnapshot>
  showMainWindow: () => Promise<void>
  startSession: (name: string) => Promise<SessionRecord>
  stopSession: () => Promise<SessionRecord | null>
  listSessions: () => Promise<SessionSummary[]>
  exportSessionPdf: (sessionId: number) => Promise<{ canceled: boolean; path?: string; findings?: number; samples?: number }>
  setCollectorRunning: (running: boolean) => Promise<boolean>
  onSample: (callback: (sample: StoredSample) => void) => () => void
  runSpeedTest: () => Promise<SpeedTestResult>
  cancelSpeedTest: () => Promise<void>
  onSpeedTestProgress: (callback: (progress: SpeedTestProgress) => void) => () => void
  runPing: (host: string) => Promise<PingRunResult>
  runTraceroute: (host: string) => Promise<string>
  lookupDns: (host: string) => Promise<DnsLookupResult>
  getLatencyWaterfall: () => Promise<LatencyWaterfall>
  cancelDiagnostics: () => Promise<void>
  onDiagnosticLine: (callback: (line: DiagnosticLine) => void) => () => void
}

export interface DisplayMode {
  kiosk: boolean
  fullscreen: boolean
}

export const RANGE_MS: Record<RangeKey, number> = {
  '6h': 6 * 60 * 60 * 1000,
  '24h': 24 * 60 * 60 * 1000,
  '3d': 3 * 24 * 60 * 60 * 1000,
  '7d': 7 * 24 * 60 * 60 * 1000,
  '14d': 14 * 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000
}

export const RANGE_BUCKET_MS: Record<RangeKey, number> = {
  '6h': 5 * 60 * 1000,
  '24h': 10 * 60 * 1000,
  '3d': 60 * 60 * 1000,
  '7d': 60 * 60 * 1000,
  '14d': 2 * 60 * 60 * 1000,
  '30d': 4 * 60 * 60 * 1000
}

// Beyond a week the window holds too many samples to materialize per refresh,
// so the dashboard slice is aggregated in SQL instead. Deriving this from the
// window length means a new long range picks up the fast path automatically.
const AGGREGATE_ABOVE_MS = RANGE_MS['7d']

export function isAggregatedRange(range: RangeKey): boolean {
  return RANGE_MS[range] > AGGREGATE_ABOVE_MS
}

// Ranges denominated in days align the ribbon into 24-hour rows and expose a
// worst-day figure. Stated here rather than sniffed from the key's spelling.
export function isMultiDayRange(range: RangeKey): boolean {
  return RANGE_MS[range] >= RANGE_MS['3d']
}

export const DEFAULT_SETTINGS: Settings = {
  dishHost: '192.168.100.1',
  grpcPort: 9200,
  pollIntervalSeconds: 5,
  latencyThresholdMs: 150,
  dropRateThresholdPct: 2,
  obstructionThresholdPct: 1,
  retentionDays: 30,
  notifyOnClose: false,
  launchOnLogin: false,
  manualLatitude: null,
  manualLongitude: null,
  apiEnabled: false,
  apiPort: 8787,
  apiToken: ''
}
