import { create } from 'zustand'
import * as api from '../api'
import type {
  EventSequence,
  PlayerEvent,
  PlayerState,
  SequencePlayRequest,
} from '../types'
import { errorMessage } from '../errors'

interface SequenceStore {
  sequences: EventSequence[]
  playerStates: Record<string, PlayerState>
  waitingEvents: Record<string, PlayerEvent | undefined>
  loading: boolean
  error: string
  /** The timeline shown in the player; null shows the first one. */
  openId: string | null
  setOpenId: (id: string | null) => void
  loadSequences: () => Promise<void>
  loadPlayerStates: () => Promise<void>
  saveSequence: (sequence: Partial<EventSequence>, id?: string) => Promise<EventSequence>
  deleteSequence: (id: string) => Promise<void>
  playSequence: (id: string, req?: SequencePlayRequest) => Promise<PlayerState>
  pauseSequence: (id: string) => Promise<PlayerState>
  stopSequence: (id: string) => Promise<PlayerState>
  seekSequence: (id: string, step: number) => Promise<PlayerState>
  setSequenceSpeed: (id: string, speed: number) => Promise<PlayerState>
  applyPlayerEvent: (event: PlayerEvent) => void
}

function mergeState(states: Record<string, PlayerState>, state: PlayerState) {
  return { ...states, [state.sequence_id]: state }
}

/** The message for a failed sequence delete: a 409 means it is still playing. */
export function sequenceErrorMessage(err: unknown) {
  if (err instanceof api.ApiError && err.status === 409) return 'Stop the player first.'
  return errorMessage(err)
}

export const useSequenceStore = create<SequenceStore>((set) => ({
  sequences: [],
  playerStates: {},
  waitingEvents: {},
  loading: false,
  error: '',
  openId: null,
  setOpenId: openId => set({ openId }),
  loadSequences: async () => {
    set({ loading: true, error: '' })
    try {
      const [seqData, stateData] = await Promise.all([
        api.fetchSequences(),
        api.fetchSequenceStates().catch(() => ({ states: [] })),
      ])
      const playerStates: Record<string, PlayerState> = {}
      stateData.states.forEach(state => { playerStates[state.sequence_id] = state })
      set({ sequences: seqData.sequences, playerStates, waitingEvents: {}, loading: false })
    } catch (err) {
      set({ loading: false, error: errorMessage(err) })
    }
  },
  loadPlayerStates: async () => {
    try {
      const data = await api.fetchSequenceStates()
      const playerStates: Record<string, PlayerState> = {}
      data.states.forEach(state => { playerStates[state.sequence_id] = state })
      set({ playerStates, waitingEvents: {} })
    } catch (err) {
      set({ error: errorMessage(err) })
    }
  },
  // Mutations leave `error` to loads: callers report their own failures.
  // Saving reloads only the sequences; loadSequences would also reset the
  // player states.
  saveSequence: async (sequence, id) => {
    const saved = await api.saveSequence(sequence, id)
    const data = await api.fetchSequences()
    set({ sequences: data.sequences })
    return saved
  },
  deleteSequence: async (id) => {
    const previous = useSequenceStore.getState().sequences
    set({ sequences: previous.filter(sequence => sequence.id !== id) })
    try {
      await api.deleteSequence(id)
    } catch (err) {
      set({ sequences: previous })
      throw err
    }
  },
  playSequence: async (id, req = {}) => {
    const state = await api.playSequence(id, req)
    set(current => ({ playerStates: mergeState(current.playerStates, state) }))
    return state
  },
  pauseSequence: async (id) => {
    const state = await api.pauseSequence(id)
    set(current => ({ playerStates: mergeState(current.playerStates, state) }))
    return state
  },
  stopSequence: async (id) => {
    const state = await api.stopSequence(id)
    set(current => ({ playerStates: mergeState(current.playerStates, state) }))
    return state
  },
  seekSequence: async (id, step) => {
    const state = await api.seekSequence(id, { step })
    set(current => ({ playerStates: mergeState(current.playerStates, state) }))
    return state
  },
  setSequenceSpeed: async (id, speed) => {
    const state = await api.setSequenceSpeed(id, { speed })
    set(current => ({ playerStates: mergeState(current.playerStates, state) }))
    return state
  },
  applyPlayerEvent: (event) => {
    set(current => {
      const waitingEvents = { ...current.waitingEvents }
      if (event.type === 'waiting') {
        waitingEvents[event.sequence_id] = event
      } else if (event.type === 'step' || event.type === 'looped' || event.type === 'completed' || event.type === 'stopped' || event.type === 'error') {
        delete waitingEvents[event.sequence_id]
      }
      return {
        playerStates: mergeState(current.playerStates, event.state),
        waitingEvents,
      }
    })
  },
}))
