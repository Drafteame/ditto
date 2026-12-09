import type { LogPayloadMetadata } from '../types'
import { Download } from './icons'

/**
 * Downloads a captured body: its raw bytes when the log kept them (binary or
 * compressed bodies), otherwise the text, which is then those same bytes.
 */
export function DownloadCapture({ metadata, text, filename }: { metadata?: LogPayloadMetadata; text?: string; filename: string }) {
  if (!metadata?.raw_base64 && !text) return null
  return <button type="button" className="btn ghost" onClick={() => {
    const bytes = metadata?.raw_base64
      ? Uint8Array.from(atob(metadata.raw_base64), char => char.charCodeAt(0))
      : new TextEncoder().encode(text)
    const url = URL.createObjectURL(new Blob([bytes], { type: metadata?.content_type || 'application/octet-stream' }))
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
    URL.revokeObjectURL(url)
  }}><Download /> Download captured bytes</button>
}
