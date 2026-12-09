package socket

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"ditto/internal/adapter"
	"ditto/internal/channelmode"
	"ditto/internal/eventlog"
	"ditto/internal/recording"
	"ditto/internal/schema"
)

func TestSubscriptionRegistryTracksClientsByChannel(t *testing.T) {
	registry := newSubscriptionRegistry()

	registry.Subscribe("/scores", "client-b")
	registry.Subscribe("/scores", "client-a")
	registry.Subscribe("/chat", "client-c")

	got := registry.Clients("/scores")
	want := []string{"client-a", "client-b"}
	if len(got) != len(want) {
		t.Fatalf("Clients(/scores) len = %d, want %d (%v)", len(got), len(want), got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("Clients(/scores)[%d] = %q, want %q", i, got[i], want[i])
		}
	}

	registry.Unsubscribe("/scores", "client-a")
	got = registry.Clients("/scores")
	if len(got) != 1 || got[0] != "client-b" {
		t.Fatalf("after unsubscribe Clients(/scores) = %v, want [client-b]", got)
	}

	registry.RemoveClient("client-b")
	if got := registry.Clients("/scores"); len(got) != 0 {
		t.Fatalf("after RemoveClient Clients(/scores) = %v, want empty", got)
	}
}

func TestRelayAdapterAcksConnectionWithoutInit(t *testing.T) {
	hub := NewHub(Config{Bus: eventlog.NewBus(nil)})
	server := httptest.NewServer(http.HandlerFunc(hub.ServeHTTP))
	defer server.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http")+"/?adapter=relay", nil)
	if err != nil {
		t.Fatalf("websocket.Dial() error = %v", err)
	}
	defer conn.Close(websocket.StatusNormalClosure, "")

	_, greeting, err := conn.Read(ctx)
	if err != nil {
		t.Fatalf("connection ack read error = %v", err)
	}
	if string(greeting) != `{"type":"connection_ack"}` {
		t.Fatalf("greeting = %s, want connection_ack", greeting)
	}

	if err := conn.Write(ctx, websocket.MessageText, []byte(`{"type":"subscribe","id":"/scores","channel":"/scores","authorization":{"Authorization":"Basic token"}}`)); err != nil {
		t.Fatalf("subscribe write error = %v", err)
	}
	_, ack, err := conn.Read(ctx)
	if err != nil {
		t.Fatalf("subscribe ack read error = %v", err)
	}
	if !strings.Contains(string(ack), `"type":"subscribe_success"`) || !strings.Contains(string(ack), `"channel":"/scores"`) {
		t.Fatalf("subscribe ack = %s, want subscribe_success with channel", ack)
	}

	for i := 0; i < 20; i++ {
		if clients := hub.registry.Clients("/scores"); len(clients) == 1 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}

	if result := hub.dispatchJSON("/scores", json.RawMessage(`{"score":7}`), "", ""); result.Delivered != 1 {
		t.Fatalf("Dispatch() delivered %d clients, want 1", result.Delivered)
	}

	_, data, err := conn.Read(ctx)
	if err != nil {
		t.Fatalf("dispatch read error = %v", err)
	}
	if !strings.Contains(string(data), `"type":"data"`) || !strings.Contains(string(data), `"channel":"/scores"`) {
		t.Fatalf("dispatch frame = %s", data)
	}
}

func TestSocketHubDispatchesToRawSubscriber(t *testing.T) {
	hub := NewHub(Config{Bus: eventlog.NewBus(nil)})
	mux := http.NewServeMux()
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if IsUpgrade(r) {
			hub.ServeHTTP(w, r)
			return
		}
		http.NotFound(w, r)
	})
	server := httptest.NewServer(mux)
	defer server.Close()

	wsURL := "ws" + strings.TrimPrefix(server.URL, "http") + "/?adapter=raw"
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	conn, _, err := websocket.Dial(ctx, wsURL, nil)
	if err != nil {
		t.Fatalf("websocket.Dial() error = %v", err)
	}
	defer conn.Close(websocket.StatusNormalClosure, "")

	if err := conn.Write(ctx, websocket.MessageText, []byte(`{"type":"subscribe","channel":"/scores"}`)); err != nil {
		t.Fatalf("subscribe write error = %v", err)
	}
	_, ack, err := conn.Read(ctx)
	if err != nil {
		t.Fatalf("subscribe ack read error = %v", err)
	}
	if !strings.Contains(string(ack), "subscribe_ack") {
		t.Fatalf("subscribe ack = %s, want subscribe_ack", ack)
	}

	for i := 0; i < 20; i++ {
		if clients := hub.registry.Clients("/scores"); len(clients) == 1 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}

	result := hub.dispatchJSON("/scores", json.RawMessage(`{"score":7}`), "", "")
	if result.Delivered != 1 {
		t.Fatalf("Dispatch() delivered %d clients, want 1", result.Delivered)
	}

	_, data, err := conn.Read(ctx)
	if err != nil {
		t.Fatalf("dispatch read error = %v", err)
	}
	if string(data) != `{"score":7}` {
		t.Fatalf("dispatch payload = %s, want {\"score\":7}", data)
	}
}

