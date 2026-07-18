import { useEffect, useRef, type RefObject } from 'react'

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

const dialogStack: symbol[] = []

export function useDialogFocus<T extends HTMLElement>(onClose: () => void): RefObject<T | null> {
  const dialogRef = useRef<T>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    const stackEntry = Symbol('dialog')
    dialogStack.push(stackEntry)
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const dialog = dialogRef.current
    const initial = dialog?.querySelector<HTMLElement>(FOCUSABLE) ?? dialog
    requestAnimationFrame(() => initial?.focus())

    const onKeyDown = (event: KeyboardEvent): void => {
      // Nested dialogs each use this hook. Only the most recently mounted
      // dialog may handle Escape or contain focus; otherwise one keypress
      // would close every dialog in the stack.
      if (dialogStack.at(-1) !== stackEntry) return
      if (event.key === 'Escape') {
        event.preventDefault()
        closeRef.current()
        return
      }
      if (event.key !== 'Tab' || !dialog) return
      const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (element) => element.offsetParent !== null
      )
      if (focusable.length === 0) {
        event.preventDefault()
        dialog.focus()
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      const stackIndex = dialogStack.lastIndexOf(stackEntry)
      if (stackIndex !== -1) dialogStack.splice(stackIndex, 1)
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [])

  return dialogRef
}
