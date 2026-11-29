import { useEffect } from 'react'
import { LOG_SEARCH_INPUT_ID } from '../components/LogPanel'

interface AppShortcutHandlers {
  onEscape: () => void
  onToggleSidebar: () => void
  onToggleSidebarCollapsed: () => void
  onClearLog: () => void
}

export function useAppShortcuts({
  onEscape,
  onToggleSidebar,
  onToggleSidebarCollapsed,
  onClearLog,
}: AppShortcutHandlers) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      // An open modal handles Escape first and marks it handled.
      if (e.key === 'Escape') {
        if (!e.defaultPrevented) onEscape()
        return
      }

      const mod = e.metaKey || e.ctrlKey
      if (!mod) return

      const key = e.key.toLowerCase()
      if (key === 'k') {
        e.preventDefault()
        const input = document.getElementById(LOG_SEARCH_INPUT_ID) as HTMLInputElement | null
        input?.focus()
        input?.select()
      } else if (key === '\\') {
        e.preventDefault()
        if (window.matchMedia('(min-width: 768px)').matches) {
          onToggleSidebarCollapsed()
        } else {
          onToggleSidebar()
        }
      } else if (key === 'l') {
        e.preventDefault()
        onClearLog()
      }
    }
    // On window, so it runs after the modals' listeners on document.
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [onClearLog, onEscape, onToggleSidebar, onToggleSidebarCollapsed])
}