func TestSocketHubDispatchDuringDisconnectDoesNotPanic(t *testing.T) {
	hub := NewHub(Config{Bus: eventlog.NewBus(nil)})
	mux := http.NewServeMux()
	mux.HandleFunc("/", hub.ServeHTTP)
	server := httptest.NewServer(mux)
	defer server.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http")+"/?adapter=raw", nil)
	if err != nil {
		t.Fatalf("websocket.Dial() error = %v", err)
	}
	if err := conn.Write(ctx, websocket.MessageText, []byte(`{"type":"subscribe","channel":"/scores"}`)); err != nil {
		t.Fatalf("subscribe write error = %v", err)
	}
	if _, _, err := conn.Read(ctx); err != nil {
		t.Fatalf("subscribe ack read error = %v", err)
	}

	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := 0; i < 200; i++ {
			hub.dispatchJSON("/scores", json.RawMessage(`{"score":7}`), "", "")
		}
	}()

	_ = conn.Close(websocket.StatusNormalClosure, "")
	wg.Wait()
}

func TestSocketHubDispatchAdapterFilter(t *testing.T) {
	hub := NewHub(Config{Bus: eventlog.NewBus(nil)})
	rawClient := &Client{
		id:            "raw-1",
		adapter:       "raw",
		protocol:      adapter.Raw{},
		control:       make(chan adapter.Message, 1),
		send:          make(chan adapter.Message, 1),
		done:          make(chan struct{}),
		subscriptions: map[string]subscription{"raw-sub": {channel: "/scores"}},
	}
	appSyncClient := &Client{
		id:            "appsync-1",
		adapter:       "appsync",
		protocol:      adapter.AppSync{},
		control:       make(chan adapter.Message, 1),
		send:          make(chan adapter.Message, 1),
		done:          make(chan struct{}),
		subscriptions: map[string]subscription{"appsync-sub": {channel: "/scores"}},
	}
	hub.addClient(rawClient)
	hub.addClient(appSyncClient)
	hub.registry.Subscribe("/scores", rawClient.id)
	hub.registry.Subscribe("/scores", appSyncClient.id)

	result := hub.dispatchJSON("/scores", json.RawMessage(`{"score":7}`), "appsync", "")
	if result.Delivered != 1 {
		t.Fatalf("Dispatch() delivered %d clients, want 1", result.Delivered)
	}
	if len(rawClient.send) != 0 {
		t.Fatalf("raw client received a frame despite appsync filter")
	}
	select {
	case msg := <-appSyncClient.send:
		if !strings.Contains(string(msg.Data), `"id":"appsync-sub"`) {
			t.Fatalf("appsync frame = %s, want subscription id", msg.Data)
		}
	default:
		t.Fatalf("appsync client did not receive a frame")
	}
}

func addRawTestSubscriber(hub *Hub, channel string) *Client {
	client := &Client{
		id:            "raw-1",
		adapter:       "raw",
		protocol:      adapter.Raw{},
		control:       make(chan adapter.Message, 1),
		send:          make(chan adapter.Message, 8),
		done:          make(chan struct{}),
		subscriptions: map[string]subscription{"sub-1": {channel: channel}},
	}
	hub.addClient(client)
	hub.registry.Subscribe(channel, client.id)
	return client
}

func TestDispatchLogBodyIncludesDecodedPayload(t *testing.T) {
	bus := eventlog.NewBus(nil)
	events := bus.Subscribe()
	defer bus.Unsubscribe(events)
	hub := NewHub(Config{Bus: bus})
	addRawTestSubscriber(hub, "/log")

	hub.dispatchJSON("/log", json.RawMessage(`{"score":7}`), "", "")

	event := waitForSocketMethod(t, events, "DISPATCH", "/log", time.Second)
	var body DispatchLogBody
	if err := json.Unmarshal([]byte(event.ResponseBody), &body); err != nil {
		t.Fatalf("response body invalid JSON: %v", err)
	}
	if body.Delivered != 1 || body.Dropped != 0 || body.Errors != 0 {
		t.Fatalf("body counters = %#v", body)
	}
	var payload map[string]int
	if err := json.Unmarshal(body.Payload, &payload); err != nil {
		t.Fatalf("payload invalid JSON: %v", err)
	}
	if payload["score"] != 7 {
		t.Fatalf("payload = %#v, want score 7", payload)
	}
}

