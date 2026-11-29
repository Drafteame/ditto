//go:build desktop

package main

import (
	"context"
	"embed"
	"fmt"
	"log"
	"log/slog"
	"os"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/runtime"

	"ditto/internal/browser"
	"ditto/internal/server"
)

//go:embed all:desktop
var desktopAssets embed.FS

// runDesktop starts the server and opens the desktop window.
func runDesktop(srv *server.Server, cfg server.Config, portFromFlag bool) {
	scheme := "http"
	if cfg.HTTPS {
		scheme = "https"
	}

	// During Wails binding generation, skip server startup
	if os.Getenv("WAILS_BINDING_GENERATION") != "true" {
		if err := startDesktopServer(srv, portFromFlag); err != nil {
			log.Fatalf("Failed to start server: %v", err)
		}
		printStartup(srv.Store.All(), srv.Port(), srv.Info.Target, cfg.MocksDir, cfg.HTTPS, srv.CertPath, true)
	}

	app := &DittoApp{
		srv:    srv,
		port:   srv.Port(),
		scheme: scheme,
	}

	bgColor := &options.RGBA{R: 13, G: 17, B: 23, A: 255} // #0d1117

	err := wails.Run(&options.App{
		Title:            "Ditto",
		Width:            1280,
		Height:           800,
		MinWidth:         800,
		MinHeight:        500,
		BackgroundColour: bgColor,
		AssetServer: &assetserver.Options{
			Assets: desktopAssets,
		},
		OnStartup:  app.startup,
		OnDomReady: app.domReady,
		OnShutdown: app.shutdown,
		Bind: []interface{}{
			app,
		},
	})
	if err != nil {
		log.Fatalf("Wails error: %v", err)
	}
}

// DittoApp is the Wails application struct with methods callable from JS.
type DittoApp struct {
	ctx    context.Context
	srv    *server.Server
	port   int
	scheme string
}

func (a *DittoApp) startup(ctx context.Context) {
	a.ctx = ctx
}

// domReady tells the loader page (desktop/index.html) where the dashboard
// is. The page cannot know the port or scheme on its own, and it used to
// assume http on 8888, so --port and --https broke the window.
func (a *DittoApp) domReady(ctx context.Context) {
	origin := fmt.Sprintf("%s://localhost:%d", a.scheme, a.port)
	runtime.WindowExecJS(ctx, fmt.Sprintf("window.loadDashboard(%q)", origin))
}

func (a *DittoApp) shutdown(ctx context.Context) {
	shutdownServer(a.srv)
}

// OpenInBrowser opens the dashboard in the default browser.
func (a *DittoApp) OpenInBrowser() {
	url := fmt.Sprintf("%s://localhost:%d/__ditto__/", a.scheme, a.port)
	if err := browser.Open(url); err != nil {
		slog.Warn("opening the dashboard failed", "url", url, "err", err)
	}
}
