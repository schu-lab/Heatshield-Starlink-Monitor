import { useEffect } from 'react'

const DRAG_THRESHOLD_PX = 6
const COMPACT_WIDTH = 1100
const COMPACT_HEIGHT = 700
const IDLE_VELOCITY_RESET_MS = 100

interface DragState {
  pointerId: number
  scroller: HTMLElement
  startX: number
  startY: number
  startLeft: number
  startTop: number
  lastX: number
  lastY: number
  lastAt: number
  velocityX: number
  velocityY: number
  pendingLeft: number
  pendingTop: number
  moved: boolean
}

// Finger input stays on Chromium's compositor-driven native scrolling path.
// This handler supplies the equivalent grab-and-drag interaction for a mouse
// or mouse-like pointer and keeps chart hover work out of an active drag.
export function useDragScroll(): void {
  useEffect(() => {
    // Must stay identical to the compact breakpoint in styles.css, including
    // its OR: a window that gets the compact layout must also get compact
    // scrolling, or a band of sizes has touch styling with desktop behavior.
    const compactViewport = window.matchMedia(
      `(max-width: ${COMPACT_WIDTH}px), (max-height: ${COMPACT_HEIGHT}px)`
    )
    let enabled = false
    let drag: DragState | null = null
    let suppressedRelease: { x: number; y: number; until: number } | null = null
    let dragFrame = 0
    let inertiaFrame = 0

    // Scrollbar hiding and grab-drag belong to the compact layout, not to the
    // input device: a touch-primary machine driving a large display should
    // still get ordinary desktop scrollbars.
    const syncMode = (): void => {
      enabled = compactViewport.matches
      document.documentElement.classList.toggle('drag-scroll-enabled', enabled)
      if (!enabled) finishDrag(false)
    }

    const stopInertia = (): void => {
      if (inertiaFrame) cancelAnimationFrame(inertiaFrame)
      inertiaFrame = 0
    }

    const applyPendingScroll = (): void => {
      if (!drag?.moved) return
      drag.scroller.scrollLeft = drag.pendingLeft
      drag.scroller.scrollTop = drag.pendingTop
    }

    const flushDragFrame = (): void => {
      if (dragFrame) cancelAnimationFrame(dragFrame)
      dragFrame = 0
      applyPendingScroll()
    }

    const scheduleDragFrame = (): void => {
      if (dragFrame) return
      dragFrame = requestAnimationFrame(() => {
        dragFrame = 0
        applyPendingScroll()
      })
    }

    const startInertia = (state: DragState): void => {
      let velocityX = state.velocityX
      let velocityY = state.velocityY
      let previous = performance.now()

      const step = (now: number): void => {
        const elapsed = Math.min(32, now - previous)
        previous = now
        state.scroller.scrollLeft += velocityX * elapsed
        state.scroller.scrollTop += velocityY * elapsed
        const friction = Math.pow(0.92, elapsed / 16)
        velocityX *= friction
        velocityY *= friction
        if (Math.abs(velocityX) < 0.02 && Math.abs(velocityY) < 0.02) {
          inertiaFrame = 0
          return
        }
        inertiaFrame = requestAnimationFrame(step)
      }

      if (Math.abs(velocityX) >= 0.02 || Math.abs(velocityY) >= 0.02) {
        inertiaFrame = requestAnimationFrame(step)
      }
    }

    const finishDrag = (withInertia: boolean): void => {
      if (!drag) return
      flushDragFrame()
      const finished = drag
      drag = null
      document.documentElement.classList.remove('drag-scrolling')
      if (finished.moved) {
        suppressedRelease = {
          x: finished.lastX,
          y: finished.lastY,
          until: performance.now() + 500
        }
        // Releasing after a pause means the operator deliberately stopped
        // there; the last recorded velocity is stale and would fling the view.
        const restedFor = performance.now() - finished.lastAt
        if (withInertia && restedFor <= IDLE_VELOCITY_RESET_MS) startInertia(finished)
      }
    }

    const onPointerDown = (event: PointerEvent): void => {
      if (!enabled || event.pointerType === 'touch' || !event.isPrimary || event.button !== 0) return
      const target = event.target instanceof Element ? event.target : null
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return
      const scroller = findScroller(target)
      if (!scroller) return

      stopInertia()
      drag = {
        pointerId: event.pointerId,
        scroller,
        startX: event.clientX,
        startY: event.clientY,
        startLeft: scroller.scrollLeft,
        startTop: scroller.scrollTop,
        lastX: event.clientX,
        lastY: event.clientY,
        lastAt: performance.now(),
        velocityX: 0,
        velocityY: 0,
        pendingLeft: scroller.scrollLeft,
        pendingTop: scroller.scrollTop,
        moved: false
      }
    }

    const onPointerMove = (event: PointerEvent): void => {
      if (!drag || drag.pointerId !== event.pointerId) return
      // Releasing outside the window never delivers pointerup, which would
      // otherwise leave the view scrolling under an unpressed cursor.
      if (event.buttons === 0) {
        finishDrag(false)
        return
      }
      const deltaX = event.clientX - drag.startX
      const deltaY = event.clientY - drag.startY
      if (!drag.moved && Math.hypot(deltaX, deltaY) < DRAG_THRESHOLD_PX) return

      drag.moved = true
      document.documentElement.classList.add('drag-scrolling')
      if (event.cancelable) event.preventDefault()
      event.stopImmediatePropagation()
      drag.pendingLeft = drag.startLeft - deltaX
      drag.pendingTop = drag.startTop - deltaY
      scheduleDragFrame()

      const now = performance.now()
      const elapsed = Math.max(1, now - drag.lastAt)
      drag.velocityX = -(event.clientX - drag.lastX) / elapsed
      drag.velocityY = -(event.clientY - drag.lastY) / elapsed
      drag.lastX = event.clientX
      drag.lastY = event.clientY
      drag.lastAt = now
    }

    const onPointerUp = (event: PointerEvent): void => {
      if (drag?.pointerId === event.pointerId) finishDrag(true)
    }

    const onClick = (event: MouseEvent): void => {
      if (!suppressedRelease) return
      const release = suppressedRelease
      suppressedRelease = null
      const isReleaseClick = performance.now() <= release.until
        && Math.hypot(event.clientX - release.x, event.clientY - release.y) <= DRAG_THRESHOLD_PX * 3
      if (!isReleaseClick) return
      event.preventDefault()
      event.stopImmediatePropagation()
    }

    // The media query fires exactly when the breakpoint is crossed, so no
    // resize listener is needed to run this on every frame of a drag-resize.
    compactViewport.addEventListener('change', syncMode)
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('pointermove', onPointerMove, { capture: true, passive: false })
    document.addEventListener('pointerup', onPointerUp, true)
    document.addEventListener('pointercancel', onPointerUp, true)
    document.addEventListener('click', onClick, true)
    syncMode()

    return () => {
      if (dragFrame) cancelAnimationFrame(dragFrame)
      stopInertia()
      finishDrag(false)
      document.documentElement.classList.remove('drag-scroll-enabled', 'drag-scrolling')
      compactViewport.removeEventListener('change', syncMode)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('pointermove', onPointerMove, true)
      document.removeEventListener('pointerup', onPointerUp, true)
      document.removeEventListener('pointercancel', onPointerUp, true)
      document.removeEventListener('click', onClick, true)
    }
  }, [])
}

function findScroller(start: Element | null): HTMLElement | null {
  let current = start
  while (current && current !== document.documentElement) {
    if (current instanceof HTMLElement && isScrollable(current)) return current
    current = current.parentElement
  }
  const root = document.scrollingElement
  if (!(root instanceof HTMLElement)) return null
  const hasRange = root.scrollHeight > root.clientHeight + 1 || root.scrollWidth > root.clientWidth + 1
  return hasRange ? root : null
}

function isScrollable(element: HTMLElement): boolean {
  const style = getComputedStyle(element)
  const vertical = /(auto|scroll)/.test(style.overflowY) && element.scrollHeight > element.clientHeight + 1
  const horizontal = /(auto|scroll)/.test(style.overflowX) && element.scrollWidth > element.clientWidth + 1
  return vertical || horizontal
}
