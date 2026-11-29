import { useState } from 'react'
import { useChannelModeStore } from '../../stores/useChannelModeStore'
import { useMockStore } from '../../stores/useMockStore'
import { showToast } from '../../stores/useToastStore'
import type { ChannelMode } from '../../types'
import { errorMessage } from '../../errors'

/** Mode (mock, live, record, mixed) and recording rate cap per channel. */
export function ChannelModes({ channels: visibleChannels }: { channels: string[] }) {
  const channelModes = useChannelModeStore(state => state.modes)
  const setChannelMode = useChannelModeStore(state => state.setMode)
  const serverLiveTarget = useMockStore(state => state.serverInfo?.live_target)
  const liveTarget = useChannelModeStore(state => state.liveTarget) || serverLiveTarget || ''

  return (
    <section className="socket-modes">
      <div className="panel-label">Channel modes</div>
      {visibleChannels.length === 0 ? (
        <div className="socket-empty compact">Subscribe or type a channel to configure its mode.</div>
      ) : (
        <div className="channel-mode-list">
          {visibleChannels.map(item => {
            const current = channelModes[item]?.mode ?? 'mixed'
            return (
              <div className="channel-mode-row" key={item}>
                <span title={item}>{item}</span>
                <select
                  className="select"
                  value={current}
                  title={!liveTarget ? 'Set a Live Target (WS upstream) in the sidebar first' : ''}
                  onChange={async e => {
                    const next = e.target.value as ChannelMode
                    try {
                      await setChannelMode(item, next, channelModes[item]?.rate_cap_hz ?? 0)
                    } catch (err) {
                      showToast(`Mode update failed: ${errorMessage(err)}`, 'warn')
                    }
                  }}
                >
                  <option value="mock">Mock</option>
                  <option value="live" disabled={!liveTarget}>Live</option>
                  <option value="record">Record</option>
                  <option value="mixed" disabled={!liveTarget}>Mixed</option>
                </select>
                <ChannelRateCapInput
                  key={channelModes[item]?.rate_cap_hz ?? 0}
                  value={channelModes[item]?.rate_cap_hz ?? 0}
                  onCommit={async rate => {
                    await setChannelMode(item, current, rate)
                  }}
                />
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

function ChannelRateCapInput({
  value,
  onCommit,
}: {
  value: number
  onCommit: (rate: number) => Promise<void>
}) {
  // The parent keys this input by `value`, so a new value from the server
  // starts a fresh draft.
  const [draft, setDraft] = useState(String(value))

  async function commit() {
    const rate = Math.max(0, Number.parseInt(draft || '0', 10) || 0)
    setDraft(String(rate))
    if (rate === value) return
    try {
      await onCommit(rate)
    } catch (err) {
      setDraft(String(value))
      showToast(`Rate cap update failed: ${errorMessage(err)}`, 'warn')
    }
  }

  return (
    <input
      className="input rate-cap"
      type="number"
      min="0"
      value={draft}
      title="Recording rate cap (Hz), 0 disables"
      onChange={e => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={e => {
        if (e.key === 'Enter') {
          e.currentTarget.blur()
        }
      }}
    />
  )
}
