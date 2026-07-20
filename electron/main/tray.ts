import { BrowserWindow, Menu, Tray, app, nativeImage, screen } from 'electron'
import { join } from 'node:path'
import { is } from '@electron-toolkit/utils'
import type { HeatshieldDatabase } from './database'
import type { MonitorService } from './monitor'

const TOOLTIP_REFRESH_MS = 15_000
const APP_ICON = join(__dirname, '../../resources', process.platform === 'win32' ? 'icon.ico' : 'icon.png')

function formatShortNumber(value: number | null, digits: number): string {
  return value === null || !Number.isFinite(value) ? '—' : value.toFixed(digits)
}
const POPOVER_WIDTH = 340
// Starting height only. The popover is measured against its rendered content
// before each show, because the natural height depends on fonts and locale and
// a fixed value clips the actions row on displays or themes that render taller.
const POPOVER_HEIGHT = 430
const POPOVER_MIN_HEIGHT = 240
const POPOVER_MARGIN = 16

// System-tray presence: tooltip with live stats, a compact popover on click,
// and the reason the app can keep collecting with the main window closed.
export class TrayController {
  private tray: Tray | null = null
  private popover: BrowserWindow | null = null
  private tooltipTimer: NodeJS.Timeout | null = null

  constructor(
    private readonly database: HeatshieldDatabase,
    private readonly monitor: MonitorService,
    private readonly showMain: () => void
  ) {}

  init(): void {
    const icon = nativeImage.createFromPath(APP_ICON)
    this.tray = new Tray(process.platform === 'darwin' ? icon.resize({ width: 16, height: 16 }) : icon)
    this.tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open dashboard', click: () => this.showMain() },
        { label: 'Quick status', click: () => this.togglePopover() },
        { type: 'separator' },
        { label: 'Start collector', click: () => this.monitor.start() },
        { label: 'Stop collector', click: () => this.monitor.stop() },
        { type: 'separator' },
        { label: 'Quit Heatshield', click: () => app.quit() }
      ])
    )
    this.tray.on('click', () => this.togglePopover())
    this.updateTooltip()
    this.tooltipTimer = setInterval(() => this.updateTooltip(), TOOLTIP_REFRESH_MS)
  }

  destroy(): void {
    if (this.tooltipTimer) clearInterval(this.tooltipTimer)
    this.tooltipTimer = null
    if (this.popover && !this.popover.isDestroyed()) this.popover.destroy()
    this.popover = null
    this.tray?.destroy()
    this.tray = null
  }

  private updateTooltip(): void {
    if (!this.tray) return
    const sample = this.database.latestSample()
    if (!sample) {
      this.tray.setToolTip('Heatshield · waiting for first sample')
      return
    }
    const line = sample.reachable
      ? `↓${formatShortNumber(sample.down_mbps, 1)} ↑${formatShortNumber(sample.up_mbps, 1)} Mbps · ${formatShortNumber(sample.latency_ms, 0)} ms`
      : 'dish unreachable'
    this.tray.setToolTip(`Heatshield · ${this.monitor.isRunning() ? line : 'collection paused'}`)
  }

  private togglePopover(): void {
    if (this.popover && !this.popover.isDestroyed() && this.popover.isVisible()) {
      this.popover.hide()
      return
    }
    void this.showPopover()
  }

  private ensurePopover(): BrowserWindow {
    if (this.popover && !this.popover.isDestroyed()) return this.popover
    const window = new BrowserWindow({
      width: POPOVER_WIDTH,
      height: POPOVER_HEIGHT,
      icon: APP_ICON,
      show: false,
      frame: false,
      resizable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      backgroundColor: '#080d12',
      webPreferences: {
        preload: join(__dirname, '../preload/index.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    })
    window.on('blur', () => {
      if (!window.isDestroyed()) window.hide()
    })
    if (is.dev && process.env.ELECTRON_RENDERER_URL) {
      void window.loadURL(`${process.env.ELECTRON_RENDERER_URL}#tray`)
    } else {
      void window.loadFile(join(__dirname, '../renderer/index.html'), { hash: 'tray' })
    }
    this.popover = window
    return window
  }

  // Ask the renderer how tall its content actually is, then clamp to what the
  // display can show. Falls back to the starting height if the measurement is
  // unavailable, which is better than assuming a value that may clip.
  private async measureContentHeight(window: BrowserWindow, available: number): Promise<number> {
    try {
      const measured = (await window.webContents.executeJavaScript(
        'Math.ceil(document.documentElement.scrollHeight)',
        true
      )) as unknown
      if (typeof measured !== 'number' || !Number.isFinite(measured) || measured <= 0) return POPOVER_HEIGHT
      return Math.min(Math.max(Math.round(measured), POPOVER_MIN_HEIGHT), available)
    } catch {
      return POPOVER_HEIGHT
    }
  }

  private async showPopover(): Promise<void> {
    if (!this.tray) return
    const window = this.ensurePopover()
    if (window.webContents.isLoading()) {
      await new Promise<void>((resolve) => window.webContents.once('did-finish-load', () => resolve()))
    }
    if (window.isDestroyed()) return

    const trayBounds = this.tray.getBounds()
    const workArea = screen.getDisplayNearestPoint({ x: trayBounds.x, y: trayBounds.y }).workArea
    const height = await this.measureContentHeight(window, Math.max(POPOVER_MIN_HEIGHT, workArea.height - POPOVER_MARGIN))
    if (window.isDestroyed()) return
    window.setSize(POPOVER_WIDTH, height)

    const x = Math.round(
      Math.min(
        Math.max(trayBounds.x + trayBounds.width / 2 - POPOVER_WIDTH / 2, workArea.x + 8),
        workArea.x + workArea.width - POPOVER_WIDTH - 8
      )
    )
    // Taskbar at the bottom → popover above the tray; otherwise below it. Either
    // way it is kept inside the work area, since a short screen can leave less
    // room below the tray than the popover needs.
    const preferred =
      trayBounds.y > workArea.y + workArea.height / 2
        ? trayBounds.y - height - 8
        : trayBounds.y + trayBounds.height + 8
    const y = Math.round(
      Math.min(Math.max(preferred, workArea.y + 8), workArea.y + workArea.height - height - 8)
    )
    window.setPosition(x, y)
    window.show()
    window.focus()
  }
}
