import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { electronApp, is, optimizer } from '@electron-toolkit/utils'
import { samplesToCsv } from '../../shared/csv'
import { summarizeDowntime } from '../../shared/downtime'
import { parseObstructionMap } from '../../shared/insights'
import { computeSunExposure, extractDishOrientation } from '../../shared/sun'
import { buildHealthReportData, renderHealthReportHtml } from '../../shared/report'
import { computeLiveHealthScore } from '../../shared/score'
import {
  RANGE_MS,
  type ApiStatus,
  type DashboardData,
  type DebugDiagnostics,
  type DebugInfo,
  type RangeKey,
  type Settings,
  type SkySnapshot,
  type StoredSample,
  type ViewerRangeKey
} from '../../shared/types'
import { validateHost, parsePingOutput } from '../../shared/diagnostics'
import { ApiServer, type ApiDataSource } from './apiServer'
import { HeatshieldDatabase } from './database'
import { DiagnosticsService, PING_COUNT } from './diagnostics'
import { MonitorService } from './monitor'
import { SkyService } from './sky'
import { SpeedTestEngine } from './speedtest'
import { TrayController } from './tray'

let database: HeatshieldDatabase
let monitor: MonitorService
let speedTest: SpeedTestEngine
let diagnostics: DiagnosticsService
let sky: SkyService
let tray: TrayController
let apiServer: ApiServer
let apiError: string | null = null
let mainWindow: BrowserWindow | null = null

