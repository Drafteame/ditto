// Conversion between a Mock and the mock editor's draft, where every field
// is editable text. Pure functions, so they can be tested without React.
import type { LogEvent, Mock, ResponseMode, MockSequence, MockSequenceStep } from './types'
import { errorMessage } from './errors'

export interface SequenceStepDraft {
  status: number // 0 means the mock's own status
  body: string // JSON as editable text
  delay: number
  headers?: Record<string, string> // not editable in the UI; kept on save
}

export interface MockEditorState {
  editingId: string | null // null = creating new
  method: string
  path: string
  status: number
  delay: number
  body: string
  responseHeaders: string
  matchQuery: string
  matchHeaders: string
  matchBody: string
  matchOpen: boolean
  responseMode: ResponseMode
  sequenceSteps: SequenceStepDraft[]
  sequenceOnEnd: MockSequence['on_end']
  sequenceCurrentStep: number
}

/** The fields of the draft that become the saved mock. */
export type MockDraft = Pick<MockEditorState,
  'method' | 'path' | 'status' | 'delay' | 'body' | 'responseHeaders' | 'matchQuery' | 'matchHeaders' | 'matchBody' |
  'responseMode' | 'sequenceSteps' | 'sequenceOnEnd'>

/** A mock as the API accepts it on create and update. */
export type MockPayload = Omit<Mock, 'enabled' | 'source'>

export function makeDefaultStep(status: number, body: string): SequenceStepDraft {
  return { status, body, delay: 0 }
}

function sequenceStepsFromMock(mock: Mock): SequenceStepDraft[] {
  const steps = mock.sequence?.steps ?? []
  return steps.map(s => ({
    status: s.status,
    body: jsonToText(s.body),
    delay: s.delay_ms || 0,
    ...(s.headers && { headers: s.headers }),
  }))
}

function jsonToText(v: unknown): string {
  try {
    return JSON.stringify(v, null, 2)
  } catch {
    return ''
  }
}

export function createNewMockState(
  method: string,
  path: string,
  status: number,
  responseBody?: string,
  headers?: Record<string, string>,
): MockEditorState {
  let cleanPath = path || ''
  let queryString = ''
  const queryIdx = cleanPath.indexOf('?')
  if (queryIdx >= 0) {
    queryString = cleanPath.slice(queryIdx + 1)
    cleanPath = cleanPath.slice(0, queryIdx)
  }
  // The log shows the raw request URI; mocks match the decoded path.
  try {
    cleanPath = decodeURIComponent(cleanPath)
  } catch {
    // Not valid percent-encoding: keep it as typed.
  }

  let prettyBody: string
  try {
    prettyBody = JSON.stringify(JSON.parse(responseBody || '{}'), null, 2)
  } catch {
    prettyBody = responseBody || '{}'
  }

  // Decoded values, as the server compares them (email=a@b.com, not a%40b.com).
  const matchQuery = [...new URLSearchParams(queryString)]
    .map(([name, value]) => `${name}=${value}`)
    .join('\n')

  return {
    editingId: null,
    method: method || 'GET',
    path: cleanPath,
    status: status || 200,
    delay: 0,
    body: prettyBody,
    responseHeaders: mapToLines(headers, ': '),
    matchQuery,
    matchHeaders: '',
    matchBody: '',
    matchOpen: !!queryString,
    responseMode: 'static',
    sequenceSteps: [],
    sequenceOnEnd: 'loop',
    sequenceCurrentStep: 0,
  }
}

export function createEditMockState(mock: Mock): MockEditorState {
  let prettyBody: string
  try {
    prettyBody = JSON.stringify(mock.body, null, 2)
  } catch {
    prettyBody = JSON.stringify(mock.body)
  }

  const match = mock.match || {}

  return {
    editingId: mock.source,
    method: mock.method,
    path: mock.path,
    status: mock.status,
    delay: mock.delay_ms || 0,
    body: prettyBody,
    responseHeaders: mapToLines(mock.headers, ': '),
    matchQuery: mapToLines(match.query, '='),
    matchHeaders: mapToLines(match.headers, ': '),
    matchBody: match.body ? JSON.stringify(match.body, null, 2) : '',
    matchOpen: getMatchPills(match).length > 0,
    responseMode: mock.response_mode === 'sequence' ? 'sequence' : 'static',
    sequenceSteps: sequenceStepsFromMock(mock),
    sequenceOnEnd: mock.sequence?.on_end ?? 'loop',
    sequenceCurrentStep: mock.sequence?.current_step ?? 0,
  }
}

// Response headers that describe the captured transport, not the API, and
// must not be replayed by a mock.
const TRANSPORT_HEADERS = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer',
  'transfer-encoding', 'upgrade', 'content-length', 'content-encoding', 'set-cookie',
  // A mock would freeze it at the capture time.
  'date',
])

/**
 * Builds a new-mock draft from a logged response, or explains why that
 * response cannot become a mock.
 */