func TestDispatchLogBodyTruncatesLargePayloads(t *testing.T) {
	bus := eventlog.NewBus(nil)
	events := bus.Subscribe()
	defer bus.Unsubscribe(events)
	hub := NewHub(Config{Bus: bus})
	addRawTestSubscriber(hub, "/large")

	large := json.RawMessage(`{"data":"` + strings.Repeat("x", dispatchPayloadMaxBytes+128) + `"}`)
	hub.dispatchJSON("/large", large, "", "")

	event := waitForSocketMethod(t, events, "DISPATCH", "/large", time.Second)
	var body DispatchLogBody
	if err := json.Unmarshal([]byte(event.ResponseBody), &body); err != nil {
		t.Fatalf("response body invalid JSON: %v", err)
	}
	if !body.Truncated {
		t.Fatalf("body.Truncated = false, want true")
	}
	var payload string
	if err := json.Unmarshal(body.Payload, &payload); err != nil {
		t.Fatalf("truncated payload should be JSON string: %v (%s)", err, body.Payload)
	}
	if len(payload) != dispatchPayloadMaxBytes {
		t.Fatalf("truncated payload len = %d, want %d", len(payload), dispatchPayloadMaxBytes)
	}
}

func TestDispatchLogBodyTruncatesUTF8PayloadsAsValidJSONString(t *testing.T) {
	result := Result{Delivered: 1}
	payload := json.RawMessage(`{"data":"` + strings.Repeat("ñ", dispatchPayloadMaxBytes) + `"}`)
	bodyText := buildDispatchLogBody(result, &adapter.Decoded{PayloadJSON: payload}, "")
	var body DispatchLogBody
	if err := json.Unmarshal([]byte(bodyText), &body); err != nil {
		t.Fatalf("body invalid JSON: %v", err)
	}
	if !body.Truncated {
		t.Fatalf("body.Truncated = false, want true")
	}
	var truncated string
	if err := json.Unmarshal(body.Payload, &truncated); err != nil {
		t.Fatalf("truncated payload should remain valid JSON string: %v", err)
	}
	if truncated == "" {
		t.Fatalf("truncated payload is empty")
	}
}

func TestDispatchLogIncludesDecodedPayloadWithoutSSESubscribers(t *testing.T) {
	var out bytes.Buffer
	hub := NewHub(Config{Bus: eventlog.NewBus(eventlog.NewPrinter(&out, true))})
	addRawTestSubscriber(hub, "/decoded")

	hub.dispatchJSON("/decoded", json.RawMessage(`{"score":7}`), "", "")
	output := out.String()
	var event eventlog.Event
	for _, line := range strings.Split(strings.TrimSpace(output), "\n") {
		if line == "" {
			continue
		}
		var candidate eventlog.Event
		if err := json.Unmarshal([]byte(line), &candidate); err == nil && candidate.Type == "SOCKET" && candidate.Method == "DISPATCH" && candidate.Path == "/decoded" {
			event = candidate
		}
	}
	if event.ResponseBody == "" {
		t.Fatalf("missing /decoded log event in %q", output)
	}
	var body DispatchLogBody
	if err := json.Unmarshal([]byte(event.ResponseBody), &body); err != nil {
		t.Fatalf("response body invalid JSON: %v", err)
	}
	if len(body.Payload) == 0 {
		t.Fatalf("body = %#v, want decoded payload even without SSE subscribers", body)
	}
	var payload map[string]int
	if err := json.Unmarshal(body.Payload, &payload); err != nil {
		t.Fatalf("payload invalid JSON: %v", err)
	}
	if payload["score"] != 7 {
		t.Fatalf("payload = %#v, want score 7", payload)
	}
}

func TestSocketOriginPolicy(t *testing.T) {
	cases := []struct {
		name       string
		origin     string
		host       string
		remoteAddr string
		want       bool
	}{
		{
			name:       "localhost cross port allowed on loopback",
			origin:     "http://localhost:3000",
			host:       "localhost:8888",
			remoteAddr: "127.0.0.1:55555",
			want:       true,
		},
		{
			name:       "wails localhost allowed on loopback",
			origin:     "wails://wails.localhost",
			host:       "localhost:8888",
			remoteAddr: "127.0.0.1:55555",
			want:       true,
		},
		{
			name:       "LAN cross port rejected",
			origin:     "http://192.168.1.10:3000",
			host:       "192.168.1.10:8888",
			remoteAddr: "192.168.1.20:55555",
			want:       false,
		},
		{
			name:       "LAN same origin allowed",
			origin:     "http://192.168.1.10:8888",
			host:       "192.168.1.10:8888",
			remoteAddr: "192.168.1.20:55555",
			want:       true,
		},
		{
			name:       "empty origin rejected from LAN",
			host:       "192.168.1.10:8888",
			remoteAddr: "192.168.1.20:55555",
			want:       false,
		},
		{
			name:       "empty origin allowed from loopback",
			host:       "localhost:8888",
			remoteAddr: "127.0.0.1:55555",
			want:       true,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/__ditto__/api/socket/clients", nil)
			req.Host = tc.host
			req.RemoteAddr = tc.remoteAddr
			if tc.origin != "" {
				req.Header.Set("Origin", tc.origin)
			}
			if got := OriginAllowed(req); got != tc.want {
				t.Fatalf("OriginAllowed() = %v, want %v", got, tc.want)
			}
		})
	}
}

