import { create } from 'zustand'
import * as api from '../api'
import type { SchemaPack, SchemaTypeDescriptor } from '../types'
import { errorMessage } from '../errors'

interface SchemaStore {
  packs: SchemaPack[]
  types: SchemaTypeDescriptor[]
  loading: boolean
  error: string
  loadSchemas: () => Promise<void>
  uploadPack: (file: File) => Promise<void>
  deletePack: (id: string) => Promise<void>
}

export const useSchemaStore = create<SchemaStore>((set, get) => ({
  packs: [],
  types: [],
  loading: false,
  error: '',
  loadSchemas: async () => {
    set({ loading: true, error: '' })
    try {
      const [packs, types] = await Promise.all([
        api.fetchSchemaPacks(),
        api.fetchSchemaTypes(),
      ])
      set({ packs: packs.packs, types: types.types, loading: false })
    } catch (err) {
      set({ loading: false, error: errorMessage(err) })
    }
  },
  // Mutations reload the list but leave `error` to loads: callers report
  // their own failures.
  uploadPack: async (file) => {
    await api.uploadSchemaPack(file)
    await get().loadSchemas()
  },
  deletePack: async (id) => {
    await api.deleteSchemaPack(id)
    await get().loadSchemas()
  },
}))
