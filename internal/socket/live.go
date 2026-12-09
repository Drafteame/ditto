package socket

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"

	"ditto/internal/adapter"
	"ditto/internal/capture"
	"ditto/internal/eventlog"
	"ditto/internal/recording"
)

// LiveTargets holds the upstream WebSocket URL that live and mixed channels
// connect to, and signals changes so live channels reconnect.
type LiveTargets struct {
	mu      sync.RWMutex
	target  string
	persist func(string) error
	changed chan struct{}
	// listeners run after every change.
	listeners []func()
}

// NewLiveTargets returns the upstream WebSocket target, initially target.
// persist, when non-nil, saves every change.
func NewLiveTargets(target string, persist func(string) error) *LiveTargets {
	return &LiveTargets{target: strings.TrimSpace(target), persist: persist, changed: make(chan struct{})}
}

// Target returns the current upstream URL, or "" when none is set.
func (m *LiveTargets) Target() string {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.target
}

// SetTarget validates and stores a ws:// or wss:// URL ("" clears it),
// persists it and wakes live channels so they reconnect.
func (m *LiveTargets) SetTarget(target string) error {
	target = strings.TrimSpace(target)
	if target != "" {
		u, err := url.Parse(target)
		if err != nil || u.Host == "" || (u.Scheme != "ws" && u.Scheme != "wss") {
			return fmt.Errorf("live target must be a ws:// or wss:// URL")
		}
	}
	m.mu.Lock()
	m.target = target
	close(m.changed)
	m.changed = make(chan struct{})
	listeners := append([]func(){}, m.listeners...)
	m.mu.Unlock()
	for _, listener := range listeners {
		listener()
	}
	if m.persist != nil {
		return m.persist(target)
	}
	return nil
}

// OnChange registers fn to run after every target change.
func (m *LiveTargets) OnChange(fn func()) {
	m.mu.Lock()
	m.listeners = append(m.listeners, fn)
	m.mu.Unlock()
}

// Snapshot returns the current target and a channel closed on its next
// change.
func (m *LiveTargets) Snapshot() (string, <-chan struct{}) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.target, m.changed
}

type liveBridge struct {
	mu      sync.Mutex
	targets *LiveTargets
	hub     *Hub
	chans   map[string]*liveChannel
}

type liveChannel struct {
	channel string
	bridge  *liveBridge
	ctx     context.Context
	cancel  context.CancelFunc
	out     chan adapter.Message

	mu      sync.RWMutex
	clients map[string]*Client
	// subs holds the subscribe frames sent on every upstream connection,
	// keyed by client and subscription ID, so a reconnect subscribes again.
	subs          map[liveSubKey]adapter.Message
	connected     bool
	connectionID  string
	currentTarget string
}

type liveSubKey struct{ clientID, subID string }

func newLiveBridge(targets *LiveTargets, hub *Hub) *liveBridge {
	return &liveBridge{targets: targets, hub: hub, chans: make(map[string]*liveChannel)}
}

// has reports whether channel already has a live upstream lifecycle.
func (b *liveBridge) has(channel string) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.chans[channel] != nil
}

// Subscribe attaches client to channel and keeps its subscribe frame, sent
// now if the upstream is connected and again on every reconnect.
func (b *liveBridge) Subscribe(channel string, client *Client, subID string, frame adapter.Message, dispatchID string) {
	ch := b.Attach(channel, client)
	if ch == nil || len(frame.Data) == 0 {
		return
	}
	if dispatchID == "" {
		dispatchID = newSocketDispatchID()
	}
	msg := adapter.Message{Kind: frame.Kind, Data: frame.Data, DispatchID: dispatchID, Channel: ch.channel,
		Source: "live-bridge", ControlType: "subscribe", Direction: "client_to_upstream",
		SubscriptionID: subID, ClientID: client.id, Adapter: client.adapter, Subprotocol: client.subprotocol}
	ch.mu.Lock()
	ch.subs[liveSubKey{client.id, subID}] = msg
	// Checked under the same lock run() takes to snapshot subs on connect,
	// so each connection gets each subscribe exactly once.
	state := ""
	if ch.connected {
		msg.Target = ch.currentTarget
		select {
		case ch.out <- msg:
			state = "queued"
		default:
			state = "dropped"
		}
	}
	ch.mu.Unlock()
	switch state {
	case "queued":
		b.hub.logClientDelivery(client, msg, "queued", nil)
	case "dropped":
		b.hub.logClientDelivery(client, msg, "dropped", fmt.Errorf("live upstream send queue full"))
	}
}