func TestAppOriginAllowsNativeClientsFromTheLAN(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/__ditto__/socket", nil)
	req.Host = "192.168.1.10:8888"
	req.RemoteAddr = "192.168.1.20:55555"
	if !AppOriginAllowed(req) {
		t.Fatal("a LAN client with no Origin was rejected")
	}
	req.Header.Set("Origin", "https://evil.example")
	if AppOriginAllowed(req) {
		t.Fatal("a cross-site browser origin was allowed")
	}
}

func TestSocketHubRejectsForbiddenOriginHandshake(t *testing.T) {
	hub := NewHub(Config{Bus: eventlog.NewBus(nil)})
	server := httptest.NewServer(http.HandlerFunc(hub.ServeHTTP))
	defer server.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	_, resp, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http")+"/?adapter=raw", &websocket.DialOptions{
		HTTPHeader: http.Header{"Origin": []string{"https://evil.example"}},
	})
	if err == nil {
		t.Fatalf("websocket.Dial() succeeded, want forbidden origin failure")
	}
	if resp == nil || resp.StatusCode != http.StatusForbidden {
		status := 0
		if resp != nil {
			status = resp.StatusCode
		}
		t.Fatalf("handshake status = %d, want %d", status, http.StatusForbidden)
	}
}

func TestSocketHubAllowsLocalhostCrossPortHandshake(t *testing.T) {
	hub := NewHub(Config{Bus: eventlog.NewBus(nil)})
	server := httptest.NewServer(http.HandlerFunc(hub.ServeHTTP))
	defer server.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http")+"/?adapter=raw", &websocket.DialOptions{
		HTTPHeader: http.Header{"Origin": []string{"http://localhost:3000"}},
	})
	if err != nil {
		t.Fatalf("websocket.Dial() error = %v", err)
	}
	defer conn.Close(websocket.StatusNormalClosure, "")
}

func TestShouldProxyWebSocket(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/events?__ditto_ws=live", nil)
	if !WantsProxy(req) {
		t.Fatalf("WantsProxy(query live) = false, want true")
	}
	req = httptest.NewRequest(http.MethodGet, "/events", nil)
	req.Header.Set("X-Ditto-WS-Mode", "proxy")
	if !WantsProxy(req) {
		t.Fatalf("WantsProxy(header proxy) = false, want true")
	}
	req = httptest.NewRequest(http.MethodGet, "/events", nil)
	if WantsProxy(req) {
		t.Fatalf("WantsProxy(default) = true, want false")
	}
}

func TestSocketHubSubscribeMissingChannelSendsError(t *testing.T) {
	hub := NewHub(Config{Bus: eventlog.NewBus(nil)})
	server := httptest.NewServer(http.HandlerFunc(hub.ServeHTTP))
	defer server.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http")+"/?adapter=raw", nil)
	if err != nil {
		t.Fatalf("websocket.Dial() error = %v", err)
	}
	defer conn.Close(websocket.StatusNormalClosure, "")

	if err := conn.Write(ctx, websocket.MessageText, []byte(`{"type":"subscribe","id":"sub-1"}`)); err != nil {
		t.Fatalf("subscribe write error = %v", err)
	}
	_, data, err := conn.Read(ctx)
	if err != nil {
		t.Fatalf("error read = %v", err)
	}
	if !strings.Contains(string(data), `"type":"error"`) || !strings.Contains(string(data), "subscribe message missing channel") {
		t.Fatalf("missing channel response = %s, want error payload", data)
	}
}

func TestEnqueueControlPublishesErrorWhenClientClosed(t *testing.T) {
	bus := eventlog.NewBus(nil)
	hub := NewHub(Config{Bus: bus})
	events := bus.Subscribe()
	defer bus.Unsubscribe(events)

	client := &Client{
		id:            "raw-1",
		adapter:       "raw",
		protocol:      adapter.Raw{},
		control:       make(chan adapter.Message, 1),
		send:          make(chan adapter.Message, 1),
		done:          make(chan struct{}),
		subscriptions: map[string]subscription{},
	}
	client.close()

	hub.enqueueControl(client, adapter.ServerMessage{Type: "subscribe_ack", Channel: "/scores"})

	select {
	case event := <-events:
		if event.Type != "SOCKET" || event.Method != "ERROR" {
			t.Fatalf("event = %#v, want SOCKET ERROR", event)
		}
	case <-time.After(time.Second):
		t.Fatalf("timed out waiting for enqueueControl error event")
	}
}

func TestSocketClientEnqueueRejectsEmptyMessageKind(t *testing.T) {
	client := &Client{
		send: make(chan adapter.Message, 1),
		done: make(chan struct{}),
	}
	if client.enqueue(adapter.Message{Data: []byte(`{}`)}, 0) {
		t.Fatalf("enqueue() accepted empty websocket message type")
	}
}

func TestSocketClientEnqueueRejectsAfterClose(t *testing.T) {
	client := &Client{
		send: make(chan adapter.Message, 1),
		done: make(chan struct{}),
	}
	client.close()

	if client.enqueue(textMessage([]byte(`{"ok":true}`)), 0) {
		t.Fatalf("enqueue() accepted message after close")
	}
	if len(client.send) != 0 {
		t.Fatalf("enqueue() buffered a message after close")
	}
}

