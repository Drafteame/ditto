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
  SchemaPacksResponse,
  SchemaPack,
  SchemaTypesResponse,
  RecordedFrame,
  RecordingManifest,
  RecordingsResponse,
  SocketClientsResponse,
  SocketDispatchRequest,
  SocketDispatchResult,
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
  const res = await fetch(`${API_BASE}/logs/${encodeURIComponent(id)}`, { signal })
  if (!res.ok) throw new Error(res.status === 404 ? 'Log event expired or not found' : `HTTP ${res.status}`)
  return res.json()
}

export async function fetchLogHistory(params: {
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
  const res = await fetch(`${API_BASE}/logs/history?${query}`, { signal })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

export async function fetchMocks(): Promise<MocksResponse> {
  const res = await fetch(`${API_BASE}/mocks`)
  return res.json()
}

export async function toggleMock(id: string): Promise<{ disabled_duplicates?: string[] }> {
  const res = await fetch(`${API_BASE}/mocks/${encodeURIComponent(id)}/toggle`, { method: 'POST' })
  return res.json().catch(() => ({}))
}

export async function reloadMocks(): Promise<void> {
  await fetch(`${API_BASE}/mocks/reload`, { method: 'POST' })
}

export async function deleteMock(id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/mocks/${encodeURIComponent(id)}`, { method: 'DELETE' })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
}

export async function resetSequence(id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/mocks/${encodeURIComponent(id)}/sequence/reset`, { method: 'POST' })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
}

export async function saveMock(
  mock: Omit<Mock, 'enabled' | 'source'>,
  editingId: string | null
): Promise<{ disabled_duplicates?: string[] }> {
  const url = editingId !== null
    ? `${API_BASE}/mocks/${encodeURIComponent(editingId)}`
    : `${API_BASE}/mocks`
  const method = editingId !== null ? 'PUT' : 'POST'

  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(mock),
  })

  if (!res.ok) {
    const text = await res.text()
    throw new Error(text)
  }

  return res.json().catch(() => ({}))
}

export async function updateTarget(target: string): Promise<void> {
  const res = await fetch(`${API_BASE}/target/save`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target }),
  })
  if (!res.ok) {
    const text = await res.text()
    throw new Error(text)
  }
}

export async function fetchLiveTarget(): Promise<{ live_target: string }> {
  const res = await fetch(`${API_BASE}/socket/live-target`)
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function updateLiveTarget(liveTarget: string): Promise<void> {
  const res = await fetch(`${API_BASE}/socket/live-target`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ live_target: liveTarget }),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
}

export async function changePort(port: number): Promise<{
  port?: number
  error?: string
  suggestions?: number[]
}> {
  const res = await fetch(`${API_BASE}/port`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ port }),
  })
  return res.json()
}

export async function fetchUpdateCheck(): Promise<UpdateInfo> {
  const res = await fetch(`${API_BASE}/update-check`)
  return res.json()
}

export async function fetchQR(): Promise<{ blob: Blob; url: string }> {
  const res = await fetch(`${API_BASE}/qr`)
  const url = res.headers.get('X-Ditto-QR-URL') || ''
  const blob = await res.blob()
  return { blob, url }
}

export async function openInBrowser(): Promise<void> {
  try {
    await fetch(`${API_BASE}/open-browser`, { method: 'POST' })
  } catch {
    window.open(window.location.href, '_blank')
  }
}

