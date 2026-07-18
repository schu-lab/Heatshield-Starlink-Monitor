import { contextBridge, ipcRenderer } from 'electron'
import type {
  DiagnosticLine,
  DisplayMode,
  HeatshieldApi,
  RangeKey,
  Settings,
  SpeedTestProgress,
  StoredSample,
  ViewerRangeKey
} from '../../shared/types'

const api: HeatshieldApi = {
  getAppVersion: () => ipcRenderer.invoke('app:version'),
  getDisplayMode: () => ipcRenderer.invoke('app:display-mode'),
  setKiosk: (enabled: boolean) => ipcRenderer.invoke('app:set-kiosk', enabled),
  onDisplayModeChanged: (callback: (mode: DisplayMode) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, mode: DisplayMode): void => callback(mode)
    ipcRenderer.on('app:display-mode-changed', listener)
    return () => ipcRenderer.removeListener('app:display-mode-changed', listener)
  },
  quitApp: () => ipcRenderer.invoke('app:quit'),
  getDashboard: (range: RangeKey) => ipcRenderer.invoke('dashboard:get', range),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings: Settings) => ipcRenderer.invoke('settings:save', settings),
  getApiStatus: () => ipcRenderer.invoke('api:status'),
  getDebugInfo: () => ipcRenderer.invoke('debug:info'),
  getDebugDiagnostics: () => ipcRenderer.invoke('debug:diagnostics'),
  openDevTools: () => ipcRenderer.invoke('debug:open-devtools'),
  revealDbFile: () => ipcRenderer.invoke('debug:reveal-db'),
  backupDatabase: () => ipcRenderer.invoke('database:backup'),
  restoreDatabase: () => ipcRenderer.invoke('database:restore'),
  exportDiagnosticBundle: () => ipcRenderer.invoke('debug:export-bundle'),
  exportCsv: (range: RangeKey) => ipcRenderer.invoke('csv:export', range),
  exportPdfReport: (range: RangeKey) => ipcRenderer.invoke('report:export-pdf', range),
  getSamples: (range: ViewerRangeKey, page: number, pageSize: number) =>
    ipcRenderer.invoke('samples:list', range, page, pageSize),
  getIncident: (startIso: string, endIso: string) => ipcRenderer.invoke('incident:get', startIso, endIso),
  getDishInsights: () => ipcRenderer.invoke('insights:get'),
  getSky: () => ipcRenderer.invoke('sky:get'),
  showMainWindow: () => ipcRenderer.invoke('app:show-main'),
  startSession: (name: string) => ipcRenderer.invoke('session:start', name),
  stopSession: () => ipcRenderer.invoke('session:stop'),
  listSessions: () => ipcRenderer.invoke('session:list'),
  exportSessionPdf: (sessionId: number) => ipcRenderer.invoke('session:export-pdf', sessionId),
  setCollectorRunning: (running: boolean) => ipcRenderer.invoke('monitor:set-running', running),
  onSample: (callback: (sample: StoredSample) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, sample: StoredSample): void => callback(sample)
    ipcRenderer.on('monitor:sample', listener)
    return () => ipcRenderer.removeListener('monitor:sample', listener)
  },
  runSpeedTest: () => ipcRenderer.invoke('speedtest:run'),
  cancelSpeedTest: () => ipcRenderer.invoke('speedtest:cancel'),
  onSpeedTestProgress: (callback: (progress: SpeedTestProgress) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: SpeedTestProgress): void => callback(progress)
    ipcRenderer.on('speedtest:progress', listener)
    return () => ipcRenderer.removeListener('speedtest:progress', listener)
  },
  runPing: (host: string) => ipcRenderer.invoke('diag:ping', host),
  runTraceroute: (host: string) => ipcRenderer.invoke('diag:traceroute', host),
  lookupDns: (host: string) => ipcRenderer.invoke('diag:dns', host),
  getLatencyWaterfall: () => ipcRenderer.invoke('diag:waterfall'),
  cancelDiagnostics: () => ipcRenderer.invoke('diag:cancel'),
  onDiagnosticLine: (callback: (line: DiagnosticLine) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, line: DiagnosticLine): void => callback(line)
    ipcRenderer.on('diag:line', listener)
    return () => ipcRenderer.removeListener('diag:line', listener)
  }
}

contextBridge.exposeInMainWorld('heatshield', api)
