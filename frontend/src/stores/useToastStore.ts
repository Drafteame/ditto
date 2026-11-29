import { create } from 'zustand'
import type { Toast } from '../types'

let nextToastId = 0

interface ToastStore {
  toasts: Toast[]
  showToast: (message: string, kind?: 'warn') => void
}

export const useToastStore = create<ToastStore>((set) => ({
  toasts: [],

  showToast: (message, kind) => {
    const id = String(++nextToastId)
    set((state) => ({ toasts: [...state.toasts, { id, message, kind }] }))

    setTimeout(() => {
      set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }))
    }, 3000)
  },
}))

/** Shows a toast for three seconds. Callable from anywhere, not just components. */
export function showToast(message: string, kind?: 'warn') {
  useToastStore.getState().showToast(message, kind)
}
