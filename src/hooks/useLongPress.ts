import { useCallback, useEffect, useRef } from 'react'

const LONG_PRESS_MS = 500
// A press that travels further than this is the operator scrolling the list,
// not holding an item.
const CANCEL_DISTANCE_PX = 10

interface LongPressState {
  pointerId: number
  startX: number
  startY: number
  target: HTMLElement
  timer: number
}

// Touch has no right-click, so a press-and-hold stands in for the context menu
// the mouse gets. Deliberately touch-only: a mouse long-press would collide
// with the drag-to-scroll handler, and the mouse already has a real context
// menu.
interface LongPressHandlers<T extends HTMLElement> {
  onPointerDown: (event: React.PointerEvent<T>) => void
  onPointerMove: (event: React.PointerEvent<T>) => void
  onPointerUp: (event: React.PointerEvent<T>) => void
  onPointerCancel: (event: React.PointerEvent<T>) => void
}

// Where the press happened. Captured at pointerdown because the event itself
// is spent by the time the hold completes - currentTarget is null once
// dispatch finishes, so the event cannot be read from inside the timer.
export interface LongPressOrigin<T extends HTMLElement> {
  target: T
  clientX: number
  clientY: number
}

export function useLongPress<T extends HTMLElement, P>(
  onLongPress: (origin: LongPressOrigin<T>, payload: P) => void
): {
  // Spread onto each item in a list; the payload identifies which one.
  handlersFor: (payload: P) => LongPressHandlers<T>
  // True when the press already opened the menu, so the caller can skip the
  // click that a touch release still delivers afterwards.
  consumeTriggered: () => boolean
} {
  const state = useRef<LongPressState | null>(null)
  const triggered = useRef(false)

  const clear = useCallback((): void => {
    if (state.current) {
      window.clearTimeout(state.current.timer)
      state.current.target.classList.remove('long-pressing')
      state.current = null
    }
  }, [])

  useEffect(() => clear, [clear])

  const handlersFor = (payload: P): LongPressHandlers<T> => ({
    onPointerDown: (event) => {
      if (event.pointerType !== 'touch' || !event.isPrimary) return
      clear()
      triggered.current = false
      const target = event.currentTarget
      const origin: LongPressOrigin<T> = { target, clientX: event.clientX, clientY: event.clientY }
      const timer = window.setTimeout(() => {
        triggered.current = true
        target.classList.remove('long-pressing')
        state.current = null
        onLongPress(origin, payload)
      }, LONG_PRESS_MS)
      target.classList.add('long-pressing')
      state.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, target, timer }
    },
    onPointerMove: (event) => {
      const active = state.current
      if (!active || active.pointerId !== event.pointerId) return
      if (Math.hypot(event.clientX - active.startX, event.clientY - active.startY) > CANCEL_DISTANCE_PX) clear()
    },
    onPointerUp: (event) => {
      if (state.current?.pointerId === event.pointerId) clear()
    },
    onPointerCancel: (event) => {
      if (state.current?.pointerId === event.pointerId) clear()
    }
  })

  return {
    handlersFor,
    consumeTriggered: () => {
      const fired = triggered.current
      triggered.current = false
      return fired
    }
  }
}
