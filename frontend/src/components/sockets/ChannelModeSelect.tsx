import type { ChannelMode } from '../../types'

/** The modes in words: where a channel's events come from. */
export const CHANNEL_MODE_LABELS: Record<ChannelMode, string> = {
  mock: 'Fake only',
  live: 'Real only',
  mixed: 'Real + fake',
  record: 'Record (legacy)',
}

export const CHANNEL_MODE_HINTS: Record<ChannelMode, string> = {
  mock: 'Only events you send from Ditto reach the app.',
  live: 'The app talks to the real backend; Ditto only watches.',
  mixed: 'The real backend stays connected and you can also send events from Ditto.',
  record: 'Legacy mode: records nothing. Use Real only or Real + fake to record.',
}

/**
 * Picks a channel mode. Real only and Real + fake need a Live Target; the
 * legacy record mode is offered only to a channel that already has it.
 */
export function ChannelModeSelect({
  value,
  liveTarget,
  onChange,
  label,
}: {
  value: ChannelMode
  liveTarget: string
  onChange: (mode: ChannelMode) => void
  /** Accessible name, e.g. the channel. */
  label: string
}) {
  const needsTarget = liveTarget ? '' : ' (set a Live Target first)'
  return (
    <select
      className="select"
      value={value}
      aria-label={label}
      title={CHANNEL_MODE_HINTS[value]}
      onChange={e => onChange(e.target.value as ChannelMode)}
    >
      <option value="mock">{CHANNEL_MODE_LABELS.mock}</option>
      <option value="live" disabled={!liveTarget}>{CHANNEL_MODE_LABELS.live}{needsTarget}</option>
      <option value="mixed" disabled={!liveTarget}>{CHANNEL_MODE_LABELS.mixed}{needsTarget}</option>
      {value === 'record' && <option value="record">{CHANNEL_MODE_LABELS.record}</option>}
    </select>
  )
}
