package api

import (
	"net"
	"testing"
)

// A listener on one address family or on loopback only must count as in
// use, even though macOS would let Ditto's dual-stack bind on the same port
// succeed.
func TestCheckPortDetectsListenersOnSingleAddresses(t *testing.T) {
	for _, a := range []struct{ network, addr string }{
		{"tcp4", "127.0.0.1:0"}, {"tcp6", "[::1]:0"}, {"tcp4", "0.0.0.0:0"},
	} {
		ln, err := net.Listen(a.network, a.addr)
		if err != nil {
			t.Logf("skipping %s: %v", a.addr, err)
			continue
		}
		port := ln.Addr().(*net.TCPAddr).Port
		if err := checkPort(port); err == nil {
			t.Errorf("checkPort(%d) with a listener on %s = nil, want in use", port, ln.Addr())
		}
		_ = ln.Close()
	}
}
