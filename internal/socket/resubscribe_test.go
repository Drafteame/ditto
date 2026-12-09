package socket

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"ditto/internal/channelmode"
	"ditto/internal/eventlog"
)

// fakeUpstream is a WebSocket backend that reports every frame it reads,
// tagged with the number of the connection it came on, and the
// subprotocols each connection offered. Writing to drop closes the newest
// connection.
type fakeUpstream struct {
	*httptest.Server
	frames       chan upstreamFrame
	subprotocols chan []string
	drop         chan struct{}
}

type upstreamFrame struct {
	conn int
	data string
}

func newFakeUpstream(t *testing.T) *fakeUpstream {
	t.Helper()
	u := &fakeUpstream{frames: make(chan upstreamFrame, 32), subprotocols: make(chan []string, 8), drop: make(chan struct{}, 1)}
	conns := 0
	u.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		u.subprotocols <- websocketProtocols(r.Header)
		conn, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close(websocket.StatusNormalClosure, "")
		conns++
		n := conns
		ctx, cancel := context.WithCancel(r.Context())
		defer cancel()
		go func() {
			select {
			case <-u.drop:
				_ = conn.Close(websocket.StatusGoingAway, "dropped by test")
				cancel()
			case <-ctx.Done():
			}
		}()
		for {
			_, data, err := conn.Read(ctx)
			if err != nil {
				return
			}
			u.frames <- upstreamFrame{conn: n, data: string(data)}
		}
	}))
	t.Cleanup(u.Close)
	return u
}

// next returns the next frame the upstream read, failing after a timeout.
func (u *fakeUpstream) next(t *testing.T) upstreamFrame {
	t.Helper()
	select {
	case frame := <-u.frames:
		return frame
	case <-time.After(3 * time.Second):
		t.Fatal("upstream received no frame")
		return upstreamFrame{}
	}
}

// liveHub starts a hub whose live target is upstream and connects a client
// using adapterName to it, offering subprotocols.
func liveHub(t *testing.T, upstreamURL, adapterName string, subprotocols ...string) (*Hub, *channelmode.Registry, *LiveTargets, *websocket.Conn) {
	t.Helper()
	bus := eventlog.NewBus(nil)
	modes, err := channelmode.NewRegistry(t.TempDir(), bus, nil)
	if err != nil {
		t.Fatal(err)
	}
	targets := NewLiveTargets(httpToWS(upstreamURL), nil)
	hub := NewHub(Config{Bus: bus, Modes: modes, LiveTargets: targets})
	local := httptest.NewServer(http.HandlerFunc(hub.ServeHTTP))
	t.Cleanup(local.Close)
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	t.Cleanup(cancel)
	conn, _, err := websocket.Dial(ctx, httpToWS(local.URL)+"/__ditto__/socket?adapter="+adapterName, &websocket.DialOptions{Subprotocols: subprotocols})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close(websocket.StatusNormalClosure, "") })
	return hub, modes, targets, conn
}

const subscribeLive = `{"type":"subscribe","id":"sub","channel":"/live"}`

func TestLiveBridgeResubscribesAfterTheUpstreamReconnects(t *testing.T) {
	upstream := newFakeUpstream(t)
	_, modes, _, conn := liveHub(t, upstream.URL, "raw")
	if err := modes.Set(channelmode.Config{Channel: "/live", Mode: channelmode.Live}); err != nil {
		t.Fatal(err)
	}
	if err := conn.Write(context.Background(), websocket.MessageText, []byte(subscribeLive)); err != nil {
		t.Fatal(err)
	}
	if got := upstream.next(t); got.conn != 1 || got.data != subscribeLive {
		t.Fatalf("first upstream frame = %+v, want the subscribe on connection 1", got)
	}

	upstream.drop <- struct{}{}
	if got := upstream.next(t); got.conn != 2 || got.data != subscribeLive {
		t.Fatalf("after reconnect, upstream got %+v, want the subscribe again on connection 2", got)
	}
}

func TestLiveBridgeSubscribesExistingClientsWhenAChannelGoesLive(t *testing.T) {
	upstream := newFakeUpstream(t)
	_, modes, _, conn := liveHub(t, upstream.URL, "raw")
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := conn.Write(ctx, websocket.MessageText, []byte(subscribeLive)); err != nil {
		t.Fatal(err)
	}
	if _, ack, err := conn.Read(ctx); err != nil || !strings.Contains(string(ack), "subscribe_ack") {
		t.Fatalf("mock channel ack = %s, %v; want a local subscribe_ack", ack, err)
	}

	if err := modes.Set(channelmode.Config{Channel: "/live", Mode: channelmode.Live}); err != nil {
		t.Fatal(err)
	}
	if got := upstream.next(t); got.data != subscribeLive {
		t.Fatalf("after switching to live, upstream got %q, want the existing subscribe", got.data)
	}
}

