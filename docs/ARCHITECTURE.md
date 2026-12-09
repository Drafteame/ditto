# Architecture

How Ditto's code is organised, and the conventions to follow when changing it: the Go backend first, then the [frontend](#frontend). For the WebSocket feature design (adapters, modes, recordings, schema packs), see [WEBSOCKET_ARCHITECTURE.md](WEBSOCKET_ARCHITECTURE.md).

## Layout

Package `main` at the repository root is deliberately thin: flags, saved settings, the startup banner, the dashboard `//go:embed` (`embed.go`), and the Wails and headless entry points. It stays at the root because Wails v2 builds the module root and `//go:embed` cannot reach a parent directory. Everything else lives under `internal/`, one package per feature:

| Package | Responsibility |
|---|---|
| `server` | Composition root. Loads every store from the data directory, wires them together, and runs the HTTP(S) listener (`Start`, `Restart`, `Shutdown`). |
| `api` | The dashboard under `/__ditto__/`: static UI, REST endpoints, SSE log stream. |
| `proxy` | The catch-all handler: matching mocks are served, everything else is proxied to the target (`Upstream`), and both are logged. |
| `httpmock` | HTTP mock model, request matching and the file-backed `Store`. |
| `socket` | WebSocket server: `Hub`, clients, subscriptions, dispatch, live bridge to an upstream, proxied tunnel, origin policy. |
| `adapter` | WebSocket wire protocols (raw, AppSync, Relay) and JSON-configured profiles; frame decoding. |
| `channelmode` | Per-channel mode (mock, live, record, mixed). |
| `recording` | Records socket traffic to disk. |
| `eventtemplate` | Reusable socket events with `{{var}}` placeholders. |
| `sequence` | Timed sequences of events and their `Player`. |
| `schema` | Protobuf schema packs loaded at runtime (dynamic descriptors). |
| `eventlog` | `Event`, the retaining `Bus` with resumable cursors, the `Coalescer`, and the `--log-format` `Printer`. |
| `capture` | Bounded capture of request and response bodies for the log. |
| `appdata` | Per-OS data directory layout and saved settings. |
| `jsonfile` | Atomic writes and filename-safe IDs for the directory-of-JSON-files stores. |
| `update`, `browser` | GitHub release check and in-place install (download, checksum, swap, relaunch); opening URLs in the system browser. |
| `golden` | Test helper: golden-file assertions with `-update`. |

## Dependencies

Dependencies point one way; there are no cycles:

```
main → server → api, proxy → socket → recording, channelmode, adapter → schema → jsonfile
                             sequence → socket, eventtemplate → adapter, schema
                                        eventlog, capture, httpmock, appdata (leaves)
```

Run `go list -f '{{.ImportPath}}: {{.Imports}}' ./internal/...` for the exact graph. When two packages would need each other, move the shared type down or have the consumer declare a small interface, rather than adding a setter.

### Load order

`server.New` loads the stores in dependency order, and the order matters: templates naming an adapter profile or protobuf type that is not loaded yet are skipped, and so are sequences whose template is missing.

```
channel modes → schemas → adapter profiles → event templates → sequences → recorder → socket hub → player
```

## Package design

- **Package by feature, not by layer.** There are no `models/`, `services/` or `repositories/` packages. Inside a package, files separate concerns instead (for example `httpmock/mock.go`, `match.go`, `store.go`).
- **Use cases are methods** on the concrete type (`Store.Create`, `Hub.Dispatch`, `Player.Play`, `Recorder.Start`). They are not `XxxUseCase` objects.
- **Interfaces only where they pay off:** `adapter.Protocol` has several implementations chosen at runtime; `sequence.Clock` lets tests use a fake; `api.Listener` breaks the cycle with `server`. Everything else is concrete. Accept interfaces and return structs.
- **Dependencies are explicit.** Constructors take them, using a `Config` struct when there are many (`socket.Config`, `recording.Config`, `sequence.PlayerConfig`). There are no setters and no package-level mutable state.
- **Names drop the package stutter:** `socket.Hub`, not `socket.SocketHub`. Every exported identifier is documented.

## Conventions

- **Errors.** Stores return sentinel errors (`httpmock.ErrNotFound`, `sequence.ErrActive`, `recording.ErrNotActive`, and so on), wrapped with `%w`. The API maps them to HTTP statuses in one place, `api.statusFor`: 404 for unknown resources, 409 for conflicts, 413 for oversized bodies, 400 otherwise. Never match on error strings.
- **HTTP.**
  - Routes use Go 1.22 method and path patterns on the API's own mux, so a wrong method gets 405 with an `Allow` header.
  - Read bodies with `readJSON`: it requires `application/json`, caps bodies at 8 MiB and handles a required versus an optional body. Answer with `writeJSON` or `writeError`.
  - Every `/__ditto__/api/` endpoint and the `/__ditto__/events` stream go through `localOnly` (`socket.OriginAllowed`): same-origin callers and local dev servers only.
