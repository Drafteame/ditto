import { useState } from 'react'
import { defaultChannelMode, useChannelModeStore } from '../../stores/useChannelModeStore'
import { showToast } from '../../stores/useToastStore'
import { errorMessage } from '../../errors'
import { ChannelModeSelect } from './ChannelModeSelect'

/** Mode (fake only, real only, real + fake) and recording rate cap per channel. */
export function ChannelModes({ channels: visibleChannels }: { channels: string[] }) {
  const channelModes = useChannelModeStore(state => state.modes)
  const setChannelMode = useChannelModeStore(state => state.setMode)
  const liveTarget = useChannelModeStore(state => state.liveTarget)

  return (
    <section className="socket-modes">
      <div className="panel-label">Channel modes</div>
      {visibleChannels.length === 0 ? (
        <div className="socket-empty compact">Subscribe or type a channel to configure its mode.</div>
      ) : (
        <div className="channel-mode-list">
          {visibleChannels.map(item => {
            const current = channelModes[item]?.mode ?? defaultChannelMode(liveTarget)
            return (
              <div className="channel-mode-row" key={item}>
                <span title={item}>{item}</span>
                <ChannelModeSelect
                  value={current}
                  liveTarget={liveTarget}
                  label={`Mode for ${item}`}
                  onChange={async next => {
                    try {
                      await setChannelMode(item, next, channelModes[item]?.rate_cap_hz ?? 0)
                    } catch (err) {
                      showToast(`Mode update failed: ${errorMessage(err)}`, 'warn')
                    }
                  }}
                />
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
      aria-label="Recording rate cap, frames per second"
      title="Most frames per second to record on this channel; 0 records all"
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