func TestSocketClientDropCounterInSnapshot(t *testing.T) {
	hub := NewHub(Config{Bus: eventlog.NewBus(nil)})
	client := &Client{
		id:            "raw-1",
		adapter:       "raw",
		protocol:      adapter.Raw{},
		send:          make(chan adapter.Message, 1),
		done:          make(chan struct{}),
		connected:     time.Now(),
		subscriptions: map[string]subscription{},
	}
	hub.addClient(client)
	client.send <- textMessage([]byte(`{"queued":true}`))
	if client.enqueue(textMessage([]byte(`{"dropped":true}`)), 0) {
		t.Fatalf("enqueue() succeeded with full send queue")
	}
	snap := hub.Snapshot()
	if len(snap) != 1 || snap[0].DroppedToClient != 1 {
		t.Fatalf("snapshot = %#v, want one dropped_to_client", snap)
	}
}

func TestEnqueueControlUsesControlChannelWhenDataFull(t *testing.T) {
	hub := NewHub(Config{Bus: eventlog.NewBus(nil)})
	client := &Client{
		id:            "raw-1",
		adapter:       "raw",
		protocol:      adapter.Raw{},
		control:       make(chan adapter.Message, 1),
		send:          make(chan adapter.Message, 1),
		done:          make(chan struct{}),
		subscriptions: map[string]subscription{},
	}
	client.send <- textMessage([]byte(`{"data":true}`))

	hub.enqueueControl(client, adapter.ServerMessage{Type: "subscribe_ack", Channel: "/scores"})

	if len(client.control) != 1 {
		t.Fatalf("control channel len = %d, want 1", len(client.control))
	}
	if len(client.send) != 1 {
		t.Fatalf("data channel len = %d, want unchanged full buffer", len(client.send))
	}
}

func TestDispatchEncodesPayloadOncePerAdapter(t *testing.T) {
	hub := NewHub(Config{Bus: eventlog.NewBus(nil)})
	protocol := &countingAdapter{}
	clientA := &Client{
		id:            "client-a",
		adapter:       "counting",
		protocol:      protocol,
		control:       make(chan adapter.Message, 1),
		send:          make(chan adapter.Message, 1),
		done:          make(chan struct{}),
		subscriptions: map[string]subscription{"sub-a": {channel: "/scores"}},
	}
	clientB := &Client{
		id:            "client-b",
		adapter:       "counting",
		protocol:      protocol,
		control:       make(chan adapter.Message, 1),
		send:          make(chan adapter.Message, 1),
		done:          make(chan struct{}),
		subscriptions: map[string]subscription{"sub-b": {channel: "/scores"}},
	}
	hub.addClient(clientA)
	hub.addClient(clientB)
	hub.registry.Subscribe("/scores", clientA.id)
	hub.registry.Subscribe("/scores", clientB.id)

	result := hub.dispatchJSON("/scores", json.RawMessage(`{"score":7}`), "", "")
	if result.Delivered != 2 {
		t.Fatalf("Dispatch() delivered %d clients, want 2", result.Delivered)
	}
	if protocol.encodePayloadCalls != 1 {
		t.Fatalf("EncodePayload called %d times, want 1", protocol.encodePayloadCalls)
	}
}

type countingAdapter struct {
	encodePayloadCalls int
}

func (a *countingAdapter) ParseClientMessage(b []byte) (adapter.ClientMessage, error) {
	return adapter.ClientMessage{}, nil
}

func (a *countingAdapter) EncodePayload(payload json.RawMessage) (adapter.Payload, error) {
	a.encodePayloadCalls++
	return adapter.Payload{Data: append([]byte(nil), payload...), Kind: websocket.MessageText}, nil
}

func (a *countingAdapter) WrapData(payload adapter.Payload, subID, channel string) (adapter.Message, error) {
	return textMessage([]byte(fmt.Sprintf(`{"id":%q,"data":%s}`, subID, payload.Data))), nil
}

func (a *countingAdapter) EncodeServerMessage(msg adapter.ServerMessage) (adapter.Message, error) {
	return textMessage([]byte(`{}`)), nil
}

func (a *countingAdapter) Heartbeat() (adapter.Message, time.Duration) {
	return adapter.Message{}, 0
}

func (a *countingAdapter) Subprotocols() []string {
	return nil
}