// Forget stops resending the given subscriptions of a client on reconnect.
func (b *liveBridge) Forget(channel, clientID string, subIDs ...string) {
	b.mu.Lock()
	ch := b.chans[channel]
	b.mu.Unlock()
	if ch == nil {
		return
	}
	ch.mu.Lock()
	for _, subID := range subIDs {
		delete(ch.subs, liveSubKey{clientID, subID})
	}
	ch.mu.Unlock()
}

// Attach binds a client to a bridge-owned channel lifecycle and returns the
// channel. The caller's request context is intentionally not used to cancel
// the shared upstream.
func (b *liveBridge) Attach(channel string, client *Client) *liveChannel {
	if b == nil || client == nil {
		return nil
	}
	channel = strings.TrimSpace(channel)
	if channel == "" {
		return nil
	}
	b.mu.Lock()
	ch := b.chans[channel]
	created := ch == nil
	if created {
		ctx, cancel := context.WithCancel(context.Background())
		ch = &liveChannel{
			channel: channel,
			bridge:  b,
			ctx:     ctx,
			cancel:  cancel,
			out:     make(chan adapter.Message, 128),
			clients: make(map[string]*Client),
			subs:    make(map[liveSubKey]adapter.Message),
		}
		b.chans[channel] = ch
	}
	ch.mu.Lock()
	ch.clients[client.id] = client
	ch.mu.Unlock()
	b.mu.Unlock()
	// Started only once the client is in, so the first dial uses its
	// subprotocols and headers.
	if created {
		go ch.run()
	}
	return ch
}

func (b *liveBridge) Detach(channel, clientID string) {
	b.mu.Lock()
	ch := b.chans[channel]
	if ch == nil {
		b.mu.Unlock()
		return
	}
	ch.mu.Lock()
	delete(ch.clients, clientID)
	for key := range ch.subs {
		if key.clientID == clientID {
			delete(ch.subs, key)
		}
	}
	empty := len(ch.clients) == 0
	ch.mu.Unlock()
	if empty {
		delete(b.chans, channel)
		b.mu.Unlock()
		ch.cancel()
		return
	}
	b.mu.Unlock()
}

func (b *liveBridge) DetachChannel(channel string) {
	b.mu.Lock()
	ch := b.chans[channel]
	delete(b.chans, channel)
	b.mu.Unlock()
	if ch != nil {
		ch.cancel()
	}
}

func (b *liveBridge) ForwardFromClientWithID(ctx context.Context, channel string, typ websocket.MessageType, data []byte, client *Client, dispatchID string) {
	b.mu.Lock()
	ch := b.chans[channel]
	b.mu.Unlock()
	if dispatchID == "" {
		dispatchID = newSocketDispatchID()
	}
	msg := adapter.Message{Kind: typ, Data: append([]byte(nil), data...), DispatchID: dispatchID,
		Channel: channel, Source: "live-bridge", ControlType: "application_frame", Direction: "client_to_upstream"}
	if ch != nil {
		ch.mu.RLock()
		msg.Target = ch.currentTarget
		ch.mu.RUnlock()
	}
	if client != nil {
		msg.SubscriptionID, msg.ClientID, msg.Adapter, msg.Subprotocol = client.subscriptionID(channel), client.id, client.adapter, client.subprotocol
	}
	if ch == nil {
		if b.hub != nil {
			if client != nil {
				b.hub.logClientDelivery(client, msg, "dropped", fmt.Errorf("live upstream disconnected"))
			}
			b.hub.publishSocketEventWithSource("DROP", channel, http.StatusServiceUnavailable, "live upstream disconnected", 0, "live-disconnected")
		}
		return
	}
	// M5 intentionally forwards raw frames both ways. Adapter envelopes remain
	// only for local injections through Hub.Dispatch/WrapData.
	select {
	case ch.out <- msg:
		if client != nil && b.hub != nil {
			b.hub.logClientDelivery(client, msg, "queued", nil)
		}
	case <-ctx.Done():
		if client != nil && b.hub != nil {
			b.hub.logClientDelivery(client, msg, "dropped", ctx.Err())
		}
	case <-ch.ctx.Done():
		if client != nil && b.hub != nil {
			b.hub.logClientDelivery(client, msg, "dropped", fmt.Errorf("live channel closed"))
		}
	default:
		if b.hub != nil {
			if client != nil {
				b.hub.logClientDelivery(client, msg, "dropped", fmt.Errorf("live upstream send queue full"))
			}
			b.hub.publishSocketEventWithSource("DROP", channel, http.StatusServiceUnavailable, "live upstream send queue full", 0, "live-disconnected")
		}
	}
}

