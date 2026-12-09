# Ditto

A lightweight local proxy that lets you mock API responses without touching your app's code.

Start Ditto, point your app at it, and configure mocks from the built-in dashboard. Matched requests get a fake response instantly. Everything else is forwarded to your real backend.

## Install

Download the latest build for your platform from the [Releases page](https://github.com/Drafteame/ditto/releases).

### macOS

Download the `.zip` for your chip:
- Apple Silicon → `darwin_arm64`
- Intel → `darwin_amd64`

Double-click to extract, then open `Ditto.app`.

**First launch only.** macOS blocks unsigned apps by default:

1. Right-click (or Control+click) on `Ditto.app` → **Open** → **Open** in the dialog.
2. If macOS still blocks it, run this in Terminal and try again:
   ```bash
   xattr -cr /path/to/Ditto.app
   ```

Subsequent launches open with a normal double-click.

### Linux

Extract the `.tar.gz` and run `./ditto`.

- **amd64** → full desktop app (requires `libgtk-3` and `libwebkit2gtk-4.0`)
- **arm64** → headless mode; opens the dashboard in your browser

### Windows

Extract the `.zip` and run `ditto.exe`. The desktop app opens automatically.

### Updating

The desktop app checks for a new release when it opens and every 6 hours. When there is one, a banner offers **Update**: Ditto downloads the release, checks it against the release's `checksums.txt`, puts it in place of the current app, and restarts on the same port. Your mocks and settings are kept.

The banner offers **Download** instead when the app cannot replace itself: the headless build, an app in a folder you cannot write to, or a macOS app run straight from Downloads (move it to Applications first). If an update fails, the current app is left as it was.

### Build from source

Requires [Go](https://go.dev/dl/) 1.26+ and Node.js 22+.

```bash
git clone https://github.com/Drafteame/ditto.git
cd ditto
cd frontend && npm install && npm run build && cd ..
go build -o ditto .
```

For the desktop app, run `wails build` with the Wails CLI at the version in `go.mod` (see [Building the desktop app locally](docs/ARCHITECTURE.md#building-the-desktop-app-locally)).

## Connecting your app

Ditto binds to `0.0.0.0`, so any device on the same network can reach it. The dashboard's **Connect** button shows these URLs, HTTP and WebSocket, with your machine's IP filled in, plus a QR code to open the dashboard on a phone.

| Where the app runs | Base URL |
|---|---|
| Android emulator | `http://10.0.2.2:8888` |
| iOS simulator | `http://localhost:8888` |
| Physical device (same Wi-Fi) | `http://<your-machine-ip>:8888` |

### Allowing HTTP in your app

Modern mobile platforms block plain HTTP by default. Add a **debug-only** exception to the app you test with Ditto; it is a one-time change per app, and release builds stay HTTPS-only.

**Android.** Create `android/app/src/debug/res/xml/network_security_config.xml`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="true">10.0.2.2</domain>
    <domain includeSubdomains="true">localhost</domain>
    <!-- Add your machine's local IP here for physical-device testing -->
  </domain-config>
</network-security-config>
```

Then reference it in `android/app/src/debug/AndroidManifest.xml`:

```xml
<application android:networkSecurityConfig="@xml/network_security_config" />
```

**iOS.** In your debug-only `Info.plist`, add:

```xml
<key>NSAppTransportSecurity</key>
<dict>
  <key>NSAllowsArbitraryLoadsForDevelopment</key>
  <true/>
</dict>
```

## Mock files

The dashboard creates and edits mocks for you; each one is a JSON file in the mocks directory, named after the request (`get_api_v1_users.json`). The file name is the mock's ID. Files can also be written by hand:

```json
{
  "method": "GET",
  "path": "/api/v1/users/*",
  "status": 200,
  "headers": { "Content-Type": "application/json" },
  "body": { "id": 1, "name": "John Doe" },
  "delay_ms": 0
}
```

| Field | Default | Description |
|---|---|---|
| `method` | — | HTTP method to match (required) |
| `path` | — | Path to match (required). `*` matches within one segment: `/users/*`, `/tickets/tkt_*` |
| `status` | `200` | Status code to return |
| `headers` | `Content-Type: application/json` | Response headers |
| `body` | — | Response body, any JSON value |
| `delay_ms` | `0` | Delay before responding |
| `match` | — | Extra conditions: `query`, `headers` (exact values) and `body` (a JSON subset the request body must contain) |
| `response_mode` | `static` | `sequence` returns `sequence.steps` in order instead of `body` |
| `sequence` | — | `steps` (each with `status`, `body`, optional `headers` and `delay_ms`; status `0` uses the mock's) and `on_end`: `loop`, `stay`, `reset` (serve `body` once, then start over) or `proxy` (forward to the target) |

When several mocks match a request, the one with the most `match` conditions wins, then the most specific path (`/users/42` over `/users/*`).

## WebSocket mocking

Ditto can also stand in for your app's WebSocket backend. The minimum to start mocking events:

1. **Point your app at Ditto.** Set its WebSocket URL to `ws://localhost:8888/__ditto__/socket` (or `wss://...` if you started Ditto with `--https`); the dashboard's **Connect** button lists it per platform. Ditto exposes `/__ditto__/ws` as an alias.
2. **Open Realtime → Sockets** in the dashboard. Connected clients and the channels they have subscribed to appear there in real time.
3. **Pick a protocol adapter.** Choose a built-in (`raw` for plain JSON, `appsync` for AWS AppSync Events, `relay` for backends that acknowledge the connection on open and key their subscribe acks by channel) or any **adapter profile** loaded from `adapter_profiles/` (e.g. `appsync-draftea` and `relay-draftea` ship as defaults for Draftea-style custom envelopes). Profiles are JSON config files that customise envelope shape and type aliases per backend with no Go code — see the [Adapter profiles section](docs/WEBSOCKET_ARCHITECTURE.md#adapter-profiles) of the architecture doc. A visual editor for profiles is planned (M9 in the roadmap).
4. **Dispatch an event.** Select a channel the client is subscribed to, write the JSON payload, and click **Dispatch**. The client receives it immediately.

Default adapter profiles are seeded once and then treated as user-owned files. To regenerate the bundled default after removing or renaming it, move custom profile JSON files aside, delete `adapter_profiles/.seeded`, and restart Ditto.

That's enough to send arbitrary events to a connected app. The features below are optional layers on top:

- **Protobuf payloads** — upload a `.proto` schema pack from Realtime → Sockets. Pick a type from the dropdown and edit JSON with schema-aware autocomplete; Ditto serializes to Protobuf at dispatch time. No codegen.
- **Reusable events** — save a composed event as a template with `{{vars}}` substitution. See [docs/EVENT_TEMPLATES.md](docs/EVENT_TEMPLATES.md).
- **Timed sequences** — chain templates into a timeline with delays and play/pause/scrub/speed transport controls. See [docs/EVENT_SEQUENCES.md](docs/EVENT_SEQUENCES.md).

### Live, record, and mixed modes

To passthrough or record traffic against a real backend, set the upstream WebSocket URL with `--live-target`. The minimum CLI to launch Ditto wired up for WebSocket work:

```bash
# HTTP backend + WS upstream
./ditto --target https://api.example.com --live-target wss://api.example.com/socket
```

The flag also works in headless mode. You can also set it from the Live Target field in the dashboard's Realtime sidebar, which saves it for later launches; an explicit flag overrides the saved value for that run (see [Flags](#flags)).

Per-channel modes are configured from Realtime → Sockets: **Fake only** (`mock`), **Real only** (`live`) and **Real + fake** (`mixed`). A recording captures the channels in Real only or Real + fake. See [docs/CHANNEL_MODES.md](docs/CHANNEL_MODES.md) and [docs/RECORDINGS.md](docs/RECORDINGS.md) for the on-disk recording format.

Full roadmap and milestone-by-milestone breakdown: see the v1.8 section in [ROADMAP.md](ROADMAP.md). Architecture, filesystem layout, and adapter profile spec: [docs/WEBSOCKET_ARCHITECTURE.md](docs/WEBSOCKET_ARCHITECTURE.md).

## Headless mode

For CI, servers, or terminal-only workflows. Runs without the desktop window but keeps the REST API available.

```bash
# Minimal: just run the proxy
./ditto --headless

# With a backend target — unmatched requests are forwarded
./ditto --headless --target https://api.example.com

# Machine-readable logs (one JSON object per request on stdout, banner on stderr)
./ditto --headless --log-format json --target https://api.example.com 2>/dev/null
```

### Flags

| Flag | Default | Description |
|------|---------|-------------|
| `--port` | `8888` | Port to listen on |
| `--target` | _(none)_ | Backend URL to forward unmatched requests to |
| `--live-target` | _(none)_ | WebSocket upstream URL for `live`/`record`/`mixed` channel modes |
| `--mocks` | _(persistent app data)_ | Directory containing mock JSON files. The default directory gets an example mock when it is empty. |
| `--headless` | `false` | Run without the desktop window (API stays available) |
| `--log-format` | `text` | Log format: `text` or `json` |
| `--https` | `false` | Serve over HTTPS using a self-signed certificate (see below) |
| `--certs` | `./certs` | Directory to store the generated TLS certificate |
| `--version` | — | Print the version and exit |

Sample JSON log line (trimmed):

```json
{"id":"log-1","timestamp":"2026-01-02T03:04:05Z","type":"MOCK","method":"GET","path":"/users","status":200,"duration_ms":0,"response_body":"...","mock_id":"get_users.json"}
```

`--port` (Settings ⚙), `--target` (HTTP sidebar) and `--live-target` (Realtime sidebar) can also be changed from the dashboard, which saves them to `config.json` for later launches. A flag passed explicitly wins over the saved value for that run and is not saved itself.

## HTTPS

The recommended setup is plain HTTP with a debug-only network config in your app. If you need HTTPS instead (app can't be modified, strict requirements, etc.), see [docs/HTTPS.md](docs/HTTPS.md).

## Development

How the code is organised, its conventions and how to update the test goldens: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

```bash
# Go: what CI runs
go vet ./...
golangci-lint run
go test -race ./...

# Frontend
cd frontend
npm run lint     # ESLint, no exceptions allowed
npm test         # Vitest
npm run dev      # Vite dev server; proxies the API to a Ditto on :8888
```

The dashboard API under `/__ditto__/api/` and the `/__ditto__/events` stream only answer same-origin callers and local dev servers (other origins get 403), and JSON request bodies need `Content-Type: application/json`.

## Roadmap

See [ROADMAP.md](ROADMAP.md).

## License

MIT
