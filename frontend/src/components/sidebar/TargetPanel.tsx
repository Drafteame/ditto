import { useState, useCallback } from 'react'
import type { ServerInfo } from '../../types'
import * as api from '../../api'
import { useChannelModeStore } from '../../stores/useChannelModeStore'
import { showToast } from '../../stores/useToastStore'
import { errorMessage } from '../../errors'

export function TargetPanel({
  serverInfo,
  onChanged,
}: {
  serverInfo: ServerInfo | null
  onChanged: () => void
}) {
  const [targetValue, setTargetValue] = useState<string | null>(null)
  const [liveTargetValue, setLiveTargetValue] = useState<string | null>(null)
  const liveTarget = useChannelModeStore(state => state.liveTarget)
  const setLiveTarget = useChannelModeStore(state => state.setLiveTarget)
  const displayTarget = targetValue ?? serverInfo?.target ?? ''
  const displayLiveTarget = liveTargetValue ?? liveTarget ?? serverInfo?.live_target ?? ''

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

  const handleLiveUpdate = useCallback(async () => {
    const url = displayLiveTarget.trim()
    if (url && !/^wss?:\/\//i.test(url)) {
      showToast('Live Target must start with ws:// or wss://', 'warn')
      return
    }
    try {
      await setLiveTarget(url)
      setLiveTargetValue(null)
      showToast('Live Target updated')
    } catch (err) {
      showToast(`Failed to set Live Target: ${errorMessage(err)}`, 'warn')
    }
  }, [displayLiveTarget, setLiveTarget])

  return (
    <div className="sb-section">
      <div className="sb-label">Target URL</div>
      <div className="field">
        <input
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
      <div className="sb-label mt-3">Live Target (WS upstream)</div>
      <div className="field">
        <input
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

// --- Connect Panel ---
