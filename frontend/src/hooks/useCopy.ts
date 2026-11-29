import { useCallback, useRef, useState } from 'react'
import { copyText } from '../clipboard'
import { useToastStore } from '../stores/useToastStore'

export function useCopy(text: string) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const handleCopy = useCallback(() => {
    copyText(text).then(() => {
      setCopied(true)
      if (timer.current) clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 1500)
    }, () => useToastStore.getState().showToast('Could not copy to the clipboard', 'warn'))
  }, [text])

  return { copied, handleCopy }
}
