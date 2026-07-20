import { app, BrowserWindow, dialog, ipcMain, Menu, screen, shell } from 'electron'
import { join, resolve } from 'node:path'
import { copyFile, open, readFile, rm, writeFile } from 'node:fs/promises'
import { randomBytes } from 'node:crypto'
import { electronApp, is, optimizer } from '@electron-toolkit/utils'
import { CSV_HEADER_LINE, sampleToCsvLine } from '../../shared/csv'
import { summarizeDowntime } from '../../shared/downtime'
import { summarizeRecovery } from '../../shared/incidents'
import { parseObstructionMap } from '../../shared/insights'
import { buildHealthReportData, renderHealthReportHtml } from '../../shared/report'
import { computeLiveHealthScore } from '../../shared/score'
import { scrubHome, scrubIdentifiers } from '../../shared/redact'
import {
  RANGE_MS,
  isRangeKey,
  isViewerRangeKey,
  type ApiStatus,
  type DashboardData,
  type DebugDiagnostics,
  type DebugInfo,
  type DisplayMode,
  type RangeKey,
  type Sample,
  type Settings,
  type SkySnapshot,
  type StoredSample,
  type ViewerRangeKey
} from '../../shared/types'
import { validateHost, parsePingOutput } from '../../shared/diagnostics'
import {
  booleanSchema,
  parseIncidentWindow,
  parsePage,
  parsePageSize,
  positiveIdSchema,
  sessionNameSchema,
  settingsSchema,
  validationMessage
} from '../../shared/validation'
import { ApiServer, type ApiDataSource } from './apiServer'
import { HeatshieldDatabase } from './database'
import { DiagnosticsService, PING_COUNT } from './diagnostics'
import { MonitorService } from './monitor'
import { SkyService } from './sky'
import { SpeedTestEngine } from './speedtest'
import { TrayController } from './tray'
import { logger } from './logger'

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
const E2E_MODE = process.env.HEATSHIELD_E2E === '1'
const KIOSK_LAUNCH = process.argv.includes('--kiosk')
const CSV_FLUSH_BYTES = 1 << 20

function getDisplayMode(): DisplayMode {
  return {
    kiosk: mainWindow?.isKiosk() ?? false,
    fullscreen: mainWindow?.isFullScreen() ?? false
  }
}

// Hosted CI has no route to a Starlink dish. Give E2E runs one deterministic
// persisted sample and keep the live collector stopped so UI assertions never
// depend on the developer's LAN or on connection-failure timing.
function seedE2eSample(): void {
  if (!E2E_MODE || database.latestSample()) return
  const sample: Sample = {
    timestamp: new Date().toISOString(),
    reachable: true,
    dish_state: 'CONNECTED',
    uptime_seconds: 14 * 60 * 60,
    down_mbps: 0.3,
    up_mbps: 0.1,
    latency_ms: 31,
    drop_rate: 3,
    obstruction_pct: 8,
    power_watts: 21,
    temperature_celsius: null,
    thermal_state: 0,
    thermal_flags: {},
    flags: {},
    raw: { source: 'heatshield_e2e_fixture' }
  }
  database.insertSample(sample)
}

// Leaving fullscreen restores the pre-kiosk bounds, which on an appliance
// panel are the whole screen. Once the desktop panel and title bar take their
// share, the footer - Quit, the database path, the export buttons - falls off
// the bottom, and a touchscreen has no keyboard to recover with.
//
// The usable area cannot be computed here: labwc on the Pi reports workArea as
// the full screen and never accounts for its panel, and Wayland clients cannot
// position themselves. So the decision is handed to the window manager, which
// does know: a window that would fill or overflow its display is maximized,
// and the compositor lays that out inside the real usable area. A window that
// already fits - any normal desktop window - is left exactly as it was.
function fitWindowToWorkArea(window: BrowserWindow): void {
  if (window.isDestroyed() || window.isFullScreen() || window.isKiosk()) return
  const bounds = window.getBounds()
  const display = screen.getDisplayMatching(bounds).bounds
  if (bounds.width >= display.width || bounds.height >= display.height) window.maximize()
}

