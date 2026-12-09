# Channel Modes

Ditto stores WebSocket behavior per logical channel in
`channel_modes/state.json`. Modes are consulted only when a rendered event is
dispatched (`socket.Hub.Dispatch`), as described in
[ADR 0001](adr/0001-channel-modes-via-dispatch-rendered.md).

| Mode | Shown as | Local dispatch | Live upstream | Recorded | Notes |
|---|---|---:|---:|---:|---|
| `mock` | Fake only | yes | no | no | Default for channels without saved config when no Live Target is set. |
| `live` | Real only | no | yes | yes | Local sequence/template/manual dispatch is suppressed. |
| `mixed` | Real + fake | yes | yes | yes | Live traffic passes through and local injections still use adapters. Default for channels without saved config when a Live Target is set. |
| `record` | Record (legacy) | no | no | no | Kept so saved configs still load. It has no traffic to record; the dashboard offers it only to a channel that already has it. |

When local dispatch is suppressed, callers receive a non-fatal dispatch result
with an error message such as `channel mode live suppressed local dispatch`.
Sequence players and templates keep calling the same dispatch path and degrade
without knowing the active mode.

Live and mixed modes use the server-level Live Target configured in Settings or
with `--live-target ws://...`. The target is not stored in adapter profiles.
Live Target dials whatever you point it at, including private and loopback
hosts. Treat the Ditto dashboard as trusted.

Live upstream dials reuse auth-like headers from the first local client attached
to a channel (`Authorization`, `Cookie`, and custom headers), excluding
WebSocket handshake headers and `Origin`. Because the M5 bridge is keyed only by
channel, multiple local clients on the same channel share one upstream
connection and therefore one header set until reconnect. If tokens rotate during
a local client session, reconnect that client to refresh the headers used for
future upstream dials.

Live upstream dials offer the subprotocols the local client offered (for
example AppSync's `header-<base64>` auth entry), falling back to the adapter's
own list when the client offered none.

On a live or mixed channel the real backend owns the subscription: Ditto passes
each subscribe and unsubscribe frame upstream and does not send its own
`subscribe_ack`, so the app gets only the backend's acknowledgement. Ditto keeps
the subscribe frames and sends them again on every new upstream connection:
after a reconnect, after a channel switches to live or mixed with clients
already subscribed, and after the Live Target changes, which also moves open
channels to the new target.

A client can subscribe to the same channel more than once under different
subscription IDs; each subscription gets its own copy of every dispatched event,
and unsubscribing one ID leaves the others in place.

Recording rate caps are configured per channel with `rate_cap_hz`; `0` disables
the cap. Dropped recording frames are counted in the recording manifest.

High-volume socket log entries are coalesced per channel in one-second windows:
the first events up to the threshold are still emitted, then Ditto publishes a
`DISPATCH_BURST` summary whose `total_frames` is the full window count.

## Saved Channels

Channels can be registered manually from the Realtime sidebar without waiting for a
client to subscribe. Saved channels are persisted in `channel_modes/state.json`
with their mode and optional `rate_cap_hz`, then shown both in the sidebar and
in the Sockets view's Channel modes list.

Calling `Get` for an unregistered channel returns the implicit default:
`mixed` when a Live Target is set, `mock` otherwise. When a Live Target is set while
apps are subscribed to such a channel, their open subscriptions are sent to the
real backend right away, as for an explicit switch to `mixed`. Explicitly saving a channel as `mock` keeps it in the registry; use
the sidebar delete action or `DELETE /__ditto__/api/channel-modes?channel=...`
to remove it.

## Live Log Payloads

Ditto decodes upstream frames (`live`/`mixed`) and local dispatches
(`mock`/`mixed`) with the adapter profiles and schema registry on every
dispatch, then includes the JSON payload in the live socket log. Payloads
larger than 4KB are truncated in the body; use a recording when you need the
complete frame. The decode runs even when no SSE clients are watching, so
headless logs (`--log-format=json`) capture the same enriched payload visible
in the dashboard.
