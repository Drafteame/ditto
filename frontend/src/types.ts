export interface LogEvent {
  id: string
  timestamp: string
  type: 'MOCK' | 'PROXY' | 'MISS' | 'SOCKET' | 'MODE' | 'RECORD' | 'GAP'
  method: string
  path: string
  status: number
  duration_ms: number
  cursor?: string
  not_retained?: boolean
  stream_gap?: boolean
  gap_reason?: string
  gap_from_cursor?: string
  gap_to_cursor?: string
  response_body?: string
  request_body?: string
  request_payload?: LogPayloadMetadata
  response_payload?: LogPayloadMetadata
  source?: string
  error?: string
  request_headers?: Record<string, string[]>
  response_headers?: Record<string, string[]>
  request_form_fields?: Record<string, string[]>
  request_files?: LogFileMetadata[]
  request_forms_truncated?: boolean
  url?: string
  host?: string
  remote_addr?: string
  protocol?: string
  direction?: string
  connection_id?: string
  client_id?: string
  subscription_id?: string
  channel?: string
  dispatch_id?: string
  // `string & {}` keeps the known values as editor hints; the backend may add more.
  delivery_state?: 'queued' | 'written' | 'dropped' | 'write_error' | 'suppressed' | (string & {})
  frame_kind?: 'text' | 'binary' | 'control' | (string & {})
  control_type?: string
  type_name?: string
  alias?: string
  decode_error?: string
  decoded_payload?: string
  decoded_truncated?: boolean
  close_code?: number
  close_reason?: string
  queued?: number
  dropped?: number
  errors?: number
  written?: number
  burst_id?: string
  burst_method?: string
  burst_count?: number
  burst_direction?: string
  burst_source?: string
  burst_start_cursor?: string
  burst_end_cursor?: string
  burst_window_ms?: number
  adapter?: string
  subprotocol?: string
  mode?: string
  target?: string
  mock_id?: string
  sequence_step?: number
  sequence_len?: number
  /** Mocks for the path of a PROXY or MISS request that did not answer it, and why. */
  near_misses?: { mock_id: string; reason: string }[]
}


export interface LogPayloadMetadata {
  size_bytes: number
  captured_bytes: number
  content_type?: string
  encoding?: string
  capture_status: 'empty' | 'not_captured' | 'captured' | 'binary' | 'truncated' | 'error' | 'unavailable' | 'metadata_only' | 'omitted'
  raw_base64?: string
  error?: string
}

export interface LogFileMetadata {
  name: string
  content_type?: string
  size_bytes: number
  captured_bytes: number
  capture_status: string
}

export type LogSummary = Omit<LogEvent, 'request_body' | 'response_body' | 'decoded_payload' | 'request_headers' | 'response_headers'> & {
  request_payload?: Omit<LogPayloadMetadata, 'raw_base64'>
  response_payload?: Omit<LogPayloadMetadata, 'raw_base64'>
}

export interface LogHistoryGap {
  reason: string
  from_cursor?: string
  to_cursor?: string
}

export interface LogHistory {
  events: LogSummary[]
  oldest_cursor?: string
  latest_cursor?: string
  next_cursor?: string
  has_more: boolean
  total: number
  expected?: number
  complete: boolean
  gap?: LogHistoryGap
}

export interface DispatchLogBody {
  delivered: number
  queued?: number
  dispatch_id?: string
  dropped: number
  errors: number
  type_name?: string
  alias?: string
  payload?: unknown
  decode_error?: string
  truncated?: boolean
}

export interface MockMatch {
  query?: Record<string, string>
  headers?: Record<string, string>
  body?: Record<string, unknown>
}

export type ResponseMode = 'static' | 'sequence'

export interface MockSequenceStep {
  status: number
  headers?: Record<string, string>
  body: unknown
  delay_ms?: number
}

export interface MockSequence {
  steps: MockSequenceStep[]
  on_end: 'loop' | 'stay' | 'reset' | 'proxy'
  current_step?: number
}

export interface Mock {
  method: string
  path: string
  status: number
  body: unknown
  headers?: Record<string, string>
  delay_ms?: number
  enabled: boolean
  /** File name of the mock; its stable ID in the API. */
  source: string
  match?: MockMatch
  response_mode?: ResponseMode
  sequence?: MockSequence
}

export interface ServerInfo {
  port: number
  target: string
  live_target?: string
  https: boolean
  mocks_dir: string
  local_ips: string[]
  version: string
}

export interface MocksResponse {
  mocks: Mock[]
  /** Mock files skipped on load, as "file: reason". */
  load_errors?: string[]
  info: ServerInfo
}

export interface UpdateInfo {
  current: string
  latest: string
  available: boolean
  download_url: string
  /** The Update button can install it in place; otherwise only the download link. */
  can_install?: boolean
}

export interface Toast {
  id: string
  message: string
  kind?: 'warn'
}

export interface SocketClient {
  id: string
  adapter: string
  remote_addr: string
  connected_at: string
  subscriptions: string[]
  dropped_to_client?: number
}

