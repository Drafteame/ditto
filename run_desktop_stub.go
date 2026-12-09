//go:build !desktop

package main

import (
	"fmt"
	"log"
	"log/slog"

	"ditto/internal/browser"
	"ditto/internal/server"
)

// runDesktop is the fallback when Wails is not available (headless builds).
// It starts the server and opens the dashboard in the default browser.
func runDesktop(srv *server.Server, cfg server.Config, portFromFlag bool) {
	if err := startDesktopServer(srv, portFromFlag); err != nil {
		log.Fatalf("Failed to start server: %v", err)
	}

	scheme := "http"
	if cfg.HTTPS {
		scheme = "https"
	}
	printStartup(srv.Store.All(), srv.Port(), srv.Info.Target, cfg.MocksDir, cfg.HTTPS, srv.CertPath, true)

	dashURL := fmt.Sprintf("%s://localhost:%d/__ditto__/", scheme, srv.Port())
	if err := browser.Open(dashURL); err != nil {
		slog.Warn("opening the dashboard failed", "url", dashURL, "err", err)
	}

	waitForSignalAndShutdown(srv)
}

// desktopQuit is nil without a window: a browser build cannot restart
// itself, so it keeps updates to the download link.
func desktopQuit() func() { return nil }
