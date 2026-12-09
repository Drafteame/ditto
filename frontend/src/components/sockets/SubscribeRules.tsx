import { useEffect, useState } from 'react'
import * as api from '../../api'
import { errorMessage } from '../../errors'
import { useEventTemplateStore } from '../../stores/useEventTemplateStore'
import { useSequenceStore } from '../../stores/useSequenceStore'
import { showToast } from '../../stores/useToastStore'
import type { SubscribeRule } from '../../types'
import { Plus, Trash } from '../icons'

/** "event:<id>" or "timeline:<id>", the value of the action select. */
function actionOf(rule: SubscribeRule) {
  return rule.event_id ? `event:${rule.event_id}` : `timeline:${rule.timeline_id}`
}

function ruleFrom(channel: string, action: string, enabled: boolean): Omit<SubscribeRule, 'id'> {
  const [kind, id] = [action.slice(0, action.indexOf(':')), action.slice(action.indexOf(':') + 1)]
  return kind === 'event' ? { channel, event_id: id, enabled } : { channel, timeline_id: id, enabled }
}

/** Rules that answer an app's subscribe with a saved event or a timeline. */
export function SubscribeRules() {
  const events = useEventTemplateStore(state => state.templates)
  const timelines = useSequenceStore(state => state.sequences)
  const [rules, setRules] = useState<SubscribeRule[]>([])
  const [channel, setChannel] = useState('')
  const [action, setAction] = useState('')

  const load = () => api.fetchSubscribeRules().then(
    data => setRules(data.rules),
    err => showToast(`Could not load rules: ${errorMessage(err)}`, 'warn'),
  )
  useEffect(() => { void load() }, [])

  async function run(what: string, request: Promise<unknown>) {
    try {
      await request
      await load()
    } catch (err) {
      showToast(`${what} failed: ${errorMessage(err)}`, 'warn')
    }
  }

  function add() {
    if (!channel.trim() || !action) {
      showToast('Pick a channel and what to send', 'warn')
      return
    }
    void run('Add rule', api.saveSubscribeRule(ruleFrom(channel.trim(), action, true)).then(() => { setChannel(''); setAction('') }))
  }

  const label = (rule: SubscribeRule) => rule.event_id
    ? `send ${events.find(item => item.id === rule.event_id)?.name ?? rule.event_id}`
    : `play ${timelines.find(item => item.id === rule.timeline_id)?.name ?? rule.timeline_id}`

  return (
    <section className="socket-rules">
      <div className="panel-label">When an app subscribes</div>
      {rules.length === 0 && (
        <div className="template-detected">
          No rules. Add one to answer a subscribe with a saved event (sent to the subscribed channel) or a timeline.
          Rules only run on channels where Ditto can send (Fake only, Real + fake).
        </div>
      )}
      <ul className="rule-list">
        {rules.map(rule => (
          <li key={rule.id} className={rule.enabled ? '' : 'disabled'}>
            <button
              type="button"
              className={`switch ${rule.enabled ? 'on' : ''}`}
              onClick={() => void run('Toggle rule', api.saveSubscribeRule({ ...ruleFrom(rule.channel, actionOf(rule), !rule.enabled) }, rule.id))}
              aria-label={rule.enabled ? 'Disable rule' : 'Enable rule'}
            />
            <code title={rule.channel}>{rule.channel}</code>
            <span className="rule-action">{label(rule)}</span>
            <button type="button" className="btn icon ghost danger" onClick={() => void run('Delete rule', api.deleteSubscribeRule(rule.id))} aria-label={`Delete rule for ${rule.channel}`}>
              <Trash size={14} />
            </button>
          </li>
        ))}
      </ul>
      <div className="rule-form">
        <input className="input" value={channel} onChange={e => setChannel(e.target.value)} placeholder="/odds/* or /odds/match-1" aria-label="Rule channel" />
        <select className="select" value={action} onChange={e => setAction(e.target.value)} aria-label="What to send">
          <option value="">Send…</option>
          {events.length > 0 && (
            <optgroup label="Saved events (to the subscribed channel)">
              {events.map(item => <option key={item.id} value={`event:${item.id}`}>{item.name}</option>)}
            </optgroup>
          )}
          {timelines.length > 0 && (
            <optgroup label="Timelines">
              {timelines.map(item => <option key={item.id} value={`timeline:${item.id}`}>{item.name}</option>)}
            </optgroup>
          )}
        </select>
        <button type="button" className="btn ghost" onClick={add}><Plus /> Add rule</button>
      </div>
    </section>
  )
}
