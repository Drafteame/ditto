import { useRef, useState } from 'react'
import type { ChangeEvent, DragEvent } from 'react'
import { useSchemaStore } from '../../stores/useSchemaStore'
import { showToast } from '../../stores/useToastStore'
import { useConfirm } from '../ConfirmDialog'
import { Download, Refresh, X } from '../icons'
import { Modal } from '../Modal'
import type { SchemaPack } from '../../types'
import { errorMessage } from '../../errors'

/** Lists, uploads (.proto or .zip, by picker or drop) and deletes protobuf schema packs. */
export function SchemaPacksModal({ onClose }: { onClose: () => void }) {
  const packs = useSchemaStore(state => state.packs)
  const types = useSchemaStore(state => state.types)
  const loading = useSchemaStore(state => state.loading)
  const error = useSchemaStore(state => state.error)
  const onRefresh = useSchemaStore(state => state.loadSchemas)
  const onUpload = useSchemaStore(state => state.uploadPack)
  const onDelete = useSchemaStore(state => state.deletePack)
  const [uploading, setUploading] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const dragCounter = useRef(0)
  const confirm = useConfirm()

  async function uploadFiles(files: File[]) {
    const accepted = files.filter(file => /\.(proto|zip)$/i.test(file.name))
    const rejected = files.length - accepted.length
    if (!accepted.length) {
      if (rejected) {
        showToast('Only .proto or .zip files are accepted', 'warn')
      }
      return
    }
    setUploading(true)
    const ok: string[] = []
    const fail: { name: string; message: string }[] = []
    for (const file of accepted) {
      try {
        await onUpload(file)
        ok.push(file.name)
      } catch (err) {
        fail.push({ name: file.name, message: errorMessage(err) })
      }
    }
    setUploading(false)
    if (ok.length && !fail.length) {
      showToast(
        ok.length === 1
          ? `Loaded schema pack ${ok[0]}`
          : `Loaded ${ok.length} schema packs`,
      )
    } else if (fail.length && !ok.length) {
      const extra = fail.length > 1 ? ` (+${fail.length - 1} more)` : ''
      showToast(`Schema upload failed: ${fail[0].name}: ${fail[0].message}${extra}`, 'warn')
    } else if (ok.length && fail.length) {
      showToast(
        `Loaded ${ok.length}, failed ${fail.length} — ${fail[0].name}: ${fail[0].message}`,
        'warn',
      )
    }
    if (rejected) {
      showToast(`${rejected} file${rejected === 1 ? '' : 's'} skipped (not .proto/.zip)`, 'warn')
    }
  }

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const files = e.target.files ? Array.from(e.target.files) : []
    e.target.value = ''
    if (!files.length) return
    await uploadFiles(files)
  }

  function handleDragEnter(e: DragEvent<HTMLDivElement>) {
    if (!e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
    e.stopPropagation()
    dragCounter.current += 1
    setDragActive(true)
  }

  function handleDragOver(e: DragEvent<HTMLDivElement>) {
    if (!e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
    e.stopPropagation()
    e.dataTransfer.dropEffect = 'copy'
  }

  function handleDragLeave(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    e.stopPropagation()
    dragCounter.current = Math.max(0, dragCounter.current - 1)
    if (dragCounter.current === 0) setDragActive(false)
  }

  async function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault()
    e.stopPropagation()
    dragCounter.current = 0
    setDragActive(false)
    const files = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : []
    if (!files.length || uploading || loading) return
    await uploadFiles(files)
  }

  async function handleDelete(pack: SchemaPack) {
    const ok = await confirm({
      title: 'Delete schema pack?',
      message: <>Schema pack <code className="font-mono text-fg-0">{pack.name}</code> will be deleted.</>,
      confirmLabel: 'Delete',
      danger: true,
    })
    if (!ok) return
    try {
      await onDelete(pack.id)
      showToast(`Deleted schema pack ${pack.name}`)
    } catch (err) {
      showToast(`Delete failed: ${errorMessage(err)}`, 'warn')
    }
  }

  return (
    <Modal
      label="Schema packs"
      onClose={onClose}
      className={`schema-modal${dragActive ? ' is-drag' : ''}`}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
        <div className="modal-head">
          <div>
            <h2>Schema Packs</h2>
            <div className="sub">{packs.length} packs / {types.length} types</div>
          </div>
          <button type="button" className="btn icon ghost ml-auto" onClick={onClose} aria-label="Close">
            <X />
          </button>
        </div>
        <div className="modal-body">
          <label className={`schema-dropzone${dragActive ? ' is-drag' : ''}`}>
            <Download />
            <div className="schema-dropzone-text">
              <strong>{uploading ? 'Uploading…' : 'Drop .proto or .zip files here'}</strong>
              <span>or click to choose one or more files</span>
            </div>
            <input
              type="file"
              accept=".proto,.zip"
              multiple
              onChange={handleFileChange}
              disabled={uploading || loading}
            />
          </label>
          <div className="schema-upload-row">
            <button type="button" className="btn ghost" onClick={onRefresh} disabled={loading}>
              <Refresh /> Refresh
            </button>
          </div>
          {error && <div className="socket-error">{error}</div>}
          <div className="schema-modal-grid">
            <section>
              <div className="panel-label">Loaded packs</div>
              {packs.length === 0 ? (
                <div className="socket-empty compact">No schema packs loaded.</div>
              ) : (
                packs.map(pack => (
                  <div key={pack.id} className="schema-pack-row">
                    <div className="schema-pack-main">
                      <div className="schema-pack-name">{pack.name}</div>
                      <button type="button" className="btn icon ghost" onClick={() => handleDelete(pack)} aria-label={`Delete ${pack.name}`}>
                        <X size={14} />
                      </button>
                    </div>
                    <div className="schema-pack-id" title={pack.id}>{pack.id}</div>
                    <div className="schema-pack-path" title={pack.path}>{pack.path}</div>
                    <div className="schema-pack-count">{pack.types.length} types</div>
                  </div>
                ))
              )}
            </section>
            <section>
              <div className="panel-label">Available types</div>
              <div className="schema-type-list">
                {types.map(type => (
                  <div key={type.full_name} className="schema-type-row">
                    <span title={type.full_name}>{type.full_name}</span>
                    <small>{type.file}</small>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
    </Modal>
  )
}
