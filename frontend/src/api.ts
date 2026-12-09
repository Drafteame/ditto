import type {
  AdapterProfilesResponse,
  ChannelConfig,
  ChannelModesResponse,
  Mock,
  MocksResponse,
  EventTemplate,
  EventTemplateDispatchRequest,
  EventTemplateDispatchResult,
  EventTemplatesResponse,
  EventSequence,
  EventSequencesResponse,
  SequencePlayRequest,
  SequenceSeekRequest,
  SequenceSpeedRequest,
  SequenceStatesResponse,
  PlayerState,
  SchemaPacksResponse,
  SchemaPack,
  SchemaTypesResponse,
  RecordedFrame,
  RecordingManifest,
  RecordingsResponse,
  SocketClientsResponse,
  SocketDispatchRequest,
  SocketDispatchResult,
  SubscribeRule,
  UpdateInfo,
  LogEvent,
  LogHistory,
} from './types'

const API_BASE = '/__ditto__/api'

/** A non-2xx answer from the dashboard API. */
export class ApiError extends Error {
  readonly status: number
  /** The response body parsed as JSON, when it was JSON. */
  readonly body: unknown

  constructor(status: number, message: string, body?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.body = body
  }
}

function parseJSON(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

// Most errors are plain text from Go's http.Error; a few are JSON with an
// "error" field.
async function apiError(res: Response): Promise<ApiError> {
  const text = (await res.text().catch(() => '')).trim()
  const body = parseJSON(text)
  const field = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined
  const message = typeof field === 'string' && field ? field : text || `HTTP ${res.status}`
  return new ApiError(res.status, message, body)
}

interface RequestOptions {
  method?: string
  /** Sent as an application/json body. */
  json?: unknown
  /** Sent as is, for FormData. */
  body?: BodyInit
  signal?: AbortSignal
}

/**
 * Calls the dashboard API at `path` (relative to /__ditto__/api) and returns
 * the parsed JSON response, or undefined for an empty one. Throws ApiError
 * for any non-2xx status.
 */
export async function request<T = void>(path: string, { method, json, body, signal }: RequestOptions = {}): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    signal,
    ...(json !== undefined
      ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(json) }
      : { body }),
  })
  if (!res.ok) throw await apiError(res)
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}

export async function fetchLogDetail(id: string, signal?: AbortSignal): Promise<LogEvent> {
  try {
    return await request<LogEvent>(`/logs/${encodeURIComponent(id)}`, { signal })
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) throw new ApiError(404, 'Log event expired or not found')
    throw err
  }
}

/** Forgets the server's retained log of one kind, so a reload starts without it too. */
export function clearLogs(kind: 'http' | 'socket'): Promise<void> {
  return request(`/logs?kind=${kind}`, { method: 'DELETE' })
}

export function fetchLogHistory(params: {
  since?: string
  from?: string
  to?: string
  channel?: string
  method?: string
  direction?: string
  source?: string
  dispatch_id?: string
  expected?: number
  offset?: number
  limit?: number
}, signal?: AbortSignal): Promise<LogHistory> {
  const query = new URLSearchParams()
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== '') query.set(key, String(value))
  })
  return request(`/logs/history?${query}`, { signal })
}

// Mocks

export function fetchMocks(): Promise<MocksResponse> {
  return request('/mocks')
}

export async function toggleMock(id: string): Promise<{ disabled_duplicates?: string[] }> {
  return (await request<{ disabled_duplicates?: string[] }>(`/mocks/${encodeURIComponent(id)}/toggle`, { method: 'POST' })) ?? {}
}

export function reloadMocks(): Promise<void> {
  return request('/mocks/reload', { method: 'POST' })
}