function showMainWindow(kiosk = false): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    // Recreating a closed window must not silently drop kiosk mode: on the Pi
    // that lands a 1500x980 desktop window on a 1024x600 panel. An existing
    // window keeps whatever state the operator left it in.
    createWindow(true, kiosk || KIOSK_LAUNCH)
    return
  }
  if (kiosk && !mainWindow.isKiosk()) mainWindow.setKiosk(true)
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function createWindow(showWhenReady = true, kiosk = KIOSK_LAUNCH): void {
  // On an appliance panel the screen is often exactly the kiosk size, so a
  // 1024x600 restored window no longer fits once the desktop panel and title
  // bar take their share and the footer lands off-screen. Size against the
  // work area instead. Below-minimum touch displays still get the compact
  // layout, while desktop windows keep a minimum that stays above the compact
  // breakpoint so resizing one never silently turns on kiosk styling.
  const workArea = screen.getPrimaryDisplay().workAreaSize
  const window = new BrowserWindow({
    width: kiosk ? Math.min(1024, workArea.width) : 1500,
    height: kiosk ? Math.min(600, workArea.height) : 980,
    minWidth: Math.min(kiosk ? 800 : 1120, workArea.width),
    minHeight: Math.min(kiosk ? 480 : 820, workArea.height),
    kiosk,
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
  if (showWhenReady) window.on('ready-to-show', () => window.show())

  // Keep the renderer's fullscreen affordance synchronized when kiosk mode
  // changes through the window manager rather than the on-screen control.
  const publishDisplayMode = (): void => {
    if (!window.isDestroyed()) window.webContents.send('app:display-mode-changed', getDisplayMode())
  }
  window.on('enter-full-screen', publishDisplayMode)
  window.on('leave-full-screen', () => {
    fitWindowToWorkArea(window)
    publishDisplayMode()
  })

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
    logger.error(
      `Renderer process gone (reason: ${details.reason}, exit code: ${details.exitCode}); ` +
        (crashLooping ? 'crash loop detected, not reloading' : 'reloading window')
    )
    if (!crashLooping && !window.isDestroyed()) window.webContents.reload()
  })

  window.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const external = new URL(url)
      if (external.protocol === 'https:' && !external.username && !external.password) void shell.openExternal(external.toString())
    } catch {
      logger.warn('Blocked malformed external URL', url)
    }
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, url) => {
    if (url !== window.webContents.getURL()) {
      event.preventDefault()
      logger.warn('Blocked renderer navigation', url)
    }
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
    recovery: summarizeRecovery(rangeEvents, nowMs - RANGE_MS[range], nowMs)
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
  ipcMain.handle('dashboard:get', (_event, range: unknown) => buildDashboardPayload(isRangeKey(range) ? range : '24h'))
  ipcMain.handle('session:start', (_event, name: unknown) => database.startSession(parseInput(sessionNameSchema, name)))
  ipcMain.handle('session:stop', () => database.stopSession())
  ipcMain.handle('session:list', () => database.listSessions())
  ipcMain.handle('session:export-pdf', async (_event, sessionId: unknown) => {
    const session = database.getSession(parseInput(positiveIdSchema, sessionId))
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
  ipcMain.handle('settings:save', async (_event, input: unknown) => {
    const settings = parseInput(settingsSchema, input)
    const previous = database.getSettings()
    const wasRunning = monitor.isRunning()
    const saved = database.saveSettings(settings)
    if (wasRunning && collectorSettingsChanged(previous, saved)) monitor.restart()
    if (apiSettingsChanged(previous, saved)) await syncApiServer()
    if (previous.launchOnLogin !== saved.launchOnLogin) syncLoginItem(saved)
    return saved
  })
  ipcMain.handle('monitor:set-running', (_event, input: unknown) => {
    const running = parseInput(booleanSchema, input)
    if (running) monitor.start()
    else monitor.stop()
    return monitor.isRunning()
  })
  ipcMain.handle('samples:list', (_event, range: unknown, page: unknown, pageSize: unknown) => {
    const safeRange: ViewerRangeKey = isViewerRangeKey(range) ? range : 'all'
    return database.samplePage(safeRange, parsePage(page), parsePageSize(pageSize))
  })
  ipcMain.handle('incident:get', (_event, startIso: unknown, endIso: unknown) => {
    const { start, end } = parseIncidentWindow(startIso, endIso)
    return { samples: database.leanSamplesBetween(start, end), events: database.eventsForRange(start, end) }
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
  ipcMain.handle('app:display-mode', () => getDisplayMode())
  ipcMain.handle('app:set-kiosk', (_event, input: unknown) => {
    if (!mainWindow || mainWindow.isDestroyed()) return getDisplayMode()
    const enabled = parseInput(booleanSchema, input)
    // A window fullscreened by the compositor or a keybinding is not in kiosk
    // mode, and setKiosk(false) is a no-op for it. Clear whichever state the
    // window is actually in, or the on-screen control does nothing and a
    // touchscreen operator has no keyboard to escape with.
    if (enabled) {
      mainWindow.setKiosk(true)
    } else {
      if (mainWindow.isKiosk()) mainWindow.setKiosk(false)
      if (mainWindow.isFullScreen()) mainWindow.setFullScreen(false)
    }
    const mode = getDisplayMode()
    mainWindow.webContents.send('app:display-mode-changed', mode)
    return mode
  })
  ipcMain.handle('app:quit', () => app.quit())
  ipcMain.handle('api:status', (): ApiStatus => apiStatus())
  ipcMain.handle('app:version', () => app.getVersion())
  ipcMain.handle('debug:info', (): DebugInfo => buildDebugInfo())
  ipcMain.handle('debug:diagnostics', (): DebugDiagnostics => buildDebugDiagnostics())
  ipcMain.handle('debug:open-devtools', () => {
    const window = mainWindow && !mainWindow.isDestroyed() ? mainWindow : BrowserWindow.getFocusedWindow()
    window?.webContents.openDevTools({ mode: 'detach' })
  })
  ipcMain.handle('debug:reveal-db', () => shell.showItemInFolder(database.path))
  ipcMain.handle('database:backup', () => backupDatabase())
  ipcMain.handle('database:restore', () => restoreDatabase())
  ipcMain.handle('debug:export-bundle', () => exportDiagnosticBundle())
  ipcMain.handle('sky:get', () => buildSkySnapshot())
  ipcMain.handle('csv:export', async (_event, range: unknown) => {
    const safeRange: RangeKey = isRangeKey(range) ? range : '24h'
    const result = await dialog.showSaveDialog({
      title: 'Export Heatshield samples',
      defaultPath: `heatshield-${safeRange}-${new Date().toISOString().slice(0, 10)}.csv`,
      filters: [{ name: 'CSV file', extensions: ['csv'] }]
    })
    if (result.canceled || !result.filePath) return { canceled: true }
    const since = new Date(Date.now() - RANGE_MS[safeRange]).toISOString()
    // Streamed rather than joined in memory: a 30-day export carries every
    // stored payload and would otherwise build a multi-gigabyte string.
    const handle = await open(result.filePath, 'w')
    let rows = 0
    try {
      await handle.write(CSV_HEADER_LINE, null, 'utf8')
      let chunk = ''
      for (const sample of database.iterateSamplesSince(since)) {
        chunk += sampleToCsvLine(sample)
        rows += 1
        if (chunk.length >= CSV_FLUSH_BYTES) {
          await handle.write(chunk, null, 'utf8')
          chunk = ''
        }
      }
      if (chunk) await handle.write(chunk, null, 'utf8')
    } finally {
      await handle.close()
    }
    return { canceled: false, path: result.filePath, rows }
  })
  ipcMain.handle('report:export-pdf', async (_event, range: unknown) => {
    const safeRange: RangeKey = isRangeKey(range) ? range : '24h'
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
    const samples = database.leanSamplesSince(since)
    const events = database.eventsForRange(since, until)
    const obstructionMap = await reportObstructionMap()
    const report = buildHealthReportData({
      windowLabel: safeRange,
      windowStartMs: generatedAt.getTime() - RANGE_MS[safeRange],
      generatedAt,
      samples,
      events,
      settings,
      current: database.latestSample(),
      obstructionMap
    })
    const pdf = await renderPdf(renderHealthReportHtml(report))
    await writeFile(result.filePath, pdf)
    return { canceled: false, path: result.filePath, findings: report.findings.length, samples: report.stats.sampleCount }
  })
}

async function reportObstructionMap(): Promise<ReturnType<typeof parseObstructionMap>> {
  try {
    return parseObstructionMap(await monitor.getObstructionMap())
  } catch {
    return null
  }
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

function parseInput<T>(schema: { parse(value: unknown): T }, value: unknown): T {
  try {
    return schema.parse(value)
  } catch (error) {
    throw new Error(`Invalid request: ${validationMessage(error)}`)
  }
}

async function backupDatabase(): Promise<{ canceled: boolean; path?: string }> {
  const date = new Date().toISOString().slice(0, 10)
  const result = await dialog.showSaveDialog({
    title: 'Back up Heatshield database',
    defaultPath: `heatshield-backup-${date}.db`,
    filters: [{ name: 'Heatshield database', extensions: ['db'] }]
  })
  if (result.canceled || !result.filePath) return { canceled: true }
  if (resolve(result.filePath) === resolve(database.path)) throw new Error('Choose a location other than the active database')
  await database.backup(result.filePath)
  logger.info('Database backup created', result.filePath)
  return { canceled: false, path: result.filePath }
}

async function restoreDatabase(): Promise<{ canceled: boolean; path?: string }> {
  const result = await dialog.showOpenDialog({
    title: 'Restore Heatshield database',
    properties: ['openFile'],
    filters: [{ name: 'Heatshield database', extensions: ['db'] }]
  })
  const source = result.filePaths[0]
  if (result.canceled || !source) return { canceled: true }
  if (resolve(source) === resolve(database.path)) throw new Error('The selected file is already the active database')
  HeatshieldDatabase.validateBackup(source)

  const safetyPath = `${database.path}.before-restore-${new Date().toISOString().replaceAll(':', '-').slice(0, 19)}.db`
  await database.backup(safetyPath)
  logger.info('Validated database restore; safety backup created', safetyPath)
  monitor.stop()
  diagnostics.cancelAll()
  await apiServer.stop().catch((error: unknown) => logger.warn('API stop during restore failed', error))
  database.close()

  try {
    await copyFile(source, database.path)
    await Promise.all([rm(`${database.path}-wal`, { force: true }), rm(`${database.path}-shm`, { force: true })])
  } catch (error) {
    logger.error('Database restore failed; restoring safety backup', error)
    await copyFile(safetyPath, database.path)
    app.relaunch()
    app.exit(1)
    throw error
  }

  logger.info('Database restored successfully; restarting Heatshield')
  app.relaunch()
  app.exit(0)
  return { canceled: false, path: source }
}

async function exportDiagnosticBundle(): Promise<{ canceled: boolean; path?: string }> {
  const result = await dialog.showSaveDialog({
    title: 'Export redacted diagnostic bundle',
    defaultPath: `heatshield-diagnostics-${new Date().toISOString().slice(0, 10)}.json`,
    filters: [{ name: 'JSON diagnostic bundle', extensions: ['json'] }]
  })
  if (result.canceled || !result.filePath) return { canceled: true }

  const logPath = logger.transports.file.getFile().path
  const logText = await readFile(logPath, 'utf8').catch(() => '')
  const settings = database.getSettings()
  const currentSample = database.latestSample()
  const bundle = scrubIdentifiers({
    generatedAt: new Date().toISOString(),
    debug: scrubPaths(buildDebugInfo()),
    diagnostics: buildDebugDiagnostics(),
    settings: {
      ...settings,
      apiToken: settings.apiToken ? '***' : '',
      manualLatitude: null,
      manualLongitude: null
    },
    currentSample: currentSample ? { ...currentSample, latitude: null, longitude: null } : null,
    logs: scrubHome(logText.slice(-512 * 1024))
  })
  await writeFile(result.filePath, JSON.stringify(bundle, null, 2), 'utf8')
  logger.info('Redacted diagnostic bundle exported', result.filePath)
  return { canceled: false, path: result.filePath }
}

function scrubPaths(info: DebugInfo): DebugInfo {
  return {
    ...info,
    userDataPath: scrubHome(info.userDataPath),
    dbPath: scrubHome(info.dbPath),
    logPath: scrubHome(info.logPath)
  }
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
    logger.error(`Heatshield API failed to start on 127.0.0.1:${settings.apiPort}:`, apiError)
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
    logPath: logger.transports.file.getFile().path,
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
// second launch hands off to the first and exits. Isolated packaged smoke
// tests opt out explicitly and always use a temporary user-data directory.
const hasSingleInstanceLock = E2E_MODE || app.requestSingleInstanceLock()
if (!hasSingleInstanceLock) {
  app.quit()
} else {
  // The Pi starts collection hidden at login. A later desktop launch is the
  // second instance, so carry its kiosk request over to the existing process.
  app.on('second-instance', (_event, argv) => showMainWindow(argv.includes('--kiosk')))

  app.whenReady().then(() => {
    electronApp.setAppUserModelId('local.heatshield.monitor')
    // autoHideMenuBar only parks the default menu behind Alt - the menu still
    // exists and some Linux desktops render it regardless, which cost a row of
    // an 800px Steam Deck panel that has none to spare. macOS keeps its menu:
    // there it lives in the system bar rather than the window and carries the
    // standard Quit and clipboard accelerators.
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null)
    app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))
    database = new HeatshieldDatabase(join(app.getPath('userData'), 'heatshield.db'))
    seedE2eSample()
    monitor = new MonitorService(database)
    speedTest = new SpeedTestEngine()
    diagnostics = new DiagnosticsService()
    sky = new SkyService(join(app.getPath('userData'), 'tle-starlink.json'))
    tray = new TrayController(database, monitor, showMainWindow)
    apiServer = new ApiServer(apiSource)
    registerIpc()
    const smokeMarker = process.env.HEATSHIELD_SMOKE_MARKER
    if (smokeMarker) {
      createWindow(false)
      mainWindow?.webContents.once('did-finish-load', () => {
        void writeFile(
          smokeMarker,
          JSON.stringify({ title: mainWindow?.getTitle(), schemaVersion: database.schemaVersion() }),
          'utf8'
        ).finally(() => app.quit())
      })
      return
    }
    // A login-item launch starts in the tray only; the collector runs either
    // way, and the window appears on demand from the tray or a second launch.
    if (!wasLaunchedHidden()) createWindow()
    tray.init()
    if (!E2E_MODE) monitor.start()
    void syncApiServer()
    syncLoginItem(database.getSettings())

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  }).catch((error: unknown) => {
    // Every startup step runs inside this promise, so a database that fails
    // its integrity check used to surface as an unhandled rejection: the
    // process stayed up with no window and no message, which an operator
    // reads as "Heatshield will not launch". Restore lives in Settings, and a
    // window is precisely what this failure denies them, so the recovery
    // route has to be offered here instead.
    logger.error('Heatshield failed to start', error)
    const databasePath = join(app.getPath('userData'), 'heatshield.db')
    const reason = error instanceof Error ? error.message : String(error)
    const choice = dialog.showMessageBoxSync({
      type: 'error',
      title: 'Heatshield could not start',
      message: 'Heatshield could not open its database.',
      detail:
        `${reason}\n\nThe database is at:\n${databasePath}\n\n` +
        'Restoring a backup over that file, or moving it aside to start from ' +
        'an empty database, will let Heatshield open again. Moving it aside ' +
        'keeps the unreadable copy for recovery rather than discarding it.',
      buttons: ['Show database folder', 'Quit'],
      defaultId: 0,
      cancelId: 1
    })
    if (choice === 0) shell.showItemInFolder(databasePath)
    app.quit()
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
