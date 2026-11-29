import { describe, expect, it } from 'vitest'
import { createEditMockState, createNewMockState, draftToMock, findMockSavedFrom, getMatchPills, linesToMap, mockStateFromLogEntry } from './mockDraft'
import type { LogEvent, Mock } from './types'

const sequenceMock: Mock = {
  method: 'POST',
  path: '/api/orders',
  status: 201,
  body: { id: 1, items: [] },
  headers: { 'X-Request-Id': 'abc' },
  delay_ms: 50,
  enabled: true,
  source: 'orders.json',
  match: { query: { page: '2' }, headers: { Authorization: 'Bearer t:1' }, body: { kind: 'new' } },
  response_mode: 'sequence',
  sequence: {
    steps: [
      { status: 202, headers: { 'Retry-After': '1' }, body: { state: 'queued' }, delay_ms: 10 },
      { status: 0, body: null },
    ],
    on_end: 'stay',
    current_step: 1,
  },
}

describe('createEditMockState + draftToMock', () => {
  it('round-trips a mock through the editor draft', () => {
    const result = draftToMock(createEditMockState(sequenceMock))
    expect(result).toEqual({
      mock: {
        method: 'POST',
        path: '/api/orders',
        status: 201,
        body: { id: 1, items: [] },
        headers: { 'X-Request-Id': 'abc' },
        delay_ms: 50,
        match: { query: { page: '2' }, headers: { Authorization: 'Bearer t:1' }, body: { kind: 'new' } },
        response_mode: 'sequence',
        sequence: {
          // Step headers have no field in the editor but must survive it, and a
          // zero status (use the mock's status) must stay zero.
          steps: [
            { status: 202, headers: { 'Retry-After': '1' }, body: { state: 'queued' }, delay_ms: 10 },
            { status: 0, body: null, delay_ms: 0 },
          ],
          on_end: 'stay',
        },
      },
    })
  })

  it('opens the match section only when the mock has conditions', () => {
    expect(createEditMockState(sequenceMock).matchOpen).toBe(true)
    expect(createEditMockState({ ...sequenceMock, match: undefined }).matchOpen).toBe(false)
  })

  it('omits empty headers, match and sequence', () => {
    const draft = createEditMockState({ method: 'GET', path: '/x', status: 200, body: {}, enabled: true, source: 'x.json' })
    expect(draftToMock(draft)).toEqual({
      mock: { method: 'GET', path: '/x', status: 200, body: {}, delay_ms: 0, response_mode: 'static' },
    })
  })
})

describe('draftToMock errors', () => {
  const draft = createEditMockState(sequenceMock)

  it.each([
    ['response body', { body: '{' }, 'Invalid JSON in response body:'],
    ['match body', { matchBody: '{nope}' }, 'Invalid JSON in match body:'],
    ['a sequence step', { sequenceSteps: [draft.sequenceSteps[0], { status: 200, body: '[', delay: 0 }] }, 'Invalid JSON in step 2:'],
  ])('reports invalid JSON in the %s', (_, patch, message) => {
    const result = draftToMock({ ...draft, ...patch })
    expect('error' in result && result.error).toMatch(new RegExp(`^${message}`))
  })
})

describe('createNewMockState', () => {
  it('moves the query string into match conditions', () => {
    const state = createNewMockState('GET', '/search?page=2&sort=name', 200)
    expect(state.path).toBe('/search')
    expect(state.matchQuery).toBe('page=2\nsort=name')
    expect(state.matchOpen).toBe(true)
  })

  it('pretty-prints a JSON body and keeps anything else as typed', () => {
    expect(createNewMockState('GET', '/x', 200, '{"a":1}').body).toBe('{\n  "a": 1\n}')
    expect(createNewMockState('GET', '/x', 200, 'not json').body).toBe('not json')
    expect(createNewMockState('GET', '/x', 200).body).toBe('{}')
  })
})

describe('mockStateFromLogEntry', () => {
  const entry = (overrides: Partial<LogEvent>): LogEvent => ({
    id: 'log-1', timestamp: '', type: 'PROXY', method: 'GET', path: '/users?active=1', status: 200, duration_ms: 1,
    response_body: '{"users":[]}',
    ...overrides,
  })

  it('drops transport headers and joins repeated values', () => {
    const result = mockStateFromLogEntry(entry({
      response_headers: { 'Content-Type': ['application/json'], 'Content-Length': ['12'], 'Set-Cookie': ['a=1'], Vary: ['Accept', 'Origin'] },
    }))
    expect('state' in result && result.state.responseHeaders).toBe('Content-Type: application/json\nVary: Accept, Origin')
  })

  it('refuses bodies that were not fully captured', () => {
    const result = mockStateFromLogEntry(entry({ response_payload: { capture_status: 'truncated' } as LogEvent['response_payload'] }))
    expect(result).toEqual({ error: expect.stringContaining('binary, incomplete, or unavailable') })
  })

  it('refuses non-JSON bodies', () => {
    expect(mockStateFromLogEntry(entry({ response_body: '<html>' }))).toEqual({ error: expect.stringContaining('only supports JSON') })
  })
})

describe('getMatchPills', () => {
  it('labels each query, header and body condition', () => {
    expect(getMatchPills(sequenceMock.match)).toEqual(['?page=2', 'Authorization: Bearer t:1', 'body: {"kind":"new"}'])
  })

  it('skips an empty body condition', () => {
    expect(getMatchPills({ body: {} })).toEqual([])
    expect(getMatchPills(undefined)).toEqual([])
  })
})

describe('linesToMap', () => {
  it('skips blank lines and lines without a key', () => {
    expect(linesToMap('a: 1\n\n: orphan\nno separator\nb:2', ':')).toEqual({ a: '1', b: '2' })
  })

  it('returns null when nothing is left', () => {
    expect(linesToMap('  \n', ':')).toBeNull()
  })
})

describe('createNewMockState from a logged URI', () => {
  it('decodes the path and query values the way the server matches them', () => {
    const state = createNewMockState('GET', '/users/john%20doe?email=a%40b.com&tags=a%2Cb&q=x+y', 200)
    expect(state.path).toBe('/users/john doe')
    expect(state.matchQuery).toBe('email=a@b.com\ntags=a,b\nq=x y')
  })
})

describe('findMockSavedFrom', () => {
  const mock = (source: string, path: string, match?: Mock['match']): Mock =>
    ({ method: 'GET', path, status: 200, body: {}, enabled: true, source, match })
  const mocks = [
    mock('plain.json', '/users'),
    mock('pending.json', '/users', { query: { status: 'pending' } }),
    mock('header.json', '/teams', { headers: { 'X-Team': 'qa' } }),
  ]

  it('finds the mock Save would create, query included', () => {
    expect(findMockSavedFrom(mocks, 'get', '/users')?.source).toBe('plain.json')
    expect(findMockSavedFrom(mocks, 'GET', '/users?status=pending')?.source).toBe('pending.json')
  })

  it('ignores other queries, methods and mocks with header or body conditions', () => {
    expect(findMockSavedFrom(mocks, 'GET', '/users?status=done')).toBeNull()
    expect(findMockSavedFrom(mocks, 'POST', '/users')).toBeNull()
    expect(findMockSavedFrom(mocks, 'GET', '/teams')).toBeNull()
  })
})
