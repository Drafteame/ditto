# Subscribe Rules

A subscribe rule answers an app's subscribe. When an app subscribes to a
channel that matches a rule, Ditto either sends a saved event to the channel
the app subscribed to, or plays a timeline. The app gets its
`subscribe_ack` first.

Rules live in the Sockets tab under **When an app subscribes**, with an
on/off switch each, and are stored in `subscribe_rules/state.json`:

```json
{
  "rules": [
    { "id": "odds-40b877bd", "channel": "/odds/*", "event_id": "odds-snapshot-1a2b3c4d", "enabled": true },
    { "id": "odds-match-1-02249e87", "channel": "/odds/match-1", "timeline_id": "match-flow-d72403e5", "enabled": true }
  ]
}
```

- `channel` is an exact channel, or a prefix ending in `*`: `/odds/*`
  matches `/odds/match-1` and `/odds/match-2`; `*` matches every channel.
- A rule has either `event_id` (a saved event, `event_templates/<id>.json`)
  or `timeline_id` (`sequences/<id>.json`).
- Every enabled rule that matches runs, in the order shown.

## What a rule does

- **Saved event:** rendered with its variables' defaults and sent to the
  subscribed channel, not the event's own channel, so one `/odds/*` rule
  answers every match. A variable without a default makes the rule fail.
- **Timeline:** pressed Play, as in the Timelines player, where its progress
  shows. A timeline that is already playing is not started again.
- What a rule sends goes to everyone subscribed to the channel, like any
  dispatch.
- Rules only run on channels where Ditto may send its own events (Fake only
  and Real + fake). A Real only channel is left to the real backend.

Each run is logged in the socket log as a `RULE` event, with the error when
it failed.
