import { create } from 'zustand'
import * as api from '../api'
import type { RecordingManifest } from '../types'
import { errorMessage } from '../errors'

interface RecordingStore {
  recordings: RecordingManifest[]
  activeId: string
  loading: boolean
  error: string
  loadRecordings: () => Promise<void>
  startRecording: (name: string, description?: string) => Promise<void>
  stopRecording: (id: string) => Promise<void>
  deleteRecording: (id: string) => Promise<void>
}

function normalizeManifest(manifest: RecordingManifest): RecordingManifest {
  return {
    ...manifest,
    channels: Array.isArray(manifest.channels) ? manifest.channels : [],
    schema_pack_ids: Array.isArray(manifest.schema_pack_ids) ? manifest.schema_pack_ids : [],
  }
}

function normalizeRecordings(recordings: RecordingManifest[] | null | undefined) {
  return Array.isArray(recordings) ? recordings.map(normalizeManifest) : []
}

export const useRecordingStore = create<RecordingStore>((set, get) => ({
  recordings: [],
  activeId: '',
  loading: false,
  error: '',
  loadRecordings: async () => {
    set({ loading: true, error: '' })
    try {
      const data = await api.fetchRecordings()
      const recordings = normalizeRecordings(data.recordings)
      set({ recordings, activeId: data.active_id || '', loading: false })
    } catch (err) {
      set({ loading: false, error: errorMessage(err) })
    }
  },
  // Mutations reload the list but leave `error` to loads: callers report
  // their own failures.
  startRecording: async (name, description = '') => {
    await api.startRecording({ name, description })
    await get().loadRecordings()
  },
  stopRecording: async (id) => {
    await api.stopRecording(id)
    await get().loadRecordings()
  },
  deleteRecording: async (id) => {
    await api.deleteRecording(id)
    await get().loadRecordings()
  },
}))
