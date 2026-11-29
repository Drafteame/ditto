import { useState, useCallback, useMemo } from 'react'
import type { ChannelMode } from '../../types'
import { defaultChannelMode, useChannelModeStore } from '../../stores/useChannelModeStore'
import { Check, Plus, X } from '../icons'
import { useConfirm } from '../ConfirmDialog'
import { showToast } from '../../stores/useToastStore'
import { errorMessage } from '../../errors'

export function SavedChannelsPanel() {
  const modes = useChannelModeStore(state => state.modes)
  const liveTarget = useChannelModeStore(state => state.liveTarget)
  const addChannel = useChannelModeStore(state => state.addChannel)
  const deleteChannel = useChannelModeStore(state => state.deleteChannel)
  const confirm = useConfirm()
  const [adding, setAdding] = useState(false)
  const [channel, setChannel] = useState('')
  // null follows the server's default for the current Live Target.
  const [pickedMode, setMode] = useState<ChannelMode | null>(null)
  const mode = pickedMode ?? defaultChannelMode(liveTarget)
  const [saving, setSaving] = useState(false)

  const savedChannels = useMemo(
    () => Object.values(modes).sort((a, b) => a.channel.localeCompare(b.channel)),
    [modes],
  )

  const resetForm = useCallback(() => {
    setChannel('')
    setMode(null)
    setAdding(false)
  }, [])

  const handleSave = useCallback(async () => {
    const trimmed = channel.trim()
    if (!trimmed) {
      showToast('Channel is required', 'warn')
      return
    }
    if (/[\r\n]/.test(trimmed)) {
      showToast('Channel cannot contain newlines', 'warn')
      return
    }
    if (modes[trimmed]) {
      showToast('Channel already saved', 'warn')
      return
    }
    if ((mode === 'live' || mode === 'mixed') && !liveTarget) {
      showToast('Configure a Live Target before using live or mixed mode', 'warn')
      return
    }
    setSaving(true)
    try {
      await addChannel(trimmed, mode)
      resetForm()
      showToast('Channel saved')
    } catch (err) {
      showToast(`Failed to save channel: ${errorMessage(err)}`, 'warn')
    } finally {
      setSaving(false)
    }
  }, [addChannel, channel, liveTarget, mode, modes, resetForm])

  const handleDelete = useCallback(
    async (name: string) => {
      const ok = await confirm({
        title: 'Delete saved channel?',
        message: (
          <>
            <code className="font-mono text-fg-0">{name}</code> will be removed from saved channels.
          </>
        ),
        confirmLabel: 'Delete',
        danger: true,
      })
      if (!ok) return
      try {
        await deleteChannel(name)
        showToast('Channel deleted')
      } catch (err) {
        showToast(`Failed to delete channel: ${errorMessage(err)}`, 'warn')
      }
    },
    [confirm, deleteChannel],
  )

  return (
    <div className="sb-section flex-1 min-h-0 flex flex-col">
      <div className="sb-label">
        <span>
          Channels <span className="count">{savedChannels.length}</span>
        </span>
        <button type="button" className="link" onClick={() => setAdding(true)} title="Add saved channel">
          <Plus size={12} /> Add
        </button>
      </div>
      {adding && (
        <div className="space-y-2 mb-3">
          <input
            className="input"
            value={channel}
            onChange={e => setChannel(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleSave()}
            placeholder="/events/example"
            autoFocus
          />
          <div className="field">
            <select
              className="select"
              value={mode}
              title={!liveTarget ? 'Set a Live Target (WS upstream) in the sidebar first' : ''}
              onChange={e => setMode(e.target.value as ChannelMode)}
            >
              <option value="mock">Mock</option>
              <option value="live" disabled={!liveTarget}>Live</option>
              <option value="record">Record</option>
              <option value="mixed" disabled={!liveTarget}>Mixed</option>
            </select>
            <button type="button" className="btn icon" onClick={handleSave} disabled={saving} title="Save channel">
              <Check size={14} />
            </button>
            <button type="button" className="btn ghost icon" onClick={resetForm} title="Cancel">
              <X size={14} />
            </button>
          </div>
        </div>
      )}
      {savedChannels.length === 0 ? (
        <div className="py-3 text-[11.5px] text-fg-3">
          No saved channels. Add one to mock a channel without a connected client.
        </div>
      ) : (
        <div className="space-y-1.5 flex-1 min-h-0 overflow-y-auto">
          {savedChannels.map(cfg => (
            <div
              key={cfg.channel}
              className="flex items-center gap-2 border border-line bg-bg-0 px-2 py-1.5 rounded-sm"
            >
              <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]" title={cfg.channel}>
                {cfg.channel}
              </span>
              <span className="px-1.5 py-0.5 rounded-sm border border-line text-[10px] uppercase text-fg-2">
                {cfg.mode || defaultChannelMode(liveTarget)}
              </span>
              <button
                type="button"
                className="icon-btn danger"
                onClick={() => handleDelete(cfg.channel)}
                title="Delete saved channel"
                aria-label={`Delete ${cfg.channel}`}
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// --- Mocks Panel ---