export function deleteMock(id: string): Promise<void> {
  return request(`/mocks/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function resetSequence(id: string): Promise<void> {
  return request(`/mocks/${encodeURIComponent(id)}/sequence/reset`, { method: 'POST' })
}

export async function saveMock(mock: Omit<Mock, 'enabled' | 'source'>, editingId: string | null): Promise<{ disabled_duplicates?: string[] }> {
  const result = editingId !== null
    ? await request<{ disabled_duplicates?: string[] }>(`/mocks/${encodeURIComponent(editingId)}`, { method: 'PUT', json: mock })
    : await request<{ disabled_duplicates?: string[] }>('/mocks', { method: 'POST', json: mock })
  return result ?? {}
}

// Settings

export function updateTarget(target: string): Promise<void> {
  return request('/target/save', { method: 'PUT', json: { target } })
}

export function fetchLiveTarget(): Promise<{ live_target: string }> {
  return request('/socket/live-target')
}

export function updateLiveTarget(liveTarget: string): Promise<void> {
  return request('/socket/live-target', { method: 'PUT', json: { live_target: liveTarget } })
}

export interface PortChange {
  port?: number
  error?: string
  suggestions?: number[]
}

// A port that is taken comes back as a 409 with an error and suggestions,
// which the caller shows rather than treating as a failure.
export async function changePort(port: number): Promise<PortChange> {
  try {
    return await request<PortChange>('/port', { method: 'PUT', json: { port } })
  } catch (err) {
    if (err instanceof ApiError && err.status === 409 && err.body) return err.body as PortChange
    throw err
  }
}

export function fetchUpdateCheck(): Promise<UpdateInfo> {
  return request('/update-check')
}

/** Installs the latest release; Ditto then quits and the new version opens. */
export function installUpdate(): Promise<{ version: string }> {
  return request('/update/install', { method: 'POST', json: {} })
}

export async function fetchQR(): Promise<{ blob: Blob; url: string }> {
  const res = await fetch(`${API_BASE}/qr`)
  if (!res.ok) throw await apiError(res)
  return { blob: await res.blob(), url: res.headers.get('X-Ditto-QR-URL') || '' }
}

// Asks the server to open the system browser; if that fails (an error, or
// no server to reach), opens a tab from the page instead.
export async function openInBrowser(): Promise<void> {
  try {
    await request('/open-browser', { method: 'POST' })
  } catch {
    window.open(window.location.href, '_blank')
  }
}

export async function openUrl(url: string): Promise<void> {
  try {
    await request('/open-url', { method: 'POST', json: { url } })
  } catch {
    window.open(url, '_blank')
  }
}

// Sockets

export function fetchSocketClients(): Promise<SocketClientsResponse> {
  return request('/socket/clients')
}

export function fetchAdapterProfiles(): Promise<AdapterProfilesResponse> {
  return request('/socket/adapter-profiles')
}

export function dispatchSocketEvent(req: SocketDispatchRequest): Promise<SocketDispatchResult> {
  return request('/socket/dispatch', { method: 'POST', json: req })
}

export function fetchChannelModes(): Promise<ChannelModesResponse> {
  return request('/channel-modes')
}

export function setChannelMode(config: Partial<ChannelConfig> & { channel: string }): Promise<ChannelConfig> {
  return request('/channel-modes', { method: 'PUT', json: config })
}

export function deleteChannelMode(channel: string): Promise<void> {
  return request(`/channel-modes?${new URLSearchParams({ channel })}`, { method: 'DELETE' })
}

// Recordings

export function fetchRecordings(): Promise<RecordingsResponse> {
  return request('/recordings')
}

export function startRecording(req: { name: string; description?: string }): Promise<RecordingManifest> {
  return request('/recordings', { method: 'POST', json: req })
}

export function deleteRecording(id: string): Promise<void> {
  return request(`/recordings/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

/** Saves a stopped recording's backend events as a timeline. */
export function recordingTimeline(id: string): Promise<{ timeline: EventSequence; skipped: number; truncated: boolean }> {
  return request(`/recordings/${encodeURIComponent(id)}/timeline`, { method: 'POST' })
}

export function stopRecording(id: string): Promise<RecordingManifest> {
  return request(`/recordings/${encodeURIComponent(id)}/stop`, { method: 'POST' })
}

export function fetchRecordingFrames(id: string, channel: string, offset = 0, limit = 100, signal?: AbortSignal): Promise<{ frames: RecordedFrame[]; offset: number; limit: number }> {
  const params = new URLSearchParams({ channel, offset: String(offset), limit: String(limit) })
  return request(`/recordings/${encodeURIComponent(id)}/frames?${params}`, { signal })
}

// Event templates

export function fetchEventTemplates(): Promise<EventTemplatesResponse> {
  return request('/event-templates')
}

export function saveEventTemplate(template: Partial<EventTemplate>, id?: string): Promise<EventTemplate> {
  return id
    ? request(`/event-templates/${encodeURIComponent(id)}`, { method: 'PUT', json: template })
    : request('/event-templates', { method: 'POST', json: template })
}

export function deleteEventTemplate(id: string): Promise<void> {
  return request(`/event-templates/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

// A 400 lists the missing variables and invalid casts in its JSON body.
export async function dispatchEventTemplate(id: string, req: EventTemplateDispatchRequest): Promise<EventTemplateDispatchResult> {
  try {
    return await request<EventTemplateDispatchResult>(`/event-templates/${encodeURIComponent(id)}/dispatch`, { method: 'POST', json: req })
  } catch (err) {
    if (!(err instanceof ApiError)) throw err
    const data = err.body as Partial<EventTemplateDispatchResult> | undefined
    const missing = data?.missing_variables?.length ? `Missing variables: ${data.missing_variables.join(', ')}` : ''
    const invalid = data?.invalid_casts?.length
      ? `Invalid casts: ${data.invalid_casts.map(item => `${item.kind}:${item.name}`).join(', ')}`
      : ''
    throw new ApiError(err.status, [missing, invalid, err.message].filter(Boolean).join(' / '), err.body)
  }
}

// Subscribe rules

export function fetchSubscribeRules(): Promise<{ rules: SubscribeRule[] }> {
  return request('/subscribe-rules')
}

export function saveSubscribeRule(rule: Omit<SubscribeRule, 'id'>, id?: string): Promise<SubscribeRule> {
  return id
    ? request(`/subscribe-rules/${encodeURIComponent(id)}`, { method: 'PUT', json: rule })
    : request('/subscribe-rules', { method: 'POST', json: rule })
}

export function deleteSubscribeRule(id: string): Promise<void> {
  return request(`/subscribe-rules/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

// Sequences

export function fetchSequences(): Promise<EventSequencesResponse> {
  return request('/sequences')
}

export function saveSequence(sequence: Partial<EventSequence>, id?: string): Promise<EventSequence> {
  return id
    ? request(`/sequences/${encodeURIComponent(id)}`, { method: 'PUT', json: sequence })
    : request('/sequences', { method: 'POST', json: sequence })
}

export function deleteSequence(id: string): Promise<void> {
  return request(`/sequences/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function playSequence(id: string, req: SequencePlayRequest = {}): Promise<PlayerState> {
  return request(`/sequences/${encodeURIComponent(id)}/play`, { method: 'POST', json: req })
}

export function pauseSequence(id: string): Promise<PlayerState> {
  return request(`/sequences/${encodeURIComponent(id)}/pause`, { method: 'POST' })
}

export function stopSequence(id: string): Promise<PlayerState> {
  return request(`/sequences/${encodeURIComponent(id)}/stop`, { method: 'POST' })
}

export function seekSequence(id: string, req: SequenceSeekRequest): Promise<PlayerState> {
  return request(`/sequences/${encodeURIComponent(id)}/seek`, { method: 'POST', json: req })
}

export function setSequenceSpeed(id: string, req: SequenceSpeedRequest): Promise<PlayerState> {
  return request(`/sequences/${encodeURIComponent(id)}/speed`, { method: 'POST', json: req })
}

export function fetchSequenceStates(): Promise<SequenceStatesResponse> {
  return request('/sequences/state')
}

// Schemas

export function fetchSchemaPacks(): Promise<SchemaPacksResponse> {
  return request('/schemas/packs')
}

export function fetchSchemaTypes(): Promise<SchemaTypesResponse> {
  return request('/schemas/types')
}

export function uploadSchemaPack(file: File): Promise<SchemaPack> {
  const body = new FormData()
  body.append('pack', file)
  return request('/schemas/packs', { method: 'POST', body })
}

export function deleteSchemaPack(id: string): Promise<void> {
  return request(`/schemas/packs/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

// Polls the same scheme and host the dashboard was opened with, on the new
// port, until the server answers there.
export async function waitForPort(port: number, maxAttempts = 30): Promise<void> {
  const url = new URL(`${API_BASE}/mocks`, window.location.href)
  url.port = String(port)
  for (let i = 0; i < maxAttempts; i++) {
    try {
      await fetch(url, { mode: 'no-cors' })
      return
    } catch {
      await new Promise(r => setTimeout(r, 200))
    }
  }
}
