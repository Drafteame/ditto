# Recordings

Recordings live under `recordings/<recording-id>/` and are shaped so future
`.dittopack` export can include the directory as-is.

```text
recordings/
  qa-session-9f3c24c2/
    manifest.json
    games-123-a1b2c3d4.jsonl
```

## Manifest

`manifest.json` uses version `1`.

```json
{
  "version": 1,
  "id": "qa-session-9f3c24c2",
  "name": "QA Session",
  "description": "",
  "started_at": "2026-05-07T12:00:00Z",
  "stopped_at": null,
  "channels": [
    {
      "channel": "/games/123",
      "events": 142,
      "dropped": 0,
      "queue_dropped": 0,
      "rate_cap_hz": 50,
      "adapter_profile": "appsync-profile",
      "profile_changes": []
    }
  ],
  "adapter_profile": "",
  "schema_pack_ids": ["pack-id-1"]
}
```

`stopped_at` is `null` while active. If Ditto restarts during a recording, the
manifest is marked stopped with `error: "interrupted"` on next startup.

## Frames

Each channel file is JSONL. One line is one `RecordedFrame`.

```json
{
  "ts_ms": 1234,
  "direction": "upstream",
  "channel": "/games/123",
  "frame_kind": "text",
  "raw_b64": "eyJ0eXBlIjoiZGF0YSJ9",
  "decoded": {
    "type_name": "example.Event",
    "payload_json": {"id": "evt-1"},
    "alias": "event"
  },
  "decode_error": ""
}
```

`raw_b64` is always present and contains the complete original WebSocket frame.
`decoded` is optional best-effort metadata; `decode_error` explains why it is
missing. This keeps M6 free to replay original frames or build editable events
from decoded payloads when schemas are available.

`direction` is currently one of:

- `upstream`: backend/upstream bytes forwarded through Ditto;
- `local`: bytes originating locally, including client -> Ditto live-forward
  frames in mixed mode and Ditto -> client local dispatches after adapter
  wrapping.

A recording captures every channel in live or mixed mode (and the legacy
`record` mode). Mock channels have no real traffic and are not recorded.

M5 records four frame sources:

- upstream -> Ditto live frames, with `direction: "upstream"`;
- client -> Ditto frames forwarded to a live upstream in mixed mode, with
  `direction: "local"`;
- Ditto -> client local injections from manual dispatch, templates, or
  sequences in mixed mode, recorded after adapter wrapping with
  `direction: "local"`;
- Ditto -> client live-forwarded frames, represented by the upstream source
  above so the original upstream bytes stay intact.

`dropped` counts frames rejected by a configured `rate_cap_hz`.
`queue_dropped` counts frames lost because the recorder queue stayed full after
the brief backpressure window.

## Turning a recording into a timeline

**Make timeline**, on a stopped recording, saves the real backend's events
as a timeline (`POST /__ditto__/api/recordings/{id}/timeline`), so the same
traffic can be played again without the backend:

- every channel's `direction: "upstream"` frames with a decoded payload
  become inline steps, in time order, each waiting the recorded gap since
  the previous one;
- the app's and Ditto's own frames (`local`), control frames (acks,
  keep-alives) and frames that could not be decoded are left out, and the
  response counts them in `skipped`;
- a timeline keeps at most 500 steps; `truncated` says when it was cut.

The timeline is named after the recording with " (recorded)" and opens in
the Timelines tab.
