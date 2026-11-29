import { create } from 'zustand'
import * as api from '../api'
import type {
  EventTemplate,
  EventTemplateDispatchRequest,
  EventTemplateDispatchResult,
} from '../types'
import { errorMessage } from '../errors'

interface EventTemplateStore {
  templates: EventTemplate[]
  loading: boolean
  error: string
  loadTemplates: () => Promise<void>
  saveTemplate: (template: Partial<EventTemplate>, id?: string) => Promise<EventTemplate>
  deleteTemplate: (id: string) => Promise<void>
  dispatchTemplate: (
    id: string,
    variables?: Record<string, unknown>,
    overrides?: Pick<EventTemplateDispatchRequest, 'channel_override' | 'adapter_override'>,
  ) => Promise<EventTemplateDispatchResult>
}

export const useEventTemplateStore = create<EventTemplateStore>((set, get) => ({
  templates: [],
  loading: false,
  error: '',
  loadTemplates: async () => {
    set({ loading: true, error: '' })
    try {
      const data = await api.fetchEventTemplates()
      set({ templates: data.templates, loading: false })
    } catch (err) {
      set({ loading: false, error: errorMessage(err) })
    }
  },
  // Mutations reload the list but leave `error` to loads: callers report
  // their own failures.
  saveTemplate: async (template, id) => {
    const saved = await api.saveEventTemplate(template, id)
    await get().loadTemplates()
    return saved
  },
  deleteTemplate: async (id) => {
    await api.deleteEventTemplate(id)
    await get().loadTemplates()
  },
  // A failed dispatch is reported by the caller with a toast; it is not a
  // store error, which would also leave a permanent banner on the panel.
  dispatchTemplate: (id, variables = {}, overrides = {}) =>
    api.dispatchEventTemplate(id, { variables, ...overrides }),
}))