const APP_ICON = join(__dirname, '../../resources', process.platform === 'win32' ? 'icon.ico' : 'icon.png')

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow()
    return
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1500,
    height: 980,
    minWidth: 1120,
    minHeight: 720,
    icon: APP_ICON,
    show: false,
    backgroundColor: '#080d12',
    title: 'Heatshield',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  mainWindow = window
  window.on('ready-to-show', () => window.show())

  // A dead renderer otherwise leaves a permanently blank window while the
  // collector keeps running in the main process. Reload to recover, but stop
  // if the renderer is crash-looping so we don't reload forever.
  let lastCrashAt = 0
  let rapidCrashes = 0
  window.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') return
    const now = Date.now()
    rapidCrashes = now - lastCrashAt < 30_000 ? rapidCrashes + 1 : 1
    lastCrashAt = now
    const crashLooping = rapidCrashes > 3
    console.error(
      `Renderer process gone (reason: ${details.reason}, exit code: ${details.exitCode}); ` +
        (crashLooping ? 'crash loop detected, not reloading' : 'reloading window')
    )
    if (!crashLooping && !window.isDestroyed()) window.webContents.reload()
  })

  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })

  if (is.dev && process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void window.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function buildDashboardPayload(range: RangeKey): DashboardData {
  const dishLocation = monitor.getDishLocation()
  const slice = database.dashboardSlice(range)
  const current = database.latestSample()
  const settings = database.getSettings()
  // Live health: what is affecting the link right now (current sample +
  // open alerts). Windowed scoring stays in the PDF report.
  const health = computeLiveHealthScore({ current, settings, openEvents: database.openEvents() })
  const nowMs = Date.now()
  const since = new Date(nowMs - RANGE_MS[range]).toISOString()
  const rangeEvents = database.eventsForRange(since, new Date(nowMs).toISOString())
  // Sun model inputs: same observer fallback as the sky view (dish GPS, then
  // manual coordinates), boresight from the latest stored status payload, and
  // a fixed 14-day thermal lookback independent of the selected chart range.
  const sunObserver =
    dishLocation.location !== null
      ? { latitude: dishLocation.location.latitude, longitude: dishLocation.location.longitude, source: 'dish' as const }
      : settings.manualLatitude !== null && settings.manualLongitude !== null
        ? { latitude: settings.manualLatitude, longitude: settings.manualLongitude, source: 'manual' as const }
        : null
  const sunExposure = computeSunExposure({
    observer: sunObserver,
    orientation: extractDishOrientation(current?.raw ?? null),
    thermalEvents: database.eventsForRange(new Date(nowMs - 14 * 86_400_000).toISOString(), new Date(nowMs).toISOString())
  })
  return {
    current,
    samples: slice.samples,
    ribbon: slice.ribbon,
    events: database.recentEvents(),
    settings,
    dbPath: database.path,
    collectorMessage: monitor.getStatusMessage(),
    collectorRunning: monitor.isRunning(),
    dishLocation: dishLocation.location,
    dishLocationError: dishLocation.error,
    speedTests: database.speedTestsSince(since),
    activeSession: database.activeSession(),
    health,
    rangeEvents,
    downtime: summarizeDowntime(rangeEvents, nowMs - RANGE_MS[range], nowMs),
    sunExposure
  }
}

// Metrics normalizeTelemetry() resolves by regex, paired with whether the dish
// is expected to expose them at all. Power and temperature are absent on plenty
// of firmware, so they never count as drift.
const DRIFT_METRICS: Array<{ key: keyof StoredSample; metric: string; optional: boolean }> = [
  { key: 'uptime_seconds', metric: 'uptime_seconds', optional: false },
  { key: 'down_mbps', metric: 'down_mbps', optional: false },
  { key: 'up_mbps', metric: 'up_mbps', optional: false },
  { key: 'latency_ms', metric: 'latency_ms', optional: false },
  { key: 'drop_rate', metric: 'drop_rate', optional: false },
  { key: 'obstruction_pct', metric: 'obstruction_pct', optional: false },
  { key: 'power_watts', metric: 'power_watts', optional: true },
  { key: 'temperature_celsius', metric: 'temperature_celsius', optional: true }
]

function buildDebugDiagnostics(): DebugDiagnostics {
  const settings = database.getSettings()
  const current = database.latestSample()
  return {
    database: database.health(settings.retentionDays),
    collector: monitor.health(settings),
    alerts: monitor.alertStreaks(),
    drift: {
      sampleTimestamp: current?.timestamp ?? null,
      reachable: current?.reachable ?? false,
      totalFlags: current ? Object.keys(current.flags ?? {}).length : 0,
      metrics: DRIFT_METRICS.map(({ key, metric, optional }) => ({
        metric,
        resolved: current ? current[key] !== null && current[key] !== undefined : false,
        optional
      }))
    }
  }
}

function buildSkySnapshot(): Promise<SkySnapshot> {
  const settings = database.getSettings()
  const dish = monitor.getDishLocation().location
  const observer =
    dish !== null
      ? { latitude: dish.latitude, longitude: dish.longitude, altitudeMeters: dish.altitudeMeters, source: 'dish' as const }
      : settings.manualLatitude !== null && settings.manualLongitude !== null
        ? { latitude: settings.manualLatitude, longitude: settings.manualLongitude, altitudeMeters: null, source: 'manual' as const }
        : null
  return sky.getSnapshot(observer)
}

function registerIpc(): void {
  ipcMain.handle('dashboard:get', (_event, range: RangeKey) => buildDashboardPayload(range))
  ipcMain.handle('session:start', (_event, name: string) => database.startSession(String(name ?? '')))
  ipcMain.handle('session:stop', () => database.stopSession())
  ipcMain.handle('session:list', () => database.listSessions())
  ipcMain.handle('session:export-pdf', async (_event, sessionId: number) => {
    const session = database.getSession(Number(sessionId))
    if (!session) throw new Error('Session not found')
    const generatedAt = new Date()
    const until = session.ended_at ?? generatedAt.toISOString()
    const result = await dialog.showSaveDialog({
      title: 'Export session report',
      defaultPath: `heatshield-session-${sanitizeFileName(session.name)}-${session.started_at.slice(0, 10)}.pdf`,
      filters: [{ name: 'PDF report', extensions: ['pdf'] }]
    })
    if (result.canceled || !result.filePath) return { canceled: true }
    const samples = database.samplesBetween(session.started_at, until)
    const report = buildHealthReportData({
      windowLabel: `Session · ${session.name}`,
      windowStartMs: Date.parse(session.started_at),
      windowEndMs: Date.parse(until),
      generatedAt,
      samples,
      events: database.eventsForRange(session.started_at, until),
      settings: database.getSettings(),
      current: samples.at(-1) ?? null
    })
    const pdf = await renderPdf(renderHealthReportHtml(report))
    await writeFile(result.filePath, pdf)
    return { canceled: false, path: result.filePath, findings: report.findings.length, samples: report.stats.sampleCount }
  })
  ipcMain.handle('speedtest:run', async () => {
    const result = await speedTest.run((progress) => {
      BrowserWindow.getAllWindows().forEach((window) => {
        if (!window.isDestroyed()) window.webContents.send('speedtest:progress', progress)
      })
    })
    if (!result.error) database.insertSpeedTest(result)
    return result
  })
  ipcMain.handle('speedtest:cancel', () => speedTest.cancel())
  ipcMain.handle('diag:ping', async (_event, host: string) => {
    const target = assertValidHost(host)
    const [deviceOutput, dish] = await Promise.all([
      diagnostics.runPing(target, (line) => broadcast('diag:line', { tool: 'ping', line })),
      monitor
        .pingDishHost(target)
        .then((response) => ({ response: JSON.stringify(response, null, 2), error: null as string | null }))
        .catch((error: unknown) => ({
          response: null as string | null,
          error: error instanceof Error ? error.message : String(error)
        }))
    ])
    return {
      host: target,
      deviceOutput,
      summary: parsePingOutput(deviceOutput, PING_COUNT),
      dishResponse: dish.response,
      dishError: dish.error
    }
  })
  ipcMain.handle('diag:traceroute', (_event, host: string) => {
    const target = assertValidHost(host)
    return diagnostics.runTraceroute(target, (line) => broadcast('diag:line', { tool: 'traceroute', line }))
  })
  ipcMain.handle('diag:dns', (_event, host: string) => diagnostics.lookupDns(assertValidHost(host)))
  ipcMain.handle('diag:waterfall', () => {
    const settings = database.getSettings()
    return diagnostics.measureWaterfall(settings.dishHost, settings.grpcPort, database.latestSample()?.latency_ms ?? null)
  })
  ipcMain.handle('diag:cancel', () => diagnostics.cancelAll())
  ipcMain.handle('settings:get', () => database.getSettings())
  ipcMain.handle('settings:save', async (_event, settings: Settings) => {
    const previous = database.getSettings()
    const wasRunning = monitor.isRunning()
    const saved = database.saveSettings(settings)
    if (wasRunning && collectorSettingsChanged(previous, saved)) monitor.restart()
    if (apiSettingsChanged(previous, saved)) await syncApiServer()
    if (previous.launchOnLogin !== saved.launchOnLogin) syncLoginItem(saved)
    return saved
  })
  ipcMain.handle('monitor:set-running', (_event, running: boolean) => {
    if (running) monitor.start()
    else monitor.stop()
    return monitor.isRunning()
  })
  ipcMain.handle('samples:list', (_event, range: ViewerRangeKey, page: number, pageSize: number) => {
    const safeRange: ViewerRangeKey = ['6h', '24h', '3d', '7d', 'all'].includes(range) ? range : 'all'
    return database.samplePage(safeRange, page, pageSize)
  })
  ipcMain.handle('insights:get', async () => {
    try {
      const response = await monitor.getObstructionMap()
      return {
        sample: database.latestSample(),
        obstructionMap: parseObstructionMap(response),
        obstructionError: null
      }
    } catch (error) {
      return {
        sample: database.latestSample(),
        obstructionMap: null,
        obstructionError: error instanceof Error ? error.message : String(error)
      }
    }
  })
  ipcMain.handle('app:show-main', () => showMainWindow())
  ipcMain.handle('api:status', (): ApiStatus => apiStatus())
  ipcMain.handle('app:version', () => app.getVersion())
  ipcMain.handle('debug:info', (): DebugInfo => buildDebugInfo())
  ipcMain.handle('debug:diagnostics', (): DebugDiagnostics => buildDebugDiagnostics())
  ipcMain.handle('debug:open-devtools', () => {
    const window = mainWindow && !mainWindow.isDestroyed() ? mainWindow : BrowserWindow.getFocusedWindow()
    window?.webContents.openDevTools({ mode: 'detach' })
  })
  ipcMain.handle('debug:reveal-db', () => shell.showItemInFolder(database.path))
  ipcMain.handle('sky:get', () => buildSkySnapshot())
  ipcMain.handle('csv:export', async (_event, range: RangeKey) => {
    const result = await dialog.showSaveDialog({
      title: 'Export Heatshield samples',
      defaultPath: `heatshield-${range}-${new Date().toISOString().slice(0, 10)}.csv`,
      filters: [{ name: 'CSV file', extensions: ['csv'] }]
    })
    if (result.canceled || !result.filePath) return { canceled: true }
    const since = new Date(Date.now() - RANGE_MS[range]).toISOString()
    const samples = database.samplesSince(since)
    await writeFile(result.filePath, samplesToCsv(samples), 'utf8')
    return { canceled: false, path: result.filePath, rows: samples.length }
  })
  ipcMain.handle('report:export-pdf', async (_event, range: RangeKey) => {
    const safeRange: RangeKey = ['6h', '24h', '3d', '7d'].includes(range) ? range : '24h'
    const result = await dialog.showSaveDialog({
      title: 'Export Heatshield health report',
      defaultPath: `heatshield-health-report-${safeRange}-${new Date().toISOString().slice(0, 10)}.pdf`,
      filters: [{ name: 'PDF report', extensions: ['pdf'] }]
    })
    if (result.canceled || !result.filePath) return { canceled: true }

    const generatedAt = new Date()
    const since = new Date(generatedAt.getTime() - RANGE_MS[safeRange]).toISOString()
    const until = generatedAt.toISOString()
    const settings = database.getSettings()
    const samples = database.samplesSince(since)
    const events = database.eventsForRange(since, until)
    const report = buildHealthReportData({
      windowLabel: safeRange,
      windowStartMs: generatedAt.getTime() - RANGE_MS[safeRange],
      generatedAt,
      samples,
      events,
      settings,
      current: database.latestSample()
    })
    const pdf = await renderPdf(renderHealthReportHtml(report))
    await writeFile(result.filePath, pdf)
    return { canceled: false, path: result.filePath, findings: report.findings.length, samples: report.stats.sampleCount }
  })
}

function broadcast(channel: string, payload: unknown): void {
  BrowserWindow.getAllWindows().forEach((window) => {
    if (!window.isDestroyed()) window.webContents.send(channel, payload)
  })
}

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-z0-9-]+/gi, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'session'
}