func TestLiveBridgeMovesToANewLiveTarget(t *testing.T) {
	first, second := newFakeUpstream(t), newFakeUpstream(t)
	_, modes, targets, conn := liveHub(t, first.URL, "raw")
	if err := modes.Set(channelmode.Config{Channel: "/live", Mode: channelmode.Live}); err != nil {
		t.Fatal(err)
	}
	if err := conn.Write(context.Background(), websocket.MessageText, []byte(subscribeLive)); err != nil {
		t.Fatal(err)
	}
	first.next(t)

	if err := targets.SetTarget(httpToWS(second.URL)); err != nil {
		t.Fatal(err)
	}
	if got := second.next(t); got.data != subscribeLive {
		t.Fatalf("new target got %q, want the subscribe", got.data)
	}
}

func TestLiveBridgeOffersTheClientsSubprotocolsUpstream(t *testing.T) {
	upstream := newFakeUpstream(t)
	_, modes, _, conn := liveHub(t, upstream.URL, "raw", "aws-appsync-event-ws", "header-e30")
	if err := modes.Set(channelmode.Config{Channel: "/live", Mode: channelmode.Live}); err != nil {
		t.Fatal(err)
	}
	if err := conn.Write(context.Background(), websocket.MessageText, []byte(subscribeLive)); err != nil {
		t.Fatal(err)
	}
	select {
	case got := <-upstream.subprotocols:
		if strings.Join(got, ",") != "aws-appsync-event-ws,header-e30" {
			t.Fatalf("upstream subprotocols = %v, want the client's offer", got)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("upstream was not dialed")
	}
}

func TestHubDeliversToEverySubscriptionOnAChannel(t *testing.T) {
	upstream := newFakeUpstream(t)
	// AppSync data frames carry the subscription ID; raw frames don't.
	hub, _, _, conn := liveHub(t, upstream.URL, "appsync")
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	for _, frame := range []string{
		`{"type":"subscribe","id":"a","channel":"/scores"}`,
		`{"type":"subscribe","id":"b","channel":"/scores"}`,
	} {
		if err := conn.Write(ctx, websocket.MessageText, []byte(frame)); err != nil {
			t.Fatal(err)
		}
		if _, _, err := conn.Read(ctx); err != nil {
			t.Fatal(err)
		}
	}
	readIDs := func(n int) []string {
		t.Helper()
		var ids []string
		for range n {
			_, data, err := conn.Read(ctx)
			if err != nil {
				t.Fatal(err)
			}
			var msg struct{ ID string }
			_ = json.Unmarshal(data, &msg)
			ids = append(ids, msg.ID)
		}
		return ids
	}

	if _, err := hub.Dispatch(Dispatch{Channel: "/scores", Payload: json.RawMessage(`{"goal":1}`), Source: "test"}); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(readIDs(2), ","); got != "a,b" {
		t.Fatalf("dispatch reached subscriptions %s, want a,b", got)
	}

	if err := conn.Write(ctx, websocket.MessageText, []byte(`{"type":"unsubscribe","id":"a"}`)); err != nil {
		t.Fatal(err)
	}
	time.Sleep(50 * time.Millisecond)
	if _, err := hub.Dispatch(Dispatch{Channel: "/scores", Payload: json.RawMessage(`{"goal":2}`), Source: "test"}); err != nil {
		t.Fatal(err)
	}
	if got := strings.Join(readIDs(1), ","); got != "b" {
		t.Fatalf("after unsubscribing a, dispatch reached %s, want b", got)
	}
}

func TestLiveBridgeSubscribesExistingClientsWhenALiveTargetIsSet(t *testing.T) {
	upstream := newFakeUpstream(t)
	bus := eventlog.NewBus(nil)
	targets := NewLiveTargets("", nil)
	// Like the server: channels without a stored mode are mixed once a
	// target is set.
	modes, err := channelmode.NewRegistry(t.TempDir(), bus, func() bool { return targets.Target() != "" })
	if err != nil {
		t.Fatal(err)
	}
	hub := NewHub(Config{Bus: bus, Modes: modes, LiveTargets: targets})
	local := httptest.NewServer(http.HandlerFunc(hub.ServeHTTP))
	t.Cleanup(local.Close)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, httpToWS(local.URL)+"/__ditto__/socket?adapter=raw", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(websocket.StatusNormalClosure, "")
	if err := conn.Write(ctx, websocket.MessageText, []byte(subscribeLive)); err != nil {
		t.Fatal(err)
	}
	if _, ack, err := conn.Read(ctx); err != nil || !strings.Contains(string(ack), "subscribe_ack") {
		t.Fatalf("ack = %s, %v; want a local subscribe_ack", ack, err)
	}

	if err := targets.SetTarget(httpToWS(upstream.URL)); err != nil {
		t.Fatal(err)
	}
	if got := upstream.next(t); got.data != subscribeLive {
		t.Fatalf("after setting the target, upstream got %q, want the open subscribe", got.data)
	}
}