func TestBundledDrafteaProfileDispatchesStringifiedRealtimeEnvelope(t *testing.T) {
	adapters := &adapter.Registry{}
	if err := adapters.Load(t.TempDir()); err != nil {
		t.Fatalf("Load() error = %v", err)
	}
	protocol, err := adapters.Protocol("appsync-draftea")
	if err != nil {
		t.Fatalf("Protocol(appsync-draftea) error = %v", err)
	}
	hub := NewHub(Config{Bus: eventlog.NewBus(nil), Schemas: &schema.Registry{}, Adapters: adapters})
	client := &Client{
		id:            "appsync-draftea-1",
		adapter:       "appsync-draftea",
		protocol:      protocol,
		control:       make(chan adapter.Message, 1),
		send:          make(chan adapter.Message, 1),
		done:          make(chan struct{}),
		subscriptions: map[string]subscription{"sub-1": {channel: "/test"}},
	}
	hub.addClient(client)
	hub.registry.Subscribe("/test", client.id)

	encodedPayload := adapter.Payload{
		Data:     []byte{1, 2, 3},
		Kind:     websocket.MessageBinary,
		TypeName: "appsync.recovery.Recovery",
	}
	result, err := hub.Dispatch(Dispatch{
		Channel:  "/test",
		Adapter:  "appsync-draftea",
		TypeName: "appsync.recovery.Recovery",
		Payload:  json.RawMessage(`{"recoveryId":"r1"}`),
		Encoded:  &encodedPayload,
	})
	if err != nil {
		t.Fatalf("Dispatch() error = %v", err)
	}
	if result.Delivered != 1 {
		t.Fatalf("delivered = %d, want 1; errors=%v", result.Delivered, result.Errors)
	}

	select {
	case msg := <-client.send:
		env, inner := decodeProfileEnvelope(t, msg.Data)
		if env.ID != "sub-1" || env.Type != "data" {
			t.Fatalf("outer = %#v, want Draftea data envelope", env)
		}
		if inner.T != "recovery" || inner.E != base64.StdEncoding.EncodeToString(encodedPayload.Data) {
			t.Fatalf("inner = %#v, want recovery base64 envelope", inner)
		}
	default:
		t.Fatalf("client did not receive dispatch frame")
	}
}

func TestBundledRelayProfileDispatchesRelayEnvelope(t *testing.T) {
	adapters := &adapter.Registry{}
	if err := adapters.Load(t.TempDir()); err != nil {
		t.Fatalf("Load() error = %v", err)
	}
	protocol, err := adapters.Protocol("relay-draftea")
	if err != nil {
		t.Fatalf("Protocol(relay-draftea) error = %v", err)
	}
	if !adapter.GreetsOnConnect(protocol) {
		t.Fatalf("relay-draftea does not greet on connect")
	}
	if len(protocol.Subprotocols()) != 0 {
		t.Fatalf("Subprotocols() = %v, want none", protocol.Subprotocols())
	}

	hub := NewHub(Config{Bus: eventlog.NewBus(nil), Schemas: &schema.Registry{}, Adapters: adapters})
	client := &Client{
		id:            "relay-draftea-1",
		adapter:       "relay-draftea",
		protocol:      protocol,
		control:       make(chan adapter.Message, 1),
		send:          make(chan adapter.Message, 1),
		done:          make(chan struct{}),
		subscriptions: map[string]subscription{"/osb/sport/league/*": {channel: "/osb/sport/league/*"}},
	}
	hub.addClient(client)
	hub.registry.Subscribe("/osb/sport/league/*", client.id)

	encodedPayload := adapter.Payload{
		Data:     []byte{1, 2, 3},
		Kind:     websocket.MessageBinary,
		TypeName: "appsync.betinfo.BetEventDto",
	}
	result, err := hub.Dispatch(Dispatch{
		Channel:  "/osb/sport/league/*",
		Adapter:  "relay-draftea",
		TypeName: "appsync.betinfo.BetEventDto",
		Payload:  json.RawMessage(`{"id":"bet-1"}`),
		Encoded:  &encodedPayload,
	})
	if err != nil {
		t.Fatalf("Dispatch() error = %v", err)
	}
	if result.Delivered != 1 {
		t.Fatalf("delivered = %d, want 1; errors=%v", result.Delivered, result.Errors)
	}

	select {
	case msg := <-client.send:
		var env struct {
			Type    string `json:"type"`
			Channel string `json:"channel"`
			Event   string `json:"event"`
		}
		if err := json.Unmarshal(msg.Data, &env); err != nil {
			t.Fatalf("outer JSON error: %v; data=%s", err, msg.Data)
		}
		if env.Type != "data" || env.Channel != "/osb/sport/league/*" {
			t.Fatalf("outer = %#v, want relay data envelope", env)
		}
		var inner struct {
			T string `json:"t"`
			E string `json:"e"`
		}
		if err := json.Unmarshal([]byte(env.Event), &inner); err != nil {
			t.Fatalf("inner JSON error: %v; event=%s", err, env.Event)
		}
		if inner.T != "betInfo" || inner.E != base64.StdEncoding.EncodeToString(encodedPayload.Data) {
			t.Fatalf("inner = %#v, want betInfo base64 envelope", inner)
		}
	default:
		t.Fatalf("client did not receive dispatch frame")
	}
}

