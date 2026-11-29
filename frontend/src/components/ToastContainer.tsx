import { useToastStore } from '../stores/useToastStore'
import { Alert, Check } from './icons'

export function ToastContainer() {
  const toasts = useToastStore(state => state.toasts)
  if (toasts.length === 0) return null

  return (
    <div className="toast-stack" role="status" aria-live="polite">
      {toasts.map(toast => (
        <div
          key={toast.id}
          className={`toast toast-enter ${toast.kind === 'warn' ? 'warn' : ''}`}
        >
          {toast.kind === 'warn' ? <Alert /> : <Check />}
          <span>{toast.message}</span>
        </div>
      ))}
    </div>
  )
}