- **Logging.**
  - Use `log/slog` for diagnostics, on stderr. It is JSON when `--log-format json` is set.
  - The per-request log on stdout is a separate contract, written by `eventlog.Printer`. Its format is pinned by a golden.
- **Persistence.** Write files with `jsonfile.WriteAtomic` or `jsonfile.Write` (temp file, fsync, rename). IDs that become file names must pass `jsonfile.ValidID`, or, for mocks, be a plain `.json` name.
- **Lifecycle.** Whoever starts a goroutine owns stopping it. `server.Shutdown` cancels the base context (ending SSE handlers), stops sequence players and shuts down the `http.Server`; `main` calls it on SIGINT or SIGTERM.

## Testing

- **Placement.** Tests live next to their package. White-box tests (`package x`) are fine where they need internals.
- **Goldens pin the external contracts:**
  - `internal/server/testdata/routes.golden`: status and error body for every route × method × caller.
  - `internal/eventlog/testdata/*.golden`: the `Event` JSON shape and both `--log-format` outputs.

  When a change is intended, regenerate with `go test ./internal/<pkg> -run <Test> -update` and review the diff in the PR.
- **What CI runs:** `go vet ./...`, `golangci-lint run` (config in `.golangci.yml`) and `go test -race ./...`, plus the [frontend checks](#checks).

## Frontend

The dashboard in `frontend/` is React 18, TypeScript (strict), zustand and Vite. `vite build` writes `frontend/dist`, which the Go binary embeds (`embed.go`). The desktop window loads the same dashboard from the local server with `?desktop=1`; `desktop/index.html` is only the loader page that waits for the server.

### Layout

| Path | Responsibility |
|---|---|
| `App.tsx` | Starts the initial load and the event streams, registers keyboard shortcuts, and renders the views inside `AppShell`. The views form two areas, HTTP (the request log) and Realtime (sockets, templates, sequences, recordings), each with its own sidebar. Every view stays mounted; only the active one is shown. |
| `api.ts` | Every dashboard API call goes through `request()`, which throws `ApiError` (status, message, parsed body) for non-2xx answers. |
| `stores/` | One zustand store per area (`useMockStore`, `useLogStore`, `useSocketStore`, `useSequenceStore`, …). Server data lives here; mutations call the API and then the store's own load. A store's `error` is for load failures only. |
| `actions.ts` | Plain functions for UI actions that span stores (open a log event, save it as a mock, edit a mock, close the drawer). |
| `live.ts`, `logStream.ts`, `sequenceEvents.ts` | The SSE streams, outside React: `startLiveUpdates()` connects the log and sequence streams to the stores and reloads after reconnects. |
| `components/` | `AppShell` (frame), the panels per tab, `components/sockets/` and `components/sidebar/` (one file per part), and shared pieces: `Modal`, `ConfirmDialog`, `JsonEditor`, `SearchBar`. |
| `hooks/` | `useVirtualList` (windowed lists), `useSearch`, `useNow`, `useCopy`, `useAppShortcuts`. |
| `mockDraft.ts`, `payload.ts`, `sequence.ts`, `templateVars.ts`, … | Pure logic kept out of components so it can be unit-tested. |
| `index.css`, `styles/` | `index.css` imports Tailwind and then one file per section in cascade order. New code uses semantic classes in `styles/`, not Tailwind utilities. Existing utility classes stay until their component is rewritten for another reason. |

### Conventions

- **State.** Read stores with narrow selectors inside the component that needs the value. Don't thread store data or `showToast` through props: import `showToast` from `useToastStore`.
- **Effects.** Don't set state from an effect. Derive the value, do it in the event handler, or reset a component by giving it a `key`. The React Compiler lint rules enforce this.
- **Errors.** Decide on `ApiError.status`, never on message text. Show `errorMessage(err)` in toasts.
- **Overlays.** Use `Modal`: it handles Escape (top modal only), outside clicks, the focus trap and focus restore. The app-wide Escape shortcut runs on `window` after modals and only closes the drawer.
- **Dependencies.** Fonts and other assets are bundled, so the app works offline. Don't load them from a CDN.

### Checks

```bash
cd frontend
npm run lint   # ESLint (typescript-eslint, react-hooks); there is no baseline, so any finding fails CI
npm test       # Vitest; component tests use Testing Library + jsdom (// @vitest-environment jsdom)
npm run build  # tsc -b, then vite build
```

Pure functions and stores get unit tests. Component tests are reserved for behaviour that is hard to cover otherwise, such as keyboard handling in `Modal` and `ConfirmDialog`.

## Building the desktop app locally

Use the Wails CLI at the same version as the `wails` module in `go.mod`, as CI does:

```bash
go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.1
wails build
```

Older CLIs fail with newer Go versions; for example, v2.12 with Go 1.27 fails with `internal error: package "embed" without types`.
