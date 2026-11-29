// Formatting of captured request and response payloads for the log views.
import type { DispatchLogBody, LogPayloadMetadata } from './types'

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

export function decodePayloadText(metadata?: LogPayloadMetadata): string | null {
  if (!metadata?.raw_base64) return null
  try {
    const binary = atob(metadata.raw_base64)
    return new TextDecoder().decode(Uint8Array.from(binary, char => char.charCodeAt(0)))
  } catch {
    return null
  }
}

export function prettyJson(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return undefined
  }
}

export function formatHeaders(headers: Record<string, string[]> | undefined): string {
  if (!headers) return ''
  return Object.keys(headers).sort((a, b) => a.localeCompare(b))
    .flatMap(name => headers[name].map(value => `${name}: ${value}`)).join('\n')
}

export function captureMessage(meta: LogPayloadMetadata | undefined, label: string): string | null {
  if (!meta) return null
  switch (meta.capture_status) {
    case 'empty': return `${label} capture completed; the body is empty.`
    case 'not_captured': return `${label} body was not captured.`
    case 'captured': return `Captured ${formatBytes(meta.size_bytes)}${meta.encoding ? ` (${meta.encoding})` : ''}.`
    case 'truncated': return meta.captured_bytes >= meta.size_bytes
      ? `The decoded preview is limited; all ${formatBytes(meta.size_bytes)} of captured wire bytes are available.`
      : `Captured ${formatBytes(meta.captured_bytes)} of ${formatBytes(meta.size_bytes)}. The body is truncated.`
    case 'binary': return `Binary payload: ${formatBytes(meta.size_bytes)}; ${formatBytes(meta.captured_bytes)} bytes are available.`
    case 'metadata_only': return `Payload metadata captured (${formatBytes(meta.size_bytes)}); content is not stored separately.`
    case 'error': return `${label} capture failed${meta.error ? `: ${meta.error}` : '.'}`
    case 'unavailable': return `${label} body is unavailable.`
    case 'omitted': return `${label} body was omitted.`
    default: return `${label} capture status: ${meta.capture_status}.`
  }
}

/** The JSON summary a socket DISPATCH log entry carries in its body, or null. */
export function parseDispatchLogBody(raw: string | undefined): DispatchLogBody | null {
  if (!raw) return null
  try {
    const data = JSON.parse(raw) as DispatchLogBody
    if (typeof data.delivered === 'number') return data
    return null
  } catch {
    return null
  }
}
