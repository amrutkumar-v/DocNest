import { useEffect, useRef } from 'react'

export type Shortcuts = Record<string, () => void>

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))

/**
 * Keyboard shortcuts such as `u`, `g d` (one key after the other) or `mod+k`.
 *
 * Single keys are ignored while typing or while a dialog or menu is open, so
 * they can never swallow text or act on something hidden.
 */
export function useShortcuts(shortcuts: Shortcuts) {
  const latest = useRef(shortcuts)
  useEffect(() => {
    latest.current = shortcuts
  })

  useEffect(() => {
    let prefix = ''
    let timer: ReturnType<typeof setTimeout> | undefined
    const handle = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey || event.isComposing) return
      const key = event.key.toLowerCase()
      const withModifier = event.ctrlKey || event.metaKey
      if (!withModifier && (isTyping(event.target) || document.querySelector('[role="dialog"], [role="menu"]'))) return

      const combination = withModifier ? `mod+${key}` : prefix ? `${prefix} ${key}` : key
      clearTimeout(timer)
      prefix = ''
      const action = latest.current[combination]
      if (action) {
        event.preventDefault()
        action()
      } else if (!withModifier && Object.keys(latest.current).some((name) => name.startsWith(`${key} `))) {
        prefix = key
        timer = setTimeout(() => (prefix = ''), 900)
      }
    }
    window.addEventListener('keydown', handle)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('keydown', handle)
    }
  }, [])
}