export function mockStateFromLogEntry(entry: LogEvent): { state: MockEditorState } | { error: string } {
  const captureStatus = entry.response_payload?.capture_status
  if (entry.error || ['binary', 'truncated', 'error', 'unavailable', 'not_captured'].includes(captureStatus ?? '')) {
    return { error: 'This response cannot be saved as a mock because its body is binary, incomplete, or unavailable.' }
  }
  try {
    JSON.parse(entry.response_body || '')
  } catch {
    return { error: 'This mock editor only supports JSON response bodies. The captured response was left unchanged.' }
  }
  const headers = Object.fromEntries(
    Object.entries(entry.response_headers ?? {})
      .filter(([name]) => !TRANSPORT_HEADERS.has(name.toLowerCase()))
      .map(([name, values]) => [name, values.join(', ')]),
  )
  return { state: createNewMockState(entry.method, entry.path, entry.status, entry.response_body, headers) }
}

/**
 * Returns the mock that "Save as mock" would duplicate for this request:
 * same method, the same decoded path and exactly the query conditions Save
 * would add, with no header or body conditions. Null when there is none.
 */
export function findMockSavedFrom(mocks: Mock[], method: string, path: string): Mock | null {
  const draft = createNewMockState(method, path, 200)
  const query = linesToMap(draft.matchQuery, '=') ?? {}
  return mocks.find(mock =>
    mock.method.toUpperCase() === draft.method.toUpperCase() &&
    mock.path === draft.path &&
    !Object.keys(mock.match?.headers ?? {}).length &&
    mock.match?.body === undefined &&
    sameEntries(mock.match?.query ?? {}, query),
  ) ?? null
}

function sameEntries(a: Record<string, string>, b: Record<string, string>): boolean {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => b[key] === a[key])
}

/** Parses the draft into the mock to save, or returns the first invalid field. */
export function draftToMock(draft: MockDraft): { mock: MockPayload } | { error: string } {
  let parsedBody: unknown
  try {
    parsedBody = JSON.parse(draft.body)
  } catch (err) {
    return { error: `Invalid JSON in response body: ${errorMessage(err)}` }
  }

  const match: NonNullable<Mock['match']> = {}
  const queryMap = linesToMap(draft.matchQuery, '=')
  const headersMap = linesToMap(draft.matchHeaders, ':')
  const responseHeadersMap = linesToMap(draft.responseHeaders, ':')

  if (queryMap) match.query = queryMap
  if (headersMap) match.headers = headersMap
  if (draft.matchBody.trim()) {
    try {
      match.body = JSON.parse(draft.matchBody)
    } catch (err) {
      return { error: `Invalid JSON in match body: ${errorMessage(err)}` }
    }
  }

  const mock: MockPayload = {
    method: draft.method,
    path: draft.path,
    status: draft.status,
    body: parsedBody,
    delay_ms: draft.delay,
  }
  if (responseHeadersMap) mock.headers = responseHeadersMap
  if (Object.keys(match).length > 0) mock.match = match

  // Always persist both static body AND sequence steps when the user has
  // defined any — response_mode decides which one the backend serves.
  if (draft.sequenceSteps.length > 0) {
    const serialized: MockSequenceStep[] = []
    for (let i = 0; i < draft.sequenceSteps.length; i++) {
      const s = draft.sequenceSteps[i]
      let parsedStepBody: unknown
      try {
        parsedStepBody = s.body.trim() ? JSON.parse(s.body) : null
      } catch (err) {
        return { error: `Invalid JSON in step ${i + 1}: ${errorMessage(err)}` }
      }
      serialized.push({
        status: s.status,
        body: parsedStepBody,
        delay_ms: s.delay || 0,
        ...(s.headers && { headers: s.headers }),
      })
    }
    mock.sequence = { steps: serialized, on_end: draft.sequenceOnEnd }
  }
  mock.response_mode = draft.responseMode
  return { mock }
}

function mapToLines(obj: Record<string, string> | undefined, separator: string): string {
  if (!obj) return ''
  return Object.entries(obj)
    .map(([k, v]) => `${k}${separator}${v}`)
    .join('\n')
}

export function linesToMap(text: string, separator: string): Record<string, string> | null {
  if (!text?.trim()) return null
  const result: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const sepIdx = trimmed.indexOf(separator)
    if (sepIdx <= 0) continue
    const key = trimmed.slice(0, sepIdx).trim()
    const value = trimmed.slice(sepIdx + separator.length).trim()
    if (key) result[key] = value
  }
  return Object.keys(result).length > 0 ? result : null
}

/** One label per match condition, as the sidebar shows them. */
export function getMatchPills(match?: Mock['match']): string[] {
  if (!match) return []
  const pills: string[] = []
  if (match.query) {
    Object.entries(match.query).forEach(([k, v]) => pills.push(`?${k}=${v}`))
  }
  if (match.headers) {
    Object.entries(match.headers).forEach(([k, v]) => pills.push(`${k}: ${v}`))
  }
  if (match.body && Object.keys(match.body).length > 0) {
    pills.push(`body: ${JSON.stringify(match.body)}`)
  }
  return pills
}