func (ch *liveChannel) run() {
	backoff := 250 * time.Millisecond
	loggedEmptyTarget := false
	for {
		select {
		case <-ch.ctx.Done():
			return
		default:
		}
		target, targetChanged := ch.bridge.targets.Snapshot()
		if target == "" {
			if !loggedEmptyTarget {
				ch.bridge.hub.publishSocketEventWithSource("ERROR", ch.channel, http.StatusServiceUnavailable, "live target is not configured", 0, "live-disconnected")
				loggedEmptyTarget = true
			}
			select {
			case <-ch.ctx.Done():
				return
			case <-targetChanged:
				continue
			}
		}
		loggedEmptyTarget = false
		client := ch.firstClient()
		adapterName := adapterNameForClient(client)
		var subprotocols []string
		var headers http.Header
		var clientHost, clientAddr string
		if client != nil {
			subprotocols = client.offeredSubprotocols
			if len(subprotocols) == 0 {
				subprotocols = client.protocol.Subprotocols()
			}
			headers = client.upstreamHeaders.Clone()
			clientHost = client.upstreamHost
			clientAddr = client.remoteAddr
		}
		headers = applyForwardingHeaders(headers, clientHost, clientAddr, isSecureTarget(target))
		connectionID := fmt.Sprintf("live-%s-%d", ch.channel, time.Now().UnixNano())
		dialEvent := eventlog.Event{Type: "SOCKET", Method: "LIVE_DIAL", Path: ch.channel, Channel: ch.channel, URL: target, Target: target,
			Source: "live", Mode: ch.bridge.hub.currentSocketMode(ch.channel), ConnectionID: connectionID, Adapter: adapterName,
			Subprotocol: strings.Join(subprotocols, ","), Host: clientHost, RemoteAddr: clientAddr, RequestHeaders: headers.Clone()}
		if client != nil {
			dialEvent.ClientID = client.id
		}
		ch.bridge.hub.events.Publish(dialEvent)
		dialCapture := &websocketResponseCaptureTransport{base: http.DefaultTransport}
		conn, response, err := websocket.Dial(ch.ctx, target, &websocket.DialOptions{
			Subprotocols: subprotocols,
			HTTPHeader:   headers,
			HTTPClient:   &http.Client{Transport: dialCapture, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
		})
		if err != nil {
			event := eventlog.Event{Type: "SOCKET", Method: "LIVE_DIAL_ERROR", Path: ch.channel, Channel: ch.channel, URL: target, Target: target,
				Status: http.StatusBadGateway, Error: err.Error(), Source: "live", Mode: ch.bridge.hub.currentSocketMode(ch.channel),
				RequestHeaders: headers.Clone(), Adapter: adapterName, ConnectionID: connectionID}
			if response != nil {
				event.Status = response.StatusCode
				event.ResponseHeaders = response.Header.Clone()
				if dialCapture.responsePayload != nil {
					event.ResponseBody, event.ResponsePayload = dialCapture.responseBody, dialCapture.responsePayload
				} else if response.Body != nil {
					prefix, _ := io.ReadAll(io.LimitReader(response.Body, capture.MaxBytes))
					event.ResponseBody, event.ResponsePayload = capture.Payload(prefix, int64(len(prefix)), response.Header.Get("Content-Type"), response.Header.Get("Content-Encoding"), nil)
				}
			}
			ch.bridge.hub.events.Publish(event)
			if !sleepContext(ch.ctx, backoff) {
				return
			}
			backoff = nextLiveBackoff(backoff)
			continue
		}
		backoff = 250 * time.Millisecond
		ch.mu.Lock()
		ch.connected = true
		ch.connectionID = connectionID
		ch.currentTarget = target
		replay := ch.subscribeFramesLocked(target)
		ch.mu.Unlock()
		ch.bridge.hub.events.Publish(eventlog.Event{Type: "SOCKET", Method: "LIVE_CONNECT", Path: ch.channel, Channel: ch.channel,
			URL: target, Target: target, Status: http.StatusSwitchingProtocols, Source: "live", ConnectionID: connectionID,
			Adapter: adapterName, Subprotocol: conn.Subprotocol(), Mode: ch.bridge.hub.currentSocketMode(ch.channel), ClientID: clientID(client),
			Host: clientHost, RemoteAddr: clientAddr,
			RequestHeaders: headers.Clone(), ResponseHeaders: responseHeaders(response)})

		connCtx, cancelConn := context.WithCancel(ch.ctx)
		errCh, doneCh := make(chan error, 2), make(chan struct{}, 2)
		go ch.readUpstream(connCtx, conn, target, connectionID, errCh, doneCh)
		go ch.writeUpstream(connCtx, conn, target, connectionID, replay, errCh, doneCh)
		select {
		case <-ch.ctx.Done():
			cancelConn()
			_ = conn.Close(websocket.StatusNormalClosure, "")
			<-doneCh
			<-doneCh
			return
		case <-targetChanged:
			// A new Live Target: drop this connection and dial the new one.
			cancelConn()
			_ = conn.Close(websocket.StatusNormalClosure, "live target changed")
			<-doneCh
			<-doneCh
			ch.mu.Lock()
			ch.connected = false
			ch.mu.Unlock()
			ch.bridge.hub.events.Publish(eventlog.Event{Type: "SOCKET", Method: "LIVE_CLOSE", Path: ch.channel, Channel: ch.channel,
				URL: target, Target: target, Status: int(websocket.StatusNormalClosure), Source: "live", ConnectionID: connectionID,
				CloseCode: int(websocket.StatusNormalClosure), CloseReason: "live target changed", Mode: ch.bridge.hub.currentSocketMode(ch.channel)})
		case disconnectErr := <-errCh:
			cancelConn()
			_ = conn.Close(websocket.StatusNormalClosure, "")
			<-doneCh
			<-doneCh
			ch.mu.Lock()
			ch.connected = false
			ch.mu.Unlock()
			code, reason := socketCloseDetails(disconnectErr)
			status := code
			if status < 0 {
				status = http.StatusBadGateway
			}
			ch.bridge.hub.events.Publish(eventlog.Event{Type: "SOCKET", Method: "LIVE_CLOSE", Path: ch.channel, Channel: ch.channel,
				URL: target, Target: target, Status: status, Error: errorText(disconnectErr), Source: "live",
				ConnectionID: connectionID, CloseCode: code, CloseReason: reason, Mode: ch.bridge.hub.currentSocketMode(ch.channel)})
		}
	}
}

func (ch *liveChannel) readUpstream(ctx context.Context, conn *websocket.Conn, target, connectionID string, errCh chan<- error, done chan<- struct{}) {
	defer func() { done <- struct{}{} }()
	for {
		typ, data, err := conn.Read(ctx)
		if err != nil {
			if !errors.Is(err, context.Canceled) {
				errCh <- err
			}
			return
		}
		if typ != websocket.MessageText && typ != websocket.MessageBinary {
			continue
		}
		dispatchID := newSocketDispatchID()
		client := ch.firstClient()
		event := eventlog.Event{Type: "SOCKET", Method: "FRAME", Path: ch.channel, Channel: ch.channel, Direction: "upstream_to_ditto",
			DispatchID: dispatchID, Source: "live", ConnectionID: connectionID, Target: target, Mode: ch.bridge.hub.currentSocketMode(ch.channel),
			Adapter: adapterNameForClient(client)}
		ch.bridge.hub.logSocketFrame(event, data, typ, "")
		ch.bridge.hub.forwardFromUpstreamID(ch.channel, typ, data, dispatchID, connectionID, target)
	}
}

// writeUpstream sends the channel's subscribe frames first, then the
// client frames queued for the upstream, until the connection ends.
func (ch *liveChannel) writeUpstream(ctx context.Context, conn *websocket.Conn, target, connectionID string, replay []adapter.Message, errCh chan<- error, done chan<- struct{}) {
	defer func() { done <- struct{}{} }()
	write := func(msg adapter.Message) bool {
		writeCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		err := conn.Write(writeCtx, msg.Kind, msg.Data)
		cancel()
		state := "written"
		if err != nil {
			state = "write_error"
		}
		if ch.bridge.hub != nil {
			event := eventlog.Event{Type: "SOCKET", Method: "FRAME", Path: ch.channel, Channel: ch.channel,
				Direction: "client_to_upstream", DispatchID: msg.DispatchID, DeliveryState: state, Source: msg.Source,
				ConnectionID: connectionID, SubscriptionID: msg.SubscriptionID, Target: target, Mode: ch.bridge.hub.currentSocketMode(ch.channel), Error: errorText(err)}
			event.ClientID, event.Adapter, event.Subprotocol = msg.ClientID, msg.Adapter, msg.Subprotocol
			ch.bridge.hub.logSocketFrame(event, msg.Data, msg.Kind, "")
		}
		if err != nil && !errors.Is(err, context.Canceled) {
			errCh <- err
		}
		return err == nil
	}
	for _, msg := range replay {
		if !write(msg) {
			return
		}
	}
	for {
		select {
		case <-ctx.Done():
			return
		case msg := <-ch.out:
			if !write(msg) {
				return
			}
		}
	}
}

// subscribeFramesLocked returns the subscribe frames to send on a new
// connection to target, in a stable order. The caller holds ch.mu.
func (ch *liveChannel) subscribeFramesLocked(target string) []adapter.Message {
	keys := make([]liveSubKey, 0, len(ch.subs))
	for key := range ch.subs {
		keys = append(keys, key)
	}
	slices.SortFunc(keys, func(a, b liveSubKey) int {
		return cmp.Or(strings.Compare(a.clientID, b.clientID), strings.Compare(a.subID, b.subID))
	})
	frames := make([]adapter.Message, len(keys))
	for i, key := range keys {
		frames[i] = ch.subs[key]
		frames[i].DispatchID, frames[i].Target = newSocketDispatchID(), target
	}
	return frames
}

func (ch *liveChannel) firstClient() *Client {
	ch.mu.RLock()
	defer ch.mu.RUnlock()
	for _, client := range ch.clients {
		return client
	}
	return nil
}

func (h *Hub) forwardFromUpstream(channel string, typ websocket.MessageType, data []byte) {
	h.forwardFromUpstreamID(channel, typ, data, newSocketDispatchID(), "", "")
}

func (h *Hub) forwardFromUpstreamID(channel string, typ websocket.MessageType, data []byte, dispatchID, connectionID, target string) {
	adapterName := ""
	if ids := h.registry.Clients(channel); len(ids) > 0 {
		if client := h.client(ids[0]); client != nil {
			adapterName = client.adapter
		}
	}
	if h.recorder != nil && h.isRecordingMode(channel) {
		cfg := h.modes.Get(channel)
		h.recorder.Record(recording.Input{
			Channel: channel, Direction: "upstream", Kind: adapter.FrameKind(typ), Data: data,
			Adapter: adapterName, RateCapHz: cfg.RateCapHz,
		})
	}
	result := Result{}
	for _, id := range h.registry.Clients(channel) {
		client := h.client(id)
		if client == nil {
			result.Dropped = append(result.Dropped, id)
			continue
		}
		msg := adapter.Message{Kind: typ, Data: append([]byte(nil), data...), DispatchID: dispatchID, Channel: channel,
			Source: "live-bridge", Target: target, Direction: "upstream_to_client", Adapter: client.adapter,
			ClientID: client.id, Subprotocol: client.subprotocol}
		if client.enqueue(msg, 0) {
			result.Delivered++
			result.Queued++
			h.logClientDelivery(client, msg, "queued", nil)
		} else {
			result.Dropped = append(result.Dropped, id)
			h.logClientDelivery(client, msg, "dropped", fmt.Errorf("client queue full or disconnected"))
		}
	}
	decoded, decodeErr := h.adapters.DecodeFrame(h.schemas, adapter.FrameKind(typ), data, adapterName)
	body := buildDispatchLogBodyWithID(result, decoded, decodeErr, dispatchID)
	event := eventlog.Event{Type: "SOCKET", Method: "DISPATCH", Path: channel, Channel: channel, Status: http.StatusOK,
		Source: "live", DispatchID: dispatchID, Queued: result.Queued, ResponseBody: body, ConnectionID: connectionID, Target: target,
		Adapter: adapterName, DecodeError: decodeErr, Mode: h.currentSocketMode(channel)}
	if decoded != nil {
		event.TypeName, event.Alias = decoded.TypeName, decoded.Alias
		event.DecodedPayload, event.DecodedTruncated = boundedSocketJSON(decoded.PayloadJSON)
	}
	h.events.Publish(event)
}

func adapterNameForClient(client *Client) string {
	if client == nil {
		return ""
	}
	return client.adapter
}

func clientID(client *Client) string {
	if client == nil {
		return ""
	}
	return client.id
}

func responseHeaders(response *http.Response) http.Header {
	if response == nil {
		return nil
	}
	return response.Header.Clone()
}

func errorText(err error) string {
	if err == nil {
		return ""
	}
	if status := websocket.CloseStatus(err); status == websocket.StatusNormalClosure || status == websocket.StatusGoingAway || errors.Is(err, context.Canceled) {
		return ""
	}
	return err.Error()
}

// Tunnel relays the WebSocket upgrade r to the HTTP target, using direct to
// point the upstream request at it (see proxy.Upstream.Router), and
// pipes complete messages both ways with the websocket library's streaming Reader and Writer
// APIs. It logs the handshake, the close and a bounded prefix of each message.
func (h *Hub) Tunnel(w http.ResponseWriter, r *http.Request, target string, direct func(*http.Request)) {
	upstreamReq := r.Clone(r.Context())
	upstreamReq.URL = cloneURL(r.URL)
	upstreamReq.Header = extractUpstreamHeaders(r.Header)
	direct(upstreamReq)
	u := upstreamReq.URL
	switch u.Scheme {
	case "http":
		u.Scheme = "ws"
	case "https":
		u.Scheme = "wss"
	}
	if u.Scheme != "ws" && u.Scheme != "wss" {
		http.Error(w, "invalid websocket target", http.StatusBadGateway)
		return
	}
	protocols := websocketProtocols(r.Header)
	started := time.Now()
	connectionID := fmt.Sprintf("proxy-ws-%d", h.nextID.Add(1))
	requestURL := socketRequestURL(r, r.RequestURI)
	adapterName := adapter.Normalize(r.URL.Query().Get("adapter"))
	if adapterName == "" {
		adapterName = "raw"
	}
	responseCaptureTransport := &websocketResponseCaptureTransport{base: http.DefaultTransport, writer: w}
	conn, response, err := websocket.Dial(r.Context(), u.String(), &websocket.DialOptions{HTTPHeader: upstreamReq.Header, Subprotocols: protocols,
		HTTPClient: &http.Client{Transport: responseCaptureTransport, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}})
	if err != nil {
		status := http.StatusBadGateway
		if response != nil {
			status = response.StatusCode
			respHeaders := response.Header.Clone()
			body, metadata := responseCaptureTransport.responseBody, responseCaptureTransport.responsePayload
			event := eventlog.Event{Type: "SOCKET", Method: "HANDSHAKE_ERROR", Path: r.RequestURI, URL: requestURL, Host: r.Host,
				RemoteAddr: r.RemoteAddr, Protocol: r.Proto, Status: status, DurationMs: time.Since(started).Milliseconds(),
				Source: "websocket-proxy", Error: err.Error(), Target: target, ConnectionID: connectionID, ClientID: connectionID,
				RequestHeaders: r.Header.Clone(), ResponseHeaders: respHeaders, ResponseBody: body, ResponsePayload: metadata}
			if responseCaptureTransport.responseError != "" {
				event.Error += "; response body capture: " + responseCaptureTransport.responseError
			}
			h.events.Publish(event)
		} else {
			http.Error(w, http.StatusText(status), status)
			h.events.Publish(eventlog.Event{Type: "SOCKET", Method: "HANDSHAKE_ERROR", Path: r.RequestURI, URL: requestURL, Host: r.Host,
				RemoteAddr: r.RemoteAddr, Protocol: r.Proto, Status: status, DurationMs: time.Since(started).Milliseconds(),
				Source: "websocket-proxy", Error: err.Error(), Target: target, ConnectionID: connectionID, ClientID: connectionID,
				RequestHeaders: r.Header.Clone()})
		}
		return
	}
	defer func() { _ = conn.Close(websocket.StatusNormalClosure, "") }()
	copyResponseHeaders(w.Header(), response.Header)
	cw := capture.NewWriter(w)
	clientConn, acceptErr := websocket.Accept(cw, r, &websocket.AcceptOptions{InsecureSkipVerify: true,
		CompressionMode: websocket.CompressionDisabled, Subprotocols: []string{conn.Subprotocol()}, OriginPatterns: []string{"*"}})
	if acceptErr != nil {
		_ = conn.Close(websocket.StatusInternalError, "client handshake failed")
		h.events.Publish(eventlog.Event{Type: "SOCKET", Method: "HANDSHAKE_ERROR", Path: r.RequestURI, URL: requestURL,
			Status: cw.Status(), DurationMs: time.Since(started).Milliseconds(), Source: "websocket-proxy", Error: acceptErr.Error(),
			Target: target, ConnectionID: connectionID, RequestHeaders: r.Header.Clone(), ResponseHeaders: cw.Headers()})
		return
	}
	conn.SetReadLimit(-1)
	clientConn.SetReadLimit(-1)
	h.events.Publish(eventlog.Event{Type: "SOCKET", Method: "CONNECT", Path: r.RequestURI, URL: requestURL, Host: r.Host,
		RemoteAddr: r.RemoteAddr, Protocol: r.Proto, Status: http.StatusSwitchingProtocols, DurationMs: time.Since(started).Milliseconds(),
		Source: "websocket-proxy", Target: target, ConnectionID: connectionID, ClientID: connectionID, Adapter: adapterName, Mode: "proxy",
		Subprotocol: conn.Subprotocol(), RequestHeaders: r.Header.Clone(), ResponseHeaders: cw.Headers()})
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	errCh := make(chan error, 2)
	go tunnelWebSocketMessages(ctx, clientConn, conn, h, r, target, connectionID, adapterName, conn.Subprotocol(), "client_to_upstream", errCh)
	go tunnelWebSocketMessages(ctx, conn, clientConn, h, r, target, connectionID, adapterName, conn.Subprotocol(), "upstream_to_client", errCh)
	firstErr := <-errCh
	closeCode, closeReason := socketCloseDetails(firstErr)
	if closeCode < 0 {
		closeCode, closeReason = int(websocket.StatusGoingAway), "proxy stream ended"
	}
	_ = clientConn.Close(websocket.StatusCode(closeCode), closeReason)
	_ = conn.Close(websocket.StatusCode(closeCode), closeReason)
	cancel()
	<-errCh //nolint:errcheck // the first direction to stop already decided the close
	h.events.Publish(eventlog.Event{Type: "SOCKET", Method: "CLOSE", Path: r.RequestURI, URL: requestURL, Host: r.Host,
		RemoteAddr: r.RemoteAddr, Protocol: r.Proto, Status: closeCode, DurationMs: time.Since(started).Milliseconds(),
		Source: "websocket-proxy", Target: target, ConnectionID: connectionID, ClientID: connectionID,
		Subprotocol: conn.Subprotocol(), CloseCode: closeCode, CloseReason: closeReason, Error: errorText(firstErr)})
}

type boundedLogWriter struct {
	buf   bytes.Buffer
	total int64
}

// websocket.Dial reads only a short rejection preview before closing the HTTP
// body. Spool rejection bodies to disk so the client receives the full body
// without retaining an unbounded response in memory.
type websocketResponseCaptureTransport struct {
	base            http.RoundTripper
	writer          http.ResponseWriter
	responseBody    string
	responsePayload *eventlog.Payload
	responseError   string
}

func (t *websocketResponseCaptureTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	resp, err := t.base.RoundTrip(req)
	if err != nil || resp == nil || resp.StatusCode == http.StatusSwitchingProtocols || resp.Body == nil {
		return resp, err
	}
	defer func() { _ = resp.Body.Close() }()
	if t.writer != nil {
		copyResponseHeaders(t.writer.Header(), resp.Header)
		cw := capture.NewWriter(t.writer)
		cw.WriteHeader(resp.StatusCode)
		_, err = io.Copy(cw, resp.Body)
		t.responseBody, t.responsePayload = cw.Payload()
	} else {
		cw := &boundedLogWriter{}
		_, err = io.Copy(io.Discard, io.TeeReader(resp.Body, cw))
		t.responseBody, t.responsePayload = capture.Payload(cw.buf.Bytes(), cw.total,
			resp.Header.Get("Content-Type"), resp.Header.Get("Content-Encoding"), err)
	}
	if err != nil {
		t.responseError = err.Error()
	}
	resp.Body = http.NoBody
	return resp, nil
}

func (w *boundedLogWriter) Write(p []byte) (int, error) {
	w.total += int64(len(p))
	n := len(p)
	remaining := capture.MaxBytes - w.buf.Len()
	if remaining > n {
		remaining = n
	}
	if remaining > 0 {
		_, _ = w.buf.Write(p[:remaining])
	}
	return n, nil
}

func tunnelWebSocketMessages(ctx context.Context, src, dst *websocket.Conn, hub *Hub, req *http.Request, target, connectionID, adapterName, subprotocol, direction string, errCh chan<- error) {
	for {
		typ, reader, err := src.Reader(ctx)
		if err != nil {
			errCh <- err
			return
		}
		writer, err := dst.Writer(ctx, typ)
		if err != nil {
			errCh <- err
			return
		}
		cw := &boundedLogWriter{}
		_, copyErr := io.Copy(writer, io.TeeReader(reader, cw))
		closeErr := writer.Close()
		if copyErr == nil {
			copyErr = closeErr
		}
		dispatchID := newSocketDispatchID()
		contentType := "application/octet-stream"
		kind := "binary"
		if typ == websocket.MessageText {
			contentType = "text/plain; charset=utf-8"
			kind = "text"
		}
		body, meta := capture.Payload(cw.buf.Bytes(), cw.total, contentType, "", copyErr)
		if typ == websocket.MessageText {
			body = truncateSocketPreview(body)
		}
		event := eventlog.Event{Type: "SOCKET", Method: "FRAME", Path: req.URL.RequestURI(), URL: socketRequestURL(req, req.RequestURI),
			Host: req.Host, RemoteAddr: req.RemoteAddr, Protocol: req.Proto, Status: http.StatusOK, Source: "websocket-proxy",
			ConnectionID: connectionID, ClientID: connectionID, Target: target, Direction: direction, Subprotocol: subprotocol,
			Adapter: adapterName, Mode: "proxy",
			DispatchID: dispatchID, DeliveryState: "written", FrameKind: kind, RequestBody: body, RequestPayload: meta}
		if strings.HasPrefix(direction, "upstream") {
			event.ResponseBody = body
			event.ResponsePayload = meta
			event.RequestBody = ""
			event.RequestPayload = nil
		}
		if copyErr != nil {
			event.Error = copyErr.Error()
			event.DeliveryState = "write_error"
			event.Status = http.StatusBadGateway
		}
		if typ == websocket.MessageBinary {
			event.DecodeError = "binary frame has no text envelope; raw bytes are available"
		} else if decoded, decodeErr := hub.decodeSocketFrame(typ, cw.buf.Bytes(), adapterName, ""); decoded != nil {
			event.TypeName, event.Alias = decoded.TypeName, decoded.Alias
			event.DecodedPayload, event.DecodedTruncated = boundedSocketJSON(decoded.PayloadJSON)
			if decodeErr != "" {
				event.DecodeError = decodeErr
			}
		}
		if typ == websocket.MessageText {
			var envelope struct {
				Type string `json:"type"`
			}
			if json.Unmarshal(cw.buf.Bytes(), &envelope) == nil && isSocketControlType(envelope.Type) {
				event.ControlType = envelope.Type
			}
		}
		hub.events.Publish(event)
		if copyErr != nil {
			errCh <- copyErr
			return
		}
	}
}

func isSocketControlType(value string) bool {
	switch strings.ToLower(value) {
	case "connection_init", "connection_ack", "subscribe", "subscribe_ack", "unsubscribe", "ping", "pong", "heartbeat", "ack", "init":
		return true
	default:
		return false
	}
}

func cloneURL(src *url.URL) *url.URL {
	if src == nil {
		return &url.URL{}
	}
	copy := *src
	return &copy
}
func websocketProtocols(h http.Header) []string {
	var out []string
	for _, line := range h.Values("Sec-WebSocket-Protocol") {
		for _, token := range strings.Split(line, ",") {
			if token = strings.TrimSpace(token); token != "" {
				out = append(out, token)
			}
		}
	}
	return out
}
func copyResponseHeaders(dst, src http.Header) {
	for key, values := range src {
		lower := strings.ToLower(key)
		if lower == "connection" || lower == "upgrade" || lower == "sec-websocket-accept" || lower == "sec-websocket-protocol" || lower == "sec-websocket-extensions" {
			continue
		}
		for _, value := range values {
			dst.Add(key, value)
		}
	}
}

func sleepContext(ctx context.Context, d time.Duration) bool {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}

func nextLiveBackoff(current time.Duration) time.Duration {
	next := current * 2
	if next > 30*time.Second {
		return 30 * time.Second
	}
	return next
}

// isSecureTarget reports whether the live target uses a TLS-encrypted scheme
// (wss/https) so the X-Forwarded-Proto header reflects the upstream transport.
func isSecureTarget(target string) bool {
	u, err := url.Parse(target)
	if err != nil {
		return false
	}
	scheme := strings.ToLower(u.Scheme)
	return scheme == "wss" || scheme == "https"
}
