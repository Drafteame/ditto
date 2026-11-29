import { create } from 'zustand'
import * as api from '../api'
import { nextCursor } from '../sequence'
import type { LogEvent, Mock, ServerInfo } from '../types'

interface MockStore {
  mocks: Mock[]
  loadErrors: string[]
  serverInfo: ServerInfo | null
  loadMocks: () => Promise<void>
  reloadMocks: () => Promise<void>
  advanceSequenceCursor: (event: LogEvent) => void
}

export const useMockStore = create<MockStore>((set, get) => ({
  mocks: [],
  loadErrors: [],
  serverInfo: null,

  loadMocks: async () => {
    try {
      const data = await api.fetchMocks()
      set({ mocks: data.mocks, loadErrors: data.load_errors ?? [], serverInfo: data.info })
    } catch (err) {
      console.error('Failed to load mocks:', err)
    }
  },

  reloadMocks: async () => {
    await api.reloadMocks()
    await get().loadMocks()
  },

  advanceSequenceCursor: (event) => {
    if (
      event.type !== 'MOCK' ||
      !event.sequence_step ||
      !event.sequence_len ||
      !event.mock_id
    ) {
      return
    }

    set((state) => {
      const idx = state.mocks.findIndex(mock => mock.source === event.mock_id)
      const target = state.mocks[idx]
      if (!target?.sequence) return state

      const next = nextCursor(event.sequence_step!, event.sequence_len!, target.sequence.on_end)
      if (target.sequence.current_step === next) return state

      const mocks = state.mocks.slice()
      mocks[idx] = {
        ...target,
        sequence: { ...target.sequence, current_step: next },
      }
      return { mocks }
    })
  },
}))