func TestHubDispatchSuppressedByMode(t *testing.T) {
	reg, err := channelmode.NewRegistry(t.TempDir(), nil, nil)
	if err != nil {
		t.Fatalf("channelmode.NewRegistry() error = %v", err)
	}
	hub := NewHub(Config{Bus: eventlog.NewBus(nil), Modes: reg})
	for _, mode := range []channelmode.Mode{channelmode.Live, channelmode.Record} {
		if err := reg.Set(channelmode.Config{Channel: "/blocked", Mode: mode}); err != nil {
			t.Fatalf("Set(%s) error = %v", mode, err)
		}
		result, err := hub.Dispatch(Dispatch{
			Channel: "/blocked",
			Payload: json.RawMessage(`{"ok":true}`),
		})
		if err != nil {
			t.Fatalf("Dispatch(%s) fatal error = %v", mode, err)
		}
		if len(result.Errors) != 1 {
			t.Fatalf("Dispatch(%s) errors = %#v, want suppression", mode, result.Errors)
		}
	}
	for _, mode := range []channelmode.Mode{channelmode.Mock, channelmode.Mixed} {
		if err := reg.Set(channelmode.Config{Channel: "/allowed", Mode: mode}); err != nil {
			t.Fatalf("Set(%s) error = %v", mode, err)
		}
		result, err := hub.Dispatch(Dispatch{
			Channel: "/allowed",
			Payload: json.RawMessage(`{"ok":true}`),
		})
		if err != nil {
			t.Fatalf("Dispatch(%s) error = %v", mode, err)
		}
		if len(result.Errors) != 0 {
			t.Fatalf("Dispatch(%s) errors = %#v, want none", mode, result.Errors)
		}
	}
}

func TestRecordingBurstKeepsAllFramesAndCoalescesLog(t *testing.T) {
	bus := eventlog.NewBus(nil)
	events := bus.Subscribe()
	defer bus.Unsubscribe(events)
	modes, err := channelmode.NewRegistry(t.TempDir(), bus, nil)
	if err != nil {
		t.Fatalf("channelmode.NewRegistry() error = %v", err)
	}
	if err := modes.Set(channelmode.Config{Channel: "/burst-record", Mode: channelmode.Record}); err != nil {
		t.Fatalf("Set() error = %v", err)
	}
	rec, err := recording.NewRecorder(recording.Config{Dir: t.TempDir(), Modes: modes, Bus: bus})
	if err != nil {
		t.Fatalf("recording.NewRecorder() error = %v", err)
	}
	hub := NewHub(Config{Bus: bus, Modes: modes, Recorder: rec})
	manifest, err := rec.Start("Burst Recording", "")
	if err != nil {
		t.Fatalf("Start() error = %v", err)
	}
	for i := 0; i < 200; i++ {
		hub.forwardFromUpstream("/burst-record", websocket.MessageText, []byte(`{"n":1}`))
	}
	if got := waitForBurstSummary(t, events, "/burst-record"); got != 200 {
		t.Fatalf("burst total_frames = %d, want 200", got)
	}
	if _, err := rec.Stop(manifest.ID); err != nil {
		t.Fatalf("Stop() error = %v", err)
	}
	frames, err := rec.Frames(manifest.ID, "/burst-record", 0, 500)
	if err != nil {
		t.Fatalf("Frames() error = %v", err)
	}
	if len(frames) != 200 {
		t.Fatalf("frames len = %d, want 200", len(frames))
	}
}

func TestSocketFrameDecodeKeepsWireErrorsSeparateFromTransportErrors(t *testing.T) {
	root := t.TempDir()
	writeProto(t, filepath.Join(root, "events"), "event.proto", `syntax = "proto3"; package ditto.frame; message Event { string message = 1; }`)
	schemas, err := schema.NewRegistry(root)
	if err != nil {
		t.Fatal(err)
	}
	data, err := schemas.Encode("ditto.frame.Event", json.RawMessage(`{"message":"hello"}`))
	if err != nil {
		t.Fatal(err)
	}
	encoded := adapter.ProtobufPayload("ditto.frame.Event", data)
	envelope, err := json.Marshal(map[string]any{"type": "data", "payload": map[string]any{"data": map[string]any{
		"base64": base64.StdEncoding.EncodeToString(encoded.Data), "content_type": encoded.ContentType, "type_name": encoded.TypeName,
	}}})
	if err != nil {
		t.Fatal(err)
	}

	bus := eventlog.NewBus(nil)
	hub := NewHub(Config{Bus: bus})
	hub.schemas = schemas
	hub.logSocketFrame(eventlog.Event{Status: 200, Adapter: "appsync"}, envelope, websocket.MessageText, encoded.TypeName)
	detail, ok := bus.Detail(bus.Summaries()[0].ID)
	if !ok {
		t.Fatal("text frame was not retained")
	}
	if detail.Error != "" || detail.DecodeError != "" || !strings.Contains(detail.DecodedPayload, `"message":"hello"`) {
		t.Fatalf("text envelope log = %#v, want decoded JSON without errors", detail)
	}

	bus = eventlog.NewBus(nil)
	hub = NewHub(Config{Bus: bus})
	hub.logSocketFrame(eventlog.Event{Status: 200, DeliveryState: "written"}, []byte{0xff, 0x01}, websocket.MessageBinary, "")
	detail, ok = bus.Detail(bus.Summaries()[0].ID)
	if !ok {
		t.Fatal("binary frame was not retained")
	}
	if detail.Status != 200 || detail.DeliveryState != "written" || detail.Error != "" || detail.DecodeError == "" {
		t.Fatalf("binary frame log = %#v, want successful transport plus decode limitation", detail)
	}
}

