import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'

const require = createRequire(import.meta.url)

test.describe.serial('Heatshield Electron application', () => {
  let application: ElectronApplication
  let page: Page
  let userData: string

  test.beforeAll(async () => {
    userData = mkdtempSync(join(tmpdir(), 'heatshield-e2e-'))
    copyFileSync(require.resolve('axe-core/axe.min.js'), resolve('out/renderer/assets/axe-e2e.js'))
    application = await electron.launch({
      args: ['.', `--user-data-dir=${userData}`],
      cwd: resolve('.'),
      env: { ...process.env, HEATSHIELD_E2E: '1' }
    })
    page = await application.firstWindow()
    await page.getByText('Telemetry history').waitFor()
    await page.locator('.boot-splash').waitFor({ state: 'hidden' })
    const stop = page.getByRole('button', { name: 'Stop' })
    if (await stop.isVisible()) await stop.click()
  })

  test.afterAll(async () => {
    await application?.close()
    rmSync(userData, { recursive: true, force: true })
  })

  test('boots with an isolated database and a restrictive CSP', async () => {
    await expect(page.getByText('HEATSHIELD').first()).toBeVisible()
    await expect(page.getByText('Telemetry history')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'SYSTEM DEGRADED' })).toBeVisible()
    await expect(page.locator('.hero-strip')).toHaveClass(/health-degraded/)
    const liveStatus = page.locator('.topbar-status-copy > span').first()
    const updated = page.locator('.topbar-updated')
    await expect(updated).toBeVisible()
    await expect.poll(async () => (await updated.boundingBox())?.y ?? 0)
      .toBeGreaterThan((await liveStatus.boundingBox())?.y ?? 0)
    const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')
    expect(csp).toContain("script-src 'self'")
    expect(csp).toContain("object-src 'none'")
  })

  test('shows UTC bucket detail on thermal ribbon hover and keyboard focus', async () => {
    const cell = page.locator('.ribbon-cell').first()
    const tooltip = cell.getByRole('tooltip')

    await cell.hover()
    await expect(tooltip).toBeVisible()
    await expect(tooltip.locator('.ribbon-tooltip-time')).toHaveText(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}Z – \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}Z$/
    )

    await page.mouse.move(0, 0)
    await cell.focus()
    await expect(tooltip).toBeVisible()
  })

  test('previews system status definitions and technical next steps on hover and focus', async () => {
    const hero = page.locator('.hero-strip')
    const guide = page.locator('#hero-status-guide')

    await hero.hover()
    await expect(guide).toBeVisible()
    await expect(guide.getByText('DISH UNREACHABLE', { exact: true })).toBeVisible()
    await expect(guide.locator('.hero-status-guide-card.current')).toContainText('SYSTEM DEGRADED')
    await expect(guide.locator('.hero-status-guide-card.current')).toContainText('Open the Health Score breakdown')

    await page.mouse.move(0, 0)
    await expect(guide).toBeHidden()
    await hero.focus()
    await expect(guide).toBeVisible()
    await page.locator('.range-tabs button').first().focus()
    await expect(guide).toBeHidden()
  })

  test('opens the event center and reports the current event count', async () => {
    const trigger = page.getByRole('button', { name: /^Event notifications: \d+ unread$/ })
    await expect(trigger).toBeVisible()
    await trigger.click()

    const eventCenter = page.getByRole('dialog', { name: 'Recent event notifications' })
    await expect(eventCenter).toBeVisible()
    await expect(eventCenter.getByText('What happened')).toBeVisible()
    await expect(eventCenter.locator('.notification-head small')).toContainText(/No persisted alert events|recent event/)
    await expect(trigger).toHaveAttribute('aria-label', 'Event notifications: 0 unread')
    await expect(trigger.locator('.notification-count')).toHaveCount(0)

    await page.keyboard.press('Escape')
    await expect(eventCenter).toBeHidden()
    await expect(trigger).toBeFocused()
  })

  test('marks individual notifications unread and flags them from the context menu', async () => {
    await application.evaluate(async ({ app }) => {
      const { createRequire } = process.getBuiltinModule('node:module') as typeof import('node:module')
      const { join } = process.getBuiltinModule('node:path') as typeof import('node:path')
      const localRequire = createRequire(join(process.cwd(), 'package.json'))
      const Database = localRequire('better-sqlite3') as typeof import('better-sqlite3')
      const database = new Database(join(app.getPath('userData'), 'heatshield.db'))
      const startedAt = new Date().toISOString()
      const sample = database
        .prepare(`
          INSERT INTO samples (timestamp, reachable, dish_state, thermal_state)
          VALUES (?, 1, 'CONNECTED', 0)
        `)
        .run(startedAt)
      database
        .prepare(`
          INSERT INTO events (type, severity, started_at, message, opened_sample_id)
          VALUES ('high_drop_rate', 'warning', ?, 'Context menu test event', ?)
        `)
        .run(startedAt, sample.lastInsertRowid)
      database.close()
    })

    await page.reload()
    await page.getByText('Telemetry history').waitFor()
    await page.locator('.boot-splash').waitFor({ state: 'hidden' })
    await expect(page.getByRole('heading', { name: 'SYSTEM DEGRADED' })).toBeVisible()
    await expect(page.locator('.hero-strip')).toHaveClass(/health-degraded/)

    const trigger = page.locator('.notification-trigger')
    await expect(trigger).toBeVisible()
    await expect(trigger).toHaveAttribute('aria-label', 'Event notifications: 1 unread')
    await trigger.click()
    await expect(trigger).toHaveAttribute('aria-label', 'Event notifications: 0 unread')

    const item = page.locator('.notification-item').filter({ hasText: 'Context menu test event' })
    await item.click({ button: 'right' })
    let menu = page.getByRole('menu', { name: /Actions for/ })
    await menu.getByRole('menuitem', { name: 'Mark as unread' }).click()
    await expect(trigger).toHaveAttribute('aria-label', 'Event notifications: 1 unread')
    await expect(item).toHaveClass(/unread/)

    await item.click({ button: 'right' })
    menu = page.getByRole('menu', { name: /Actions for/ })
    await menu.getByRole('menuitem', { name: 'Flag event' }).click()
    await expect(item).toHaveClass(/flagged/)

    await page.reload()
    await page.getByText('Telemetry history').waitFor()
    await page.locator('.boot-splash').waitFor({ state: 'hidden' })
    await expect(page.locator('.notification-trigger')).toHaveAttribute('aria-label', 'Event notifications: 1 unread')
    await page.locator('.notification-trigger').click()
    await expect(page.locator('.notification-item.flagged').first()).toContainText('Context menu test event')
    await page.keyboard.press('Escape')
  })

  test('expands a time-series chart into an operator view', async () => {
    const expand = page.getByRole('button', { name: 'Expand Throughput chart' })
    await page.getByRole('img', { name: 'Throughput time series' }).click({ position: { x: 200, y: 80 } })

    const dialog = page.getByRole('dialog', { name: 'Expanded Throughput chart' })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('img', { name: 'Throughput time series' })).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Close expanded Throughput chart' })).toBeVisible()
    const centerOffset = async (): Promise<{ x: number; y: number }> => {
      const bounds = await dialog.boundingBox()
      const viewport = await page.evaluate(() => ({
        width: document.documentElement.clientWidth,
        height: window.innerHeight
      }))
      return {
        x: Math.abs((bounds?.x ?? 0) + (bounds?.width ?? 0) / 2 - viewport.width / 2),
        y: Math.abs((bounds?.y ?? 0) + (bounds?.height ?? 0) / 2 - viewport.height / 2)
      }
    }
    await expect.poll(async () => (await centerOffset()).x).toBeLessThan(5)
    await expect.poll(async () => (await centerOffset()).y).toBeLessThan(5)

    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(expand).toBeFocused()
  })

  test('closes only the topmost dialog when a chart is expanded from incident forensics', async () => {
    await page.locator('.notification-trigger').click()
    await page.locator('.notification-item').filter({ hasText: 'Context menu test event' }).click()

    const incident = page.getByRole('dialog', { name: 'High Drop Rate incident' })
    await expect(incident).toBeVisible()
    await incident.getByRole('button', { name: 'Expand Throughput chart' }).click()

    const expanded = page.getByRole('dialog', { name: 'Expanded Throughput chart' })
    await expect(expanded).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(expanded).toBeHidden()
    await expect(incident).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(incident).toBeHidden()
  })

  test('keeps top-bar actions compact and reveals their labels on demand', async () => {
    const settings = page.getByRole('button', { name: 'Settings', exact: true })
    const label = settings.locator('.topbar-action-label')
    const collapsedWidth = (await settings.boundingBox())?.width ?? 0
    await expect(label).toHaveCSS('opacity', '0')

    await settings.hover()
    await expect(label).toHaveCSS('opacity', '1')
    await expect.poll(async () => (await settings.boundingBox())?.width ?? 0).toBeGreaterThan(collapsedWidth + 20)

    await page.mouse.move(0, 0)
    await settings.focus()
    await expect(label).toHaveCSS('opacity', '1')
  })

  test('settings is keyboard-contained, persists values, and passes serious accessibility checks', async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Heatshield settings' })
    await expect(dialog).toBeVisible()
    await expect(dialog).toHaveAttribute('aria-modal', 'true')

    const retention = dialog.getByLabel('Retention (days)')
    await retention.fill('45')
    const save = dialog.getByRole('button', { name: 'Save & restart' })
    await save.focus()
    await page.keyboard.press('Tab')
    expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true)
    await save.click()
    await expect(dialog).toBeHidden()

    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    await expect(page.getByLabel('Retention (days)')).toHaveValue('45')
    await page.waitForTimeout(250)
    await page.addScriptTag({ url: new URL('./assets/axe-e2e.js', page.url()).toString() })
    const violations = await page.evaluate(async () => {
      const axe = (window as unknown as {
        axe: { run(context: Element): Promise<{ violations: Array<{ id: string; impact: string | null }> }> }
      }).axe
      return (await axe.run(document.querySelector('[role="dialog"]')!)).violations
    })
    const serious = violations.filter((violation) =>
      violation.impact === 'serious' || violation.impact === 'critical'
    )
    expect(serious).toEqual([])
    await page.keyboard.press('Escape')
    await expect(page.getByRole('dialog', { name: 'Heatshield settings' })).toBeHidden()
  })

  test('reports database backup failures inside settings', async () => {
    await application.evaluate(({ app, dialog }) => {
      const { join } = process.getBuiltinModule('node:path') as typeof import('node:path')
      dialog.showSaveDialog = async () => ({
        canceled: false,
        filePath: join(app.getPath('userData'), 'heatshield.db')
      })
    })

    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Heatshield settings' })
    await dialog.getByRole('button', { name: 'Back up database' }).click()
    await expect(dialog.getByRole('alert')).toContainText('Choose a location other than the active database')
    await expect(dialog.getByRole('button', { name: 'Back up database' })).toBeEnabled()
    await page.keyboard.press('Escape')
  })

  test('opens telemetry through the preload bridge and exports CSV and PDF', async () => {
    await page.getByRole('button', { name: 'Telemetry', exact: true }).click()
    await expect(page.getByRole('dialog', { name: 'Recorded telemetry' })).toBeVisible()
    await page.keyboard.press('Escape')

    const csvPath = join(userData, 'e2e-export.csv')
    const pdfPath = join(userData, 'e2e-report.pdf')
    await application.evaluate(({ dialog }, paths) => {
      dialog.showSaveDialog = async (options) => {
        const extension = 'filters' in options ? options.filters?.[0]?.extensions[0] : undefined
        return { canceled: false, filePath: extension === 'csv' ? paths.csv : paths.pdf }
      }
    }, { csv: csvPath, pdf: pdfPath })

    await page.getByRole('button', { name: 'Export CSV' }).click()
    await expect.poll(() => (existsSync(csvPath) ? readFileSync(csvPath, 'utf8') : '')).toContain('timestamp')
    await page.getByRole('button', { name: 'PDF Report' }).click()
    await expect.poll(
      () => (existsSync(pdfPath) ? readFileSync(pdfPath).subarray(0, 4).toString() : ''),
      { timeout: 15_000 }
    ).toBe('%PDF')

    const originalUrl = page.url()
    await page.evaluate(() => {
      window.location.href = 'https://example.com/blocked-navigation'
    })
    await page.waitForTimeout(250)
    expect(page.url()).toBe(originalUrl)
  })
})