function assertValidHost(host: string): string {
  const error = validateHost(String(host))
  if (error) throw new Error(error)
  return String(host).trim()
}

function collectorSettingsChanged(previous: Settings, next: Settings): boolean {
  return (
    previous.dishHost !== next.dishHost ||
    previous.grpcPort !== next.grpcPort ||
    previous.pollIntervalSeconds !== next.pollIntervalSeconds
  )
}

function apiSettingsChanged(previous: Settings, next: Settings): boolean {
  return (
    previous.apiEnabled !== next.apiEnabled ||
    previous.apiPort !== next.apiPort ||
    previous.apiToken !== next.apiToken
  )
}

// Login-item registration is Windows/macOS only, and only meaningful for the
// packaged app — in dev it would register the bare Electron binary. Re-synced
// on every launch so a moved or renamed install self-heals.
function syncLoginItem(settings: Settings): void {
  if (!app.isPackaged || process.platform === 'linux') return
  app.setLoginItemSettings({
    openAtLogin: settings.launchOnLogin,
    // macOS hides via the login-item flag; Windows via our own CLI argument.
    openAsHidden: true,
    args: ['--hidden']
  })
}

function wasLaunchedHidden(): boolean {
  if (process.argv.includes('--hidden')) return true
  return process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAsHidden === true
}

