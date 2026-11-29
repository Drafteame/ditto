import { describe, expect, it } from 'vitest'
import { captureMessage, decodePayloadText, formatBytes, formatHeaders, prettyJson } from './payload'
import type { LogPayloadMetadata } from './types'

const meta = (m: Partial<LogPayloadMetadata>): LogPayloadMetadata => ({ size_bytes: 0, captured_bytes: 0, capture_status: 'captured', ...m })

it('formats byte counts', () => {
  expect([formatBytes(512), formatBytes(1536), formatBytes(3 * 1024 * 1024)]).toEqual(['512 B', '1.5 KiB', '3.0 MiB'])
})

it('pretty-prints JSON and gives up on anything else', () => {
  expect(prettyJson('{"a":[1]}')).toBe('{\n  "a": [\n    1\n  ]\n}')
  expect(prettyJson('plain')).toBeUndefined()
  expect(prettyJson(undefined)).toBeUndefined()
})

it('lists headers sorted by name, one line per value', () => {
  expect(formatHeaders({ Vary: ['Origin', 'Accept'], Accept: ['*/*'] })).toBe('Accept: */*\nVary: Origin\nVary: Accept')
})

it('decodes captured UTF-8 bytes', () => {
  // btoa takes one char per byte: these are the UTF-8 bytes of "héllo".
  expect(decodePayloadText(meta({ raw_base64: btoa('h\xc3\xa9llo') }))).toBe('héllo')
  expect(decodePayloadText(meta({}))).toBeNull()
})

describe('captureMessage', () => {
  it('describes a complete capture', () => {
    expect(captureMessage(meta({ size_bytes: 2048, encoding: 'gzip' }), 'Response')).toBe('Captured 2.0 KiB (gzip).')
  })

  it('distinguishes a truncated body from a limited preview of a full capture', () => {
    expect(captureMessage(meta({ capture_status: 'truncated', size_bytes: 4096, captured_bytes: 1024 }), 'Response'))
      .toBe('Captured 1.0 KiB of 4.0 KiB. The body is truncated.')
    expect(captureMessage(meta({ capture_status: 'truncated', size_bytes: 4096, captured_bytes: 4096 }), 'Response'))
      .toMatch(/^The decoded preview is limited/)
  })

  it('includes the capture error', () => {
    expect(captureMessage(meta({ capture_status: 'error', error: 'boom' }), 'Request')).toBe('Request capture failed: boom')
  })

  it('is null without metadata', () => {
    expect(captureMessage(undefined, 'Request')).toBeNull()
  })
})
