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

  test('opens notification actions with a touch press and hold', async () => {
    await page.locator('.notification-trigger').click()
    const item = page.locator('.notification-item').filter({ hasText: 'Context menu test event' })
    await expect(item).toBeVisible()

    // A touchscreen has no right-click, so holding an item has to reach the
    // same menu. Driven with real PointerEvents because Playwright's click
    // helpers report as a mouse.
    const held = await page.evaluate(async () => {
      const target = [...document.querySelectorAll<HTMLElement>('.notification-item')].find((node) =>
        node.textContent?.includes('Context menu test event')
      )
      if (!target) return null
      const bounds = target.getBoundingClientRect()
      const options = {
        bubbles: true,
        cancelable: true,
        isPrimary: true,
        pointerId: 77,
        pointerType: 'touch',
        clientX: Math.round(bounds.left + 40),
        clientY: Math.round(bounds.top + 20)
      }
      target.dispatchEvent(new PointerEvent('pointerdown', options))
      const pressedFeedback = target.classList.contains('long-pressing')
      await new Promise<void>((resolve) => window.setTimeout(resolve, 700))
      const menuOpen = document.querySelector('[role="menu"]') !== null
      target.dispatchEvent(new PointerEvent('pointerup', options))
      // The release still delivers a click, which must not open the event too.
      target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      return { pressedFeedback, menuOpen }
    })
    expect(held).toEqual({ pressedFeedback: true, menuOpen: true })

    const menu = page.getByRole('menu', { name: /Actions for/ })
    await expect(menu).toBeVisible()
    await menu.getByRole('menuitem', { name: 'Mark as unread' }).click()
    await expect(page.locator('.notification-trigger')).toHaveAttribute('aria-label', 'Event notifications: 1 unread')
    await page.keyboard.press('Escape')
  })

  test('does not open the actions menu when a hold turns into a scroll', async () => {
    await page.locator('.notification-trigger').click()
    const moved = await page.evaluate(async () => {
      const target = document.querySelector<HTMLElement>('.notification-item')
      if (!target) return null
      const bounds = target.getBoundingClientRect()
      const base = { bubbles: true, cancelable: true, isPrimary: true, pointerId: 78, pointerType: 'touch' }
      const x = Math.round(bounds.left + 40)
      const y = Math.round(bounds.top + 20)
      target.dispatchEvent(new PointerEvent('pointerdown', { ...base, clientX: x, clientY: y }))
      // Travelling further than the cancel distance means a scroll, not a hold.
      target.dispatchEvent(new PointerEvent('pointermove', { ...base, clientX: x, clientY: y + 40 }))
      await new Promise<void>((resolve) => window.setTimeout(resolve, 700))
      const menuOpen = document.querySelector('[role="menu"]') !== null
      target.dispatchEvent(new PointerEvent('pointerup', { ...base, clientX: x, clientY: y + 40 }))
      return { menuOpen }
    })
    expect(moved).toEqual({ menuOpen: false })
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
    await expect(page.getByRole('button', { name: '30 days', exact: true })).toBeVisible()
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
    await page.evaluate(() => window.stop())
  })

  test('fits and scrolls as a 1024x600 touchscreen kiosk', async () => {
    await application.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0]
      window.setMinimumSize(800, 480)
      window.setContentSize(1024, 600)
    })
    // Runners disagree on how a requested content size maps to a viewport
    // once window chrome and display scaling are applied, so settle for the
    // compact breakpoint being active rather than an exact pixel count, and
    // measure every assertion below against the viewport we actually got.
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBeLessThanOrEqual(1100)

    const layout = await page.evaluate(() => {
      const actions = Array.from(document.querySelectorAll<HTMLElement>('.topbar-action'))
      const actionBounds = actions.map((action) => action.getBoundingClientRect())
      const footer = document.querySelector<HTMLElement>('.footer')?.getBoundingClientRect()
      const quit = document.querySelector<HTMLElement>('.quit-button')?.getBoundingClientRect()
      const sidebar = document.querySelector<HTMLElement>('.sidebar')
      const dashboard = document.querySelector<HTMLElement>('.dashboard')
      const appShell = document.querySelector<HTMLElement>('.app-shell')
      const brandVersion = document.querySelector<HTMLElement>('.brand-version')
      const clock = document.querySelector<HTMLElement>('.kiosk-clock')
      const clockBounds = clock?.getBoundingClientRect()
      const topbarActions = document.querySelector<HTMLElement>('.topbar-actions')
      const firstTopbarAction = topbarActions?.firstElementChild?.getBoundingClientRect()
      const versionBounds = brandVersion?.getBoundingClientRect()
      const rangeButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('.dashboard .range-tabs button'))
      return {
        clientWidth: document.documentElement.clientWidth,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        footerTop: footer?.top ?? 0,
        topbarHeight: document.querySelector<HTMLElement>('.topbar')?.getBoundingClientRect().height ?? 0,
        scrollWidth: document.documentElement.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
        dashboardClientHeight: dashboard?.clientHeight ?? 0,
        dashboardScrollHeight: dashboard?.scrollHeight ?? 0,
        dashboardBottom: dashboard?.getBoundingClientRect().bottom ?? 0,
        actionWidths: actionBounds.map(({ width }) => width),
        actionsRight: Math.max(...actionBounds.map(({ right }) => right)),
        footerBottom: footer?.bottom ?? 0,
        quitLeft: quit?.left ?? Number.POSITIVE_INFINITY,
        quitHeight: quit?.height ?? 0,
        kioskLabel: document.querySelector<HTMLElement>('.kiosk-toggle')?.getAttribute('aria-label'),
        dragEnabled: document.documentElement.classList.contains('drag-scroll-enabled'),
        sidebarScrollbar: sidebar ? getComputedStyle(sidebar).scrollbarWidth : '',
        touchAction: appShell ? getComputedStyle(appShell).touchAction : '',
        dashboardSelection: dashboard ? getComputedStyle(dashboard).userSelect : '',
        versionText: brandVersion?.textContent,
        versionWidth: versionBounds?.width ?? 0,
        versionRight: versionBounds?.right ?? 0,
        clockText: clock?.textContent?.replace(/\s+/g, ' ').trim(),
        clockDisplay: clock ? getComputedStyle(clock).display : 'none',
        clockLeft: clockBounds?.left ?? 0,
        clockRight: clockBounds?.right ?? Number.POSITIVE_INFINITY,
        clockTop: clockBounds?.top ?? 0,
        clockBottom: clockBounds?.bottom ?? Number.POSITIVE_INFINITY,
        firstTopbarActionLeft: firstTopbarAction?.left ?? Number.POSITIVE_INFINITY,
        topbarActionsOverflow: topbarActions ? getComputedStyle(topbarActions).overflow : '',
        rangeLabels: rangeButtons.map((button) => button.textContent?.trim()),
        rangeRight: Math.max(...rangeButtons.map((button) => button.getBoundingClientRect().right)),
        dashboardRight: dashboard?.getBoundingClientRect().right ?? 0
      }
    })

    // Sub-pixel layout differs between platforms - font metrics and native
    // control sizing both move these fractions of a pixel - so geometry is
    // asserted against the measured viewport with a pixel of slack. Exact
    // equality here fails on one runner and passes on another for reasons
    // that have nothing to do with the layout being correct.
    const slack = 1
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth + slack)
    expect(layout.scrollHeight).toBeLessThanOrEqual(layout.viewportHeight + slack)
    expect(layout.dashboardScrollHeight).toBeGreaterThan(layout.dashboardClientHeight)
    // The dashboard must end above the footer rather than at a fixed offset.
    expect(layout.dashboardBottom).toBeLessThanOrEqual(layout.footerTop + slack)
    expect(layout.actionWidths.every((width) => width >= 40 - slack)).toBe(true)
    expect(layout.actionsRight).toBeLessThanOrEqual(layout.clientWidth + slack)
    expect(layout.footerBottom).toBeLessThanOrEqual(layout.viewportHeight + slack)
    expect(layout.quitLeft).toBeLessThanOrEqual(16)
    expect(layout.quitHeight).toBeGreaterThanOrEqual(40 - slack)
    expect(layout.kioskLabel).toBe('Enter full screen')
    expect(layout.dragEnabled).toBe(true)
    expect(layout.sidebarScrollbar).toBe('none')
    expect(layout.touchAction).not.toBe('none')
    expect(layout.dashboardSelection).toBe('none')
    expect(layout.versionText).toMatch(/^v\d+\.\d+\.\d+/)
    expect(layout.versionWidth).toBeGreaterThan(0)
    expect(layout.clockDisplay).toBe('flex')
    expect(layout.clockText).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}Z$/)
    // The clock must not collide with the brand on its left or the actions on
    // its right; how wide each of those renders is font-dependent.
    expect(layout.clockLeft).toBeGreaterThanOrEqual(layout.versionRight)
    expect(layout.clockRight).toBeLessThanOrEqual(layout.firstTopbarActionLeft + slack)
    expect(layout.clockTop).toBeGreaterThanOrEqual(0)
    expect(layout.clockBottom).toBeLessThanOrEqual(layout.topbarHeight + slack)
    expect(layout.topbarActionsOverflow).toBe('visible')
    expect(layout.rangeLabels).toEqual(['6h', '24h', '3d', '7d', '14d', '30d'])
    expect(layout.rangeRight).toBeLessThanOrEqual(layout.dashboardRight + slack)

    const selectedLongRange = await page.evaluate(async () => {
      const button = Array.from(document.querySelectorAll<HTMLButtonElement>('.dashboard .range-tabs button'))
        .find((candidate) => candidate.textContent?.trim() === '30d')
      button?.click()
      await new Promise<void>((resolveFrame) => requestAnimationFrame(() => resolveFrame()))
      return document.querySelector<HTMLButtonElement>('.dashboard .range-tabs button.active')?.textContent?.trim()
    })
    expect(selectedLongRange).toBe('30d')

    const notificationLayout = await page.evaluate(async () => {
      document.querySelector<HTMLButtonElement>('.notification-trigger')?.click()
      await new Promise<void>((resolveFrame) => requestAnimationFrame(() => resolveFrame()))
      await new Promise<void>((resolveDelay) => window.setTimeout(resolveDelay, 200))
      const trigger = document.querySelector<HTMLButtonElement>('.notification-trigger')
      const popover = document.querySelector<HTMLElement>('.notification-popover')
      const bounds = popover?.getBoundingClientRect()
      return {
        expanded: trigger?.getAttribute('aria-expanded'),
        visible: Boolean(popover && bounds && bounds.width > 0 && bounds.height > 0),
        top: bounds?.top ?? 0,
        bottom: bounds?.bottom ?? Number.POSITIVE_INFINITY,
        topbarBottom: document.querySelector<HTMLElement>('.topbar')?.getBoundingClientRect().bottom ?? 0,
        footerTop: document.querySelector<HTMLElement>('.footer')?.getBoundingClientRect().top ?? 0
      }
    })
    expect(notificationLayout.expanded).toBe('true')
    expect(notificationLayout.visible).toBe(true)
    // The popover hangs below the top bar and must stay clear of the footer.
    expect(notificationLayout.top).toBeGreaterThanOrEqual(notificationLayout.topbarBottom)
    expect(notificationLayout.bottom).toBeLessThanOrEqual(notificationLayout.footerTop + slack)
    await page.screenshot({ path: resolve('.cache/test-results/notification-1024x600.png') })
    await page.evaluate(() => document.querySelector<HTMLButtonElement>('.notification-close')?.click())

    const nativeTouch = await page.evaluate(() => {
      const target = document.querySelector<HTMLElement>('.hero-strip')
      if (!target) return null
      target.dispatchEvent(new PointerEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        isPrimary: true,
        pointerId: 41,
        pointerType: 'touch',
        clientX: 300,
        clientY: 160
      }))
      const move = new PointerEvent('pointermove', {
        bubbles: true,
        cancelable: true,
        isPrimary: true,
        pointerId: 41,
        pointerType: 'touch',
        clientX: 300,
        clientY: 80
      })
      const accepted = target.dispatchEvent(move)
      target.dispatchEvent(new PointerEvent('pointerup', {
        bubbles: true,
        pointerId: 41,
        pointerType: 'touch'
      }))
      return {
        accepted,
        prevented: move.defaultPrevented,
        manuallyDragging: document.documentElement.classList.contains('drag-scrolling')
      }
    })
    expect(nativeTouch).toEqual({ accepted: true, prevented: false, manuallyDragging: false })

    await page.screenshot({ path: resolve('.cache/test-results/touchscreen-1024x600.png') })

    const hero = await page.evaluate(() => {
      const bounds = document.querySelector<HTMLElement>('.hero-strip')?.getBoundingClientRect()
      return bounds ? { x: bounds.x, y: bounds.y } : null
    })
    expect(hero).not.toBeNull()
    await page.mouse.move((hero?.x ?? 0) + 300, (hero?.y ?? 0) + 80)
    await page.mouse.down()
    await page.mouse.move((hero?.x ?? 0) + 300, (hero?.y ?? 0) + 15, { steps: 6 })
    await page.mouse.up()
    await expect.poll(() => page.evaluate(() => document.querySelector<HTMLElement>('.dashboard')?.scrollTop ?? 0)).toBeGreaterThan(0)
    expect(await page.evaluate(() => window.scrollY)).toBe(0)

    const sidebar = await page.evaluate(() => {
      const element = document.querySelector<HTMLElement>('.sidebar')
      if (!element) return null
      element.scrollTop = 0
      const bounds = element.getBoundingClientRect()
      return { x: bounds.x, y: bounds.y }
    })
    expect(sidebar).not.toBeNull()
    await page.mouse.move((sidebar?.x ?? 0) + 100, (sidebar?.y ?? 0) + 400)
    await page.mouse.down()
    await page.mouse.move((sidebar?.x ?? 0) + 100, (sidebar?.y ?? 0) + 160, { steps: 8 })
    await page.mouse.up()
    await expect.poll(() => page.evaluate(() => document.querySelector<HTMLElement>('.sidebar')?.scrollTop ?? 0)).toBeGreaterThan(0)

    const quitState = await page.evaluate(async () => {
      const button = document.querySelector<HTMLButtonElement>('.quit-button')
      button?.click()
      await new Promise<void>((resolveFrame) => requestAnimationFrame(() => resolveFrame()))
      return {
        exists: Boolean(button),
        label: document.querySelector<HTMLButtonElement>('.quit-button')?.getAttribute('aria-label'),
        text: document.querySelector<HTMLButtonElement>('.quit-button')?.textContent?.trim()
      }
    })
    expect(quitState).toEqual({
      exists: true,
      label: 'Confirm quit Heatshield',
      text: 'Confirm quit'
    })
  })

  test('gives the 1280x800 Steam Deck the compact layout', async () => {
    await application.evaluate(({ BrowserWindow }) => {
      const window = BrowserWindow.getAllWindows()[0]
      window.setMinimumSize(800, 480)
      window.setContentSize(1280, 800)
    })
    await expect.poll(() => page.evaluate(() => window.innerHeight)).toBeLessThanOrEqual(800)

    const layout = await page.evaluate(() => ({
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      clientWidth: document.documentElement.clientWidth,
      scrollWidth: document.documentElement.scrollWidth,
      scrollHeight: document.documentElement.scrollHeight,
      dragEnabled: document.documentElement.classList.contains('drag-scroll-enabled'),
      sidebarScrollbar: document.querySelector<HTMLElement>('.sidebar')
        ? getComputedStyle(document.querySelector<HTMLElement>('.sidebar')!).scrollbarWidth
        : '',
      clockDisplay: document.querySelector<HTMLElement>('.kiosk-clock')
        ? getComputedStyle(document.querySelector<HTMLElement>('.kiosk-clock')!).display
        : 'none',
      quitHeight: document.querySelector<HTMLElement>('.quit-button')?.getBoundingClientRect().height ?? 0
    }))

    // The Deck's width clears the 1100px compact query, so only the height
    // query can carry it. A runner whose display cannot supply that width
    // would quietly re-test the 1024x600 path, so assert the premise before
    // the behavior rather than reporting a pass that proved nothing.
    test.skip(
      layout.viewportWidth <= 1100,
      `display too narrow to exercise the height query (got ${layout.viewportWidth}px)`
    )

    const slack = 1
    expect(layout.dragEnabled).toBe(true)
    expect(layout.sidebarScrollbar).toBe('none')
    expect(layout.clockDisplay).toBe('flex')
    expect(layout.quitHeight).toBeGreaterThanOrEqual(40 - slack)
    expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth + slack)
    expect(layout.scrollHeight).toBeLessThanOrEqual(layout.viewportHeight + slack)

    await page.screenshot({ path: resolve('.cache/test-results/touchscreen-1280x800.png') })
  })
})