// The read-only source handed to the HTTP server. Settings carried in the
// dashboard payload have their bearer token redacted so it can't leak back out
// through the very API it protects.
const apiSource: ApiDataSource = {
  current: () => database.latestSample(),
  dashboard: (range) => {
    const payload = buildDashboardPayload(range)
    return { ...payload, settings: { ...payload.settings, apiToken: payload.settings.apiToken ? '***' : '' } }
  },
  samples: (range, page, pageSize) => database.samplePage(range, page, pageSize),
  events: (limit) => database.recentEvents(limit),
  speedTests: (range) => database.speedTestsSince(new Date(Date.now() - RANGE_MS[range]).toISOString()),
  sessions: () => database.listSessions(),
  sky: () => buildSkySnapshot(),
  status: () => ({
    collectorRunning: monitor.isRunning(),
    collectorMessage: monitor.getStatusMessage(),
    dishLocation: monitor.getDishLocation().location,
    activeSession: database.activeSession(),
    dbPath: database.path
  })
}

// Reconcile the running server with saved settings. Enabling with a blank token
// mints one and persists it so the panel can display it — an unauthenticated
// localhost API is a foot-gun we opt users out of by default.
async function syncApiServer(): Promise<void> {
  apiError = null
  const settings = database.getSettings()
  if (!settings.apiEnabled) {
    await apiServer.stop().catch(() => undefined)
    return
  }
  if (!settings.apiToken) {
    const token = randomBytes(24).toString('base64url')
    database.saveSettings({ ...settings, apiToken: token })
    settings.apiToken = token
  }
  try {
    await apiServer.start(settings.apiPort, settings.apiToken)
  } catch (error) {
    apiError = error instanceof Error ? error.message : String(error)
    console.error(`Heatshield API failed to start on 127.0.0.1:${settings.apiPort}:`, apiError)
  }
}

