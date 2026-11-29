// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { copyText } from './clipboard'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('uses the Clipboard API when the context is secure', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  await copyText('http://localhost:8888')
  expect(writeText).toHaveBeenCalledWith('http://localhost:8888')
})

it('falls back to execCommand without the Clipboard API, and cleans up', async () => {
  vi.stubGlobal('navigator', {})
  let copied = ''
  document.execCommand = vi.fn(() => {
    copied = document.querySelector("textarea")?.value ?? ""
    return true
  })
  await copyText('http://192.168.1.7:8888')
  expect(copied).toBe('http://192.168.1.7:8888')
  expect(document.querySelector('textarea')).toBeNull()
})

it('rejects when neither way works', async () => {
  vi.stubGlobal('navigator', {})
  document.execCommand = vi.fn(() => false)
  await expect(copyText('x')).rejects.toThrow()
})
