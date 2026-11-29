import { useEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react'

// Open modals, innermost last. Only the top one reacts to Escape and Tab, so
// a confirm dialog over the mock editor closes on its own.
const stack: object[] = []

const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'

interface ModalProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  /** Accessible name of the dialog. */
  label: string
  onClose: () => void
  children: ReactNode
}

/**
 * A modal dialog: scrim, Escape and outside click to close, focus kept
 * inside while open and given back on close. Children render the head,
 * body and footer.
 *
 * Escape is handled on document in the bubble phase, after React's own
 * handlers, so a child that uses Escape (the find bar) can stop it first.
 * It then marks the event handled (preventDefault) so the app-wide shortcut
 * on window leaves the drawer alone.
 */
export function Modal({ label, onClose, className, children, ...panelProps }: ModalProps) {
  const panelRef = useRef<HTMLDivElement>(null)
  // Read on the first render, before a child's autoFocus moves focus into
  // the panel, so closing can give focus back to whatever opened it.
  const [opener] = useState(() => document.activeElement instanceof HTMLElement ? document.activeElement : null)
  const onCloseRef = useRef(onClose)
  useEffect(() => { onCloseRef.current = onClose }, [onClose])

  useEffect(() => {
    const token = {}
    stack.push(token)
    const panel = panelRef.current
    if (panel && !panel.contains(document.activeElement)) {
      (panel.querySelector<HTMLElement>(FOCUSABLE) ?? panel).focus()
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== token || e.defaultPrevented) return
      if (e.key === 'Escape') {
        e.preventDefault()
        onCloseRef.current()
      } else if (e.key === 'Tab' && panel) {
        const focusable = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)]
        if (!focusable.length) { e.preventDefault(); return }
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        if (e.shiftKey && (document.activeElement === first || !panel.contains(document.activeElement))) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && (document.activeElement === last || !panel.contains(document.activeElement))) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      stack.splice(stack.indexOf(token), 1)
      if (opener?.isConnected) opener.focus()
    }
  }, [opener])

  return (
    <div className="modal-scrim" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div {...panelProps} ref={panelRef} className={className ? `modal ${className}` : 'modal'} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        {children}
      </div>
    </div>
  )
}
