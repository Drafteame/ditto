import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, changePort, openUrl, request } from './api'

function respond(status: number, body: string) {
  const fetchMock = vi.fn().mockResolvedValue(new Response(body, { status }))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => vi.unstubAllGlobals())

describe('request', () => {
  it('prefixes the API base and parses JSON', async () => {
    const fetchMock = respond(200, '{"mocks":[]}')
    await expect(request('/mocks')).resolves.toEqual({ mocks: [] })
    expect(fetchMock.mock.calls[0][0]).toBe('/__ditto__/api/mocks')
  })

  it('returns undefined for an empty 200', async () => {
    respond(200, '')
    await expect(request('/mocks/reload', { method: 'POST' })).resolves.toBeUndefined()
  })

  it('sends json as an application/json body', async () => {
    const fetchMock = respond(200, '{}')
    await request('/target/save', { method: 'PUT', json: { target: 'http://x' } })
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: '{"target":"http://x"}',
    })
  })

  it('sends other bodies as they are', async () => {
    const fetchMock = respond(200, '{}')
    const form = new FormData()
    await request('/schemas/packs', { method: 'POST', body: form })
    expect(fetchMock.mock.calls[0][1].body).toBe(form)
    expect(fetchMock.mock.calls[0][1].headers).toBeUndefined()
  })
})

describe('request errors', () => {
  const failure = async (status: number, body: string) => {
    respond(status, body)
    return request('/x').then(() => { throw new Error('expected a rejection') }, (err: unknown) => err as ApiError)
  }

  it('uses the plain-text body Go writes with http.Error', async () => {
    const err = await failure(409, 'sequence has an active player\n')
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ status: 409, message: 'sequence has an active player' })
  })

  it('uses the error field of a JSON body and keeps the body', async () => {
    const err = await failure(409, '{"error":"port in use","suggestions":[8889]}')
    expect(err).toMatchObject({ status: 409, message: 'port in use', body: { error: 'port in use', suggestions: [8889] } })
  })

  it('falls back to the status for an empty body', async () => {
    expect((await failure(500, '')).message).toBe('HTTP 500')
  })
})

describe('changePort', () => {
  it('returns the error and suggestions of a taken port instead of throwing', async () => {
    respond(409, '{"error":"port 8889 is in use","suggestions":[8890,8891]}')
    await expect(changePort(8889)).resolves.toEqual({ error: 'port 8889 is in use', suggestions: [8890, 8891] })
  })

  it('throws other failures with a readable message', async () => {
    respond(405, 'Method Not Allowed\n')
    await expect(changePort(8889)).rejects.toMatchObject({ status: 405, message: 'Method Not Allowed' })
  })
})

describe('openUrl', () => {
  it('opens a tab from the page when the server cannot open the browser', async () => {
    respond(500, 'opening the browser failed')
    const open = vi.fn()
    vi.stubGlobal('window', { open })
    await openUrl('https://example.com/release')
    expect(open).toHaveBeenCalledWith('https://example.com/release', '_blank')
  })
})