function apiStatus(): ApiStatus {
  const port = apiServer.port()
  return {
    running: apiServer.isRunning(),
    port,
    token: database.getSettings().apiToken || null,
    baseUrl: apiServer.isRunning() && port ? `http://127.0.0.1:${port}/api` : null,
    error: apiError
  }
}

function buildDebugInfo(): DebugInfo {
  return {
    appVersion: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    v8: process.versions.v8,
    platform: process.platform,
    arch: process.arch,
    locale: app.getLocale(),
    isDev: is.dev,
    userDataPath: app.getPath('userData'),
    dbPath: database.path,
    logPath: app.getPath('logs'),
    processUptimeSeconds: process.uptime(),
    memoryRssBytes: process.memoryUsage().rss
  }
}

async function renderPdf(html: string): Promise<Buffer> {
  const window = new BrowserWindow({
    width: 900,
    height: 1200,
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  try {
    await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    const pdf = await window.webContents.printToPDF({
      printBackground: true,
      pageSize: 'A4',
      margins: {
        marginType: 'none'
      }
    })
    return Buffer.from(pdf)
  } finally {
    if (!window.isDestroyed()) window.close()
  }
}

// Two instances would run two collectors against the same database; the
// second launch hands off to the first and exits.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => showMainWindow())

  app.whenReady().then(() => {
    electronApp.setAppUserModelId('local.heatshield.monitor')
    app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))
    database = new HeatshieldDatabase(join(app.getPath('userData'), 'heatshield.db'))
    monitor = new MonitorService(database)
    speedTest = new SpeedTestEngine()
    diagnostics = new DiagnosticsService()
    sky = new SkyService(join(app.getPath('userData'), 'tle-starlink.json'))
    tray = new TrayController(database, monitor, showMainWindow)
    apiServer = new ApiServer(apiSource)
    registerIpc()
    // A login-item launch starts in the tray only; the collector runs either
    // way, and the window appears on demand from the tray or a second launch.
    if (!wasLaunchedHidden()) createWindow()
    tray.init()
    monitor.start()
    void syncApiServer()
    syncLoginItem(database.getSettings())

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

// Closing the window no longer quits: the collector keeps logging from the
// tray. Quit via the tray menu (or Cmd+Q on macOS).
app.on('window-all-closed', () => undefined)

app.on('before-quit', () => {
  tray?.destroy()
  diagnostics?.cancelAll()
  monitor?.stop()
  void apiServer?.stop()
  database?.close()
})
