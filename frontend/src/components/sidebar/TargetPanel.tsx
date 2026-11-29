import { useState, useCallback } from 'react'
import type { ServerInfo } from '../../types'
import * as api from '../../api'
import { useChannelModeStore } from '../../stores/useChannelModeStore'
import { showToast } from '../../stores/useToastStore'
import { errorMessage } from '../../errors'
import { ChevronLeft } from '../icons'

/** The backend unmatched HTTP requests are forwarded to. */
export function TargetPanel({
  serverInfo,
  onChanged,
  onCollapse,
}: {
  serverInfo: ServerInfo | null
  onChanged: () => void
  onCollapse: () => void
}) {
  const [targetValue, setTargetValue] = useState<string | null>(null)
  const displayTarget = targetValue ?? serverInfo?.target ?? ''

  const handleUpdate = useCallback(async () => {
    const url = displayTarget.trim()
    if (url && !/^https?:\/\/[^/]/i.test(url)) {
      showToast('Target URL must start with http:// or https://', 'warn')
      return
    }
    try {
      await api.updateTarget(url)
      setTargetValue(null)
      onChanged()
      showToast(url ? 'Target updated' : 'Target cleared: unmatched requests are not proxied')
    } catch (err) {
      showToast(`Failed to set target: ${errorMessage(err)}`, 'warn')
    }
  }, [displayTarget, onChanged])

  return (
    <div className="sb-section">
      <SectionLabel htmlFor="target-url" onCollapse={onCollapse}>Target URL</SectionLabel>
      <div className="field">
        <input
          id="target-url"
          type="text"
          value={displayTarget}
          onChange={e => setTargetValue(e.target.value)}
          placeholder="https://api.example.com"
          className="input"
          onKeyDown={e => e.key === 'Enter' && handleUpdate()}
        />
        <button type="button" onClick={handleUpdate} className="btn">
          Set
        </button>
      </div>
    </div>
  )
}

/** The real WebSocket backend that live and mixed channels connect to. */
export function LiveTargetPanel({ onCollapse }: { onCollapse: () => void }) {
  const [liveTargetValue, setLiveTargetValue] = useState<string | null>(null)
  const liveTarget = useChannelModeStore(state => state.liveTarget)
  const setLiveTarget = useChannelModeStore(state => state.setLiveTarget)
  const displayLiveTarget = liveTargetValue ?? liveTarget

  const handleLiveUpdate = useCallback(async () => {
    const url = displayLiveTarget.trim()
    if (url && !/^wss?:\/\//i.test(url)) {
      showToast('Live Target must start with ws:// or wss://', 'warn')
      return
    }
    try {
      await setLiveTarget(url)
      setLiveTargetValue(null)
      showToast(url ? 'Live Target updated' : 'Live Target cleared')
    } catch (err) {
      showToast(`Failed to set Live Target: ${errorMessage(err)}`, 'warn')
    }
  }, [displayLiveTarget, setLiveTarget])

  return (
    <div className="sb-section">
      <SectionLabel htmlFor="live-target-url" onCollapse={onCollapse}>Live Target (WebSocket)</SectionLabel>
      <div className="field">
        <input
          id="live-target-url"
          type="text"
          value={displayLiveTarget}
          onChange={e => setLiveTargetValue(e.target.value)}
          placeholder="wss://ws.example.com"
          className="input"
          onKeyDown={e => e.key === 'Enter' && handleLiveUpdate()}
        />
        <button type="button" onClick={handleLiveUpdate} className="btn">
          Set
        </button>
      </div>
    </div>
  )
}

/** The first label of a sidebar, with the button that collapses it. */
function SectionLabel({ htmlFor, onCollapse, children }: { htmlFor: string; onCollapse: () => void; children: string }) {
  return (
    <div className="sb-label">
      <label htmlFor={htmlFor}>{children}</label>
      <button
        type="button"
        className="sb-collapse-btn max-md:hidden"
        onClick={onCollapse}
        data-tip="Collapse sidebar (⌘\)"
        data-tip-side="left"
        aria-label="Collapse sidebar"
      >
        <ChevronLeft size={14} />
      </button>
    </div>
  )
}