func TestMixedModeLocalDispatchIsRecorded(t *testing.T) {
	bus := eventlog.NewBus(nil)
	modes, err := channelmode.NewRegistry(t.TempDir(), bus, nil)
	if err != nil {
		t.Fatalf("channelmode.NewRegistry() error = %v", err)
	}
	if err := modes.Set(channelmode.Config{Channel: "/mixed", Mode: channelmode.Mixed}); err != nil {
		t.Fatalf("Set mixed mode: %v", err)
	}
	recDir := t.TempDir()
	rec, err := recording.NewRecorder(recording.Config{Dir: recDir, Modes: modes, Bus: bus})
	if err != nil {
		t.Fatalf("recording.NewRecorder() error = %v", err)
	}
	hub := NewHub(Config{Bus: bus, Modes: modes, Recorder: rec})
	client := &Client{
		id:            "raw-1",
		adapter:       "raw",
		protocol:      adapter.Raw{},
		send:          make(chan adapter.Message, 4),
		done:          make(chan struct{}),
		connected:     time.Now(),
		subscriptions: map[string]subscription{"sub-1": {channel: "/mixed"}},
	}
	hub.addClient(client)
	hub.registry.Subscribe("/mixed", client.id)

	manifest, err := rec.Start("Mixed Local", "")
	if err != nil {
		t.Fatalf("Start() error = %v", err)
	}
	payload := json.RawMessage(`{"local":true}`)
	result, err := hub.Dispatch(Dispatch{Channel: "/mixed", Payload: payload})
	if err != nil {
		t.Fatalf("Dispatch() error = %v", err)
	}
	if result.Delivered != 1 {
		t.Fatalf("delivered = %d, want 1", result.Delivered)
	}
	if _, err := rec.Stop(manifest.ID); err != nil {
		t.Fatalf("Stop() error = %v", err)
	}

	frames, err := rec.Frames(manifest.ID, "/mixed", 0, 10)
	if err != nil {
		t.Fatalf("Frames() error = %v", err)
	}
	if len(frames) != 1 || frames[0].Direction != "local" {
		t.Fatalf("frames = %#v, want one local frame", frames)
	}
	raw, err := base64.StdEncoding.DecodeString(frames[0].RawB64)
	if err != nil {
		t.Fatalf("raw_b64 invalid: %v", err)
	}
	if string(raw) != string(payload) {
		t.Fatalf("recorded raw = %s, want wrapped payload %s", raw, payload)
	}
}

// A subscribe hook's dispatch reaches the app that just subscribed, after
// its subscribe_ack.
func TestSocketHubOnSubscribeRunsAfterTheAck(t *testing.T) {
	hub := NewHub(Config{Bus: eventlog.NewBus(nil)})
	hub.OnSubscribe(func(channel string) {
		if _, err := hub.Dispatch(Dispatch{Channel: channel, Payload: json.RawMessage(`{"snapshot":true}`)}); err != nil {
			t.Errorf("Dispatch() error = %v", err)
		}
	})
	server := httptest.NewServer(http.HandlerFunc(hub.ServeHTTP))
	defer server.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(server.URL, "http")+"/?adapter=raw", nil)
	if err != nil {
		t.Fatalf("websocket.Dial() error = %v", err)
	}
	defer conn.Close(websocket.StatusNormalClosure, "")

	if err := conn.Write(ctx, websocket.MessageText, []byte(`{"type":"subscribe","channel":"/odds/1"}`)); err != nil {
		t.Fatalf("subscribe write error = %v", err)
	}
	for _, want := range []string{"subscribe_ack", `{"snapshot":true}`} {
		_, data, err := conn.Read(ctx)
		if err != nil {
			t.Fatalf("read error = %v", err)
		}
		if !strings.Contains(string(data), want) {
			t.Fatalf("frame = %s, want %s", data, want)
		}
	}
}

// A text frame longer than the preview keeps its full bytes for the
// inspector; a short one is kept only as text.
func TestSocketFramePreviewKeepsRawBytesOnlyPastThePreview(t *testing.T) {
	_, short := socketFramePreview([]byte(`{"odds":2}`), websocket.MessageText)
	if short.RawBase64 != "" {
		t.Fatalf("short frame raw = %q, want none", short.RawBase64)
	}
	long := []byte(`"` + strings.Repeat("x", dispatchPayloadMaxBytes) + `"`)
	preview, meta := socketFramePreview(long, websocket.MessageText)
	if len(preview) != dispatchPayloadMaxBytes || meta.RawBase64 != base64.StdEncoding.EncodeToString(long) {
		t.Fatalf("long frame: preview %d bytes, raw kept = %v", len(preview), meta.RawBase64 != "")
	}
}