export interface SocketClientsResponse {
  clients: SocketClient[]
}

export interface SocketDispatchRequest {
  channel: string
  payload: unknown
  adapter?: string
  type_name?: string
}

export interface AdapterProfileSummary {
  name: string
  base_adapter: string
  subprotocols: string[]
  type_aliases: Record<string, string>
}

export type AdapterProfilesResponse = AdapterProfileSummary[]

export interface SocketDispatchResult {
  delivered: number
  dropped?: string[]
  errors?: string[]
}

export interface EventTemplateVariable {
  name: string
  description?: string
  default?: string
}

export interface EventTemplate {
  version: number
  id: string
  name: string
  description?: string
  channel: string
  adapter?: string
  type_name?: string
  payload: unknown
  variables?: EventTemplateVariable[]
  created_at: string
  updated_at: string
}

export interface EventTemplatesResponse {
  templates: EventTemplate[]
}

export interface EventTemplateDispatchRequest {
  variables?: Record<string, unknown>
  channel_override?: string
  adapter_override?: string
}

export interface EventTemplateDispatchResult extends SocketDispatchResult {
  resolved_payload: unknown
  missing_variables?: string[]
  invalid_casts?: Array<{ name: string; kind: string; value: string }>
}

export type EventSequenceOnEnd = 'loop' | 'stay' | 'reset'

export interface EventSequenceStep {
  id: string
  name?: string
  delay_ms: number
  template_ref?: string
  channel?: string
  adapter?: string
  type_name?: string
  payload?: unknown
  vars_override?: Record<string, unknown>
}

export interface EventSequence {
  version: number
  id: string
  name: string
  description?: string
  steps: EventSequenceStep[]
  vars?: Record<string, unknown>
  on_end: EventSequenceOnEnd
  created_at: string
  updated_at: string
}

export interface EventSequencesResponse {
  sequences: EventSequence[]
}

export type PlayerStatus = 'idle' | 'playing' | 'paused' | 'completed' | 'stopped' | 'error'

export interface PlayerState {
  sequence_id: string
  status: PlayerStatus
  current_step: number
  total_steps: number
  speed: number
  started_at?: string
  updated_at: string
  last_error?: string
  last_dispatch_summary?: string
}

export interface PlayerEvent {
  type: 'state' | 'step' | 'waiting' | 'error' | 'completed' | 'stopped' | 'looped'
  state: PlayerState
  sequence_id: string
  step_id?: string
  step_index?: number
  delay_ms?: number
  dispatch_summary?: string
  error?: string
  at: string
}

export interface SequencePlayRequest {
  vars?: Record<string, unknown>
  start_step?: number
  speed?: number
}

export interface SequenceSeekRequest {
  step: number
}

export interface SequenceSpeedRequest {
  speed: number
}

export interface SequenceStatesResponse {
  states: PlayerState[]
}

export interface SchemaField {
  name: string
  json_name: string
  type: string
  number: number
  repeated: boolean
  map: boolean
  optional: boolean
  oneof?: string
  message_type?: string
  enum_type?: string
}

export interface SchemaTypeDescriptor {
  full_name: string
  name: string
  package: string
  file: string
  pack_id: string
  fields: SchemaField[]
  example_json: unknown
}

export interface SchemaPack {
  id: string
  name: string
  path: string
  loaded_at: string
  types: SchemaTypeDescriptor[]
}

export interface SchemaPacksResponse {
  packs: SchemaPack[]
}

export interface SchemaTypesResponse {
  types: SchemaTypeDescriptor[]
}

export type ChannelMode = 'mock' | 'live' | 'record' | 'mixed'

export interface ChannelConfig {
  channel: string
  mode: ChannelMode
  recording_id?: string
  rate_cap_hz?: number
  updated_at: string
}

export interface ChannelModesResponse {
  channels: ChannelConfig[]
}

export interface RecordingProfileChange {
  ts_ms: number
  profile: string
}

export interface RecordingChannelManifest {
  channel: string
  events: number
  dropped: number
  queue_dropped?: number
  rate_cap_hz: number
  adapter_profile?: string
  profile_changes?: RecordingProfileChange[]
}

export interface RecordingManifest {
  version: number
  id: string
  name: string
  description: string
  started_at: string
  stopped_at?: string | null
  channels: RecordingChannelManifest[]
  adapter_profile?: string
  schema_pack_ids: string[]
  error?: string
}

export interface RecordedFrame {
  ts_ms: number
  direction: 'upstream' | 'local'
  channel: string
  frame_kind: 'text' | 'binary'
  raw_b64: string
  decoded?: {
    type_name?: string
    payload_json?: unknown
    alias?: string
  }
  decode_error?: string
}

export interface RecordingsResponse {
  recordings: RecordingManifest[]
  active_id: string
}

/** Answers an app's subscribe to a matching channel with a saved event or a timeline. */
export interface SubscribeRule {
  id: string
  /** An exact channel, or a prefix ending in * (/odds/*). */
  channel: string
  event_id?: string
  timeline_id?: string
  enabled: boolean
}