export async function openUrl(url: string): Promise<void> {
  try {
    await fetch(`${API_BASE}/open-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    })
  } catch {
    window.open(url, '_blank')
  }
}

export async function fetchSocketClients(): Promise<SocketClientsResponse> {
  const res = await fetch(`${API_BASE}/socket/clients`)
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function fetchAdapterProfiles(): Promise<AdapterProfilesResponse> {
  const res = await fetch(`${API_BASE}/socket/adapter-profiles`)
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function dispatchSocketEvent(req: SocketDispatchRequest): Promise<SocketDispatchResult> {
  const res = await fetch(`${API_BASE}/socket/dispatch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function fetchChannelModes(): Promise<ChannelModesResponse> {
  const res = await fetch(`${API_BASE}/channel-modes`)
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function setChannelMode(config: Partial<ChannelConfig> & { channel: string }): Promise<ChannelConfig> {
  const res = await fetch(`${API_BASE}/channel-modes`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function deleteChannelMode(channel: string): Promise<void> {
  const params = new URLSearchParams({ channel })
  const res = await fetch(`${API_BASE}/channel-modes?${params}`, { method: 'DELETE' })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
}

export async function fetchRecordings(): Promise<RecordingsResponse> {
  const res = await fetch(`${API_BASE}/recordings`)
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function startRecording(req: { name: string; description?: string }): Promise<RecordingManifest> {
  const res = await fetch(`${API_BASE}/recordings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function stopRecording(id: string): Promise<RecordingManifest> {
  const res = await fetch(`${API_BASE}/recordings/${encodeURIComponent(id)}/stop`, { method: 'POST' })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function fetchRecordingFrames(id: string, channel: string, offset = 0, limit = 100, signal?: AbortSignal): Promise<{ frames: RecordedFrame[]; offset: number; limit: number }> {
  const params = new URLSearchParams({ channel, offset: String(offset), limit: String(limit) })
  const res = await fetch(`${API_BASE}/recordings/${encodeURIComponent(id)}/frames?${params}`, { signal })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function fetchEventTemplates(): Promise<EventTemplatesResponse> {
  const res = await fetch(`${API_BASE}/event-templates`)
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function saveEventTemplate(template: Partial<EventTemplate>, id?: string): Promise<EventTemplate> {
  const url = id
    ? `${API_BASE}/event-templates/${encodeURIComponent(id)}`
    : `${API_BASE}/event-templates`
  const res = await fetch(url, {
    method: id ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(template),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function deleteEventTemplate(id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/event-templates/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
}

export async function dispatchEventTemplate(
  id: string,
  req: EventTemplateDispatchRequest,
): Promise<EventTemplateDispatchResult> {
  const res = await fetch(`${API_BASE}/event-templates/${encodeURIComponent(id)}/dispatch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  })
  const text = await res.text().catch(() => '')
  let data: EventTemplateDispatchResult | null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = null
  }
  if (!res.ok) {
    const missing = data?.missing_variables?.length
      ? `Missing variables: ${data.missing_variables.join(', ')}`
      : ''
    const invalid = data?.invalid_casts?.length
      ? `Invalid casts: ${data.invalid_casts.map(item => `${item.kind}:${item.name}`).join(', ')}`
      : ''
    throw new Error([missing, invalid, text || `HTTP ${res.status}`].filter(Boolean).join(' / '))
  }
  if (!data) throw new Error(`HTTP ${res.status}`)
  return data
}

export async function fetchSequences(): Promise<EventSequencesResponse> {
  const res = await fetch(`${API_BASE}/sequences`)
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function saveSequence(sequence: Partial<EventSequence>, id?: string): Promise<EventSequence> {
  const url = id ? `${API_BASE}/sequences/${encodeURIComponent(id)}` : `${API_BASE}/sequences`
  const res = await fetch(url, {
    method: id ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sequence),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function deleteSequence(id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/sequences/${encodeURIComponent(id)}`, { method: 'DELETE' })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
}

export async function playSequence(id: string, req: SequencePlayRequest = {}) {
  const res = await fetch(`${API_BASE}/sequences/${encodeURIComponent(id)}/play`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function pauseSequence(id: string) {
  const res = await fetch(`${API_BASE}/sequences/${encodeURIComponent(id)}/pause`, { method: 'POST' })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function stopSequence(id: string) {
  const res = await fetch(`${API_BASE}/sequences/${encodeURIComponent(id)}/stop`, { method: 'POST' })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function seekSequence(id: string, req: SequenceSeekRequest) {
  const res = await fetch(`${API_BASE}/sequences/${encodeURIComponent(id)}/seek`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function setSequenceSpeed(id: string, req: SequenceSpeedRequest) {
  const res = await fetch(`${API_BASE}/sequences/${encodeURIComponent(id)}/speed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function fetchSequenceStates(): Promise<SequenceStatesResponse> {
  const res = await fetch(`${API_BASE}/sequences/state`)
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function fetchSchemaPacks(): Promise<SchemaPacksResponse> {
  const res = await fetch(`${API_BASE}/schemas/packs`)
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function fetchSchemaTypes(): Promise<SchemaTypesResponse> {
  const res = await fetch(`${API_BASE}/schemas/types`)
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function uploadSchemaPack(file: File): Promise<SchemaPack> {
  const body = new FormData()
  body.append('pack', file)
  const res = await fetch(`${API_BASE}/schemas/packs`, {
    method: 'POST',
    body,
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
  return res.json()
}

export async function deleteSchemaPack(id: string): Promise<void> {
  const res = await fetch(`${API_BASE}/schemas/packs/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(text || `HTTP ${res.status}`)
  }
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
