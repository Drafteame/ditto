package api

import (
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	qrcode "github.com/skip2/go-qrcode"

	"ditto/internal/browser"
	"ditto/internal/update"
)

// currentInfo returns the server info with the live values: the current
// port, proxy target and live target.
func (a *API) currentInfo() Info {
	info := a.Info
	if a.Listener != nil {
		info.Port = a.Listener.Port()
	}
	if a.Upstream != nil {
		info.Target = a.Upstream.Target()
	}
	if a.LiveTargets != nil {
		info.LiveTarget = a.LiveTargets.Target()
	}
	return info
}

// dashboardURL is the dashboard's address on host.
func (a *API) dashboardURL(host string) string {
	info := a.currentInfo()
	scheme := "http"
	if info.HTTPS {
		scheme = "https"
	}
	return fmt.Sprintf("%s://%s:%d/__ditto__/", scheme, host, info.Port)
}

// saveTarget changes the proxy target, or clears it when empty, and saves it
// for the next run.
func (a *API) saveTarget(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Target string `json:"target"`
	}
	if !readJSON(w, r, &req, true) {
		return
	}
	if err := a.Upstream.SetTarget(req.Target); err != nil {
		writeError(w, err)
		return
	}
	if a.Settings != nil {
		if err := a.Settings.SetTarget(req.Target); err != nil {
			slog.Warn("saving the target failed", "target", req.Target, "err", err)
		}
	}
	w.WriteHeader(http.StatusOK)
}

type updateResponse struct {
	Current     string `json:"current"`
	Latest      string `json:"latest"`
	Available   bool   `json:"available"`
	DownloadURL string `json:"download_url,omitempty"`
	// CanInstall says the Update button can install it in place; otherwise
	// the dashboard offers the download link.
	CanInstall bool   `json:"can_install"`
	Error      string `json:"error,omitempty"`
}

// checkUpdate reports whether GitHub has a newer release than this build.
func (a *API) checkUpdate(w http.ResponseWriter, r *http.Request) {
	current := a.Info.Version
	latest, downloadURL, err := update.Check()
	if err != nil {
		writeJSON(w, http.StatusOK, updateResponse{Current: current, Error: err.Error()})
		return
	}
	available := latest != "" && current != "dev" && update.IsNewer(latest, current)
	writeJSON(w, http.StatusOK, updateResponse{
		Current:     current,
		Latest:      latest,
		Available:   available,
		DownloadURL: downloadURL,
		CanInstall:  available && a.canInstallUpdate(),
	})
}

func (a *API) canInstallUpdate() bool {
	if a.Quit == nil {
		return false
	}
	target, err := update.Target()
	return err == nil && update.CanInstall(target)
}

// installing keeps a second click from starting another update.
var installing sync.Mutex

// installUpdate downloads the latest release, puts it in place of this app,
// and quits so a helper can open the new version. Only this machine may ask:
// the dashboard is reachable from the network, and nobody else should be able
// to make Ditto update and restart. The JSON content type keeps other sites'
// pages from sending it.
func (a *API) installUpdate(w http.ResponseWriter, r *http.Request) {
	if !isLoopback(r.RemoteAddr) {
		http.Error(w, "updates can only be installed from this machine", http.StatusForbidden)
		return
	}
	if !hasJSONContentType(r) {
		http.Error(w, "content-type must be application/json", http.StatusUnsupportedMediaType)
		return
	}
	if !a.canInstallUpdate() {
		http.Error(w, "this copy of Ditto cannot update itself; use the download link", http.StatusConflict)
		return
	}
	if !installing.TryLock() {
		http.Error(w, "an update is already being installed", http.StatusConflict)
		return
	}
	version, err := installAndRelaunch()
	if err != nil {
		installing.Unlock()
		slog.Warn("installing the update failed", "err", err)
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	slog.Info("update installed, restarting", "version", version)
	writeJSON(w, http.StatusOK, map[string]string{"version": version})
	// Quit once the answer is on its way. The lock stays held until then.
	go func() {
		time.Sleep(300 * time.Millisecond)
		a.Quit()
	}()
}

func installAndRelaunch() (string, error) {
	target, err := update.Target()
	if err != nil {
		return "", err
	}
	version, err := update.Install(target)
	if err != nil {
		return "", err
	}
	if err := update.Relaunch(target, os.Args[1:]); err != nil {
		return "", fmt.Errorf("%s is installed but did not start (%w); quit and open Ditto again", version, err)
	}
	return version, nil
}

func isLoopback(remoteAddr string) bool {
	host, _, err := net.SplitHostPort(remoteAddr)
	if err != nil {
		return false
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// qrCode returns a PNG QR code of the dashboard URL on this machine's first
// LAN address, for opening the dashboard on a phone.
func (a *API) qrCode(w http.ResponseWriter, r *http.Request) {
	host := "localhost"
	if len(a.Info.LocalIPs) > 0 {
		host = a.Info.LocalIPs[0]
	}
	dashURL := a.dashboardURL(host)
	png, err := qrcode.Encode(dashURL, qrcode.Medium, 256)
	if err != nil {
		http.Error(w, "failed to generate QR code", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("X-Ditto-QR-URL", dashURL)
	_, _ = w.Write(png)
}

// openDashboard opens the dashboard in the system browser.
func (a *API) openDashboard(w http.ResponseWriter, r *http.Request) {
	if err := browser.Open(a.dashboardURL("localhost")); err != nil {
		http.Error(w, "opening the browser failed: "+err.Error(), http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusOK)
}

// openURL opens an http(s) URL in the system browser; the desktop webview
// cannot follow target="_blank" links itself.
func (a *API) openURL(w http.ResponseWriter, r *http.Request) {
	var req struct {
		URL string `json:"url"`
	}
	if !readJSON(w, r, &req, true) {
		return
	}
	if !strings.HasPrefix(req.URL, "https://") && !strings.HasPrefix(req.URL, "http://") {
		http.Error(w, "url must start with http:// or https://", http.StatusBadRequest)
		return
	}
	if err := browser.Open(req.URL); err != nil {
		http.Error(w, "opening the browser failed: "+err.Error(), http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusOK)
}

type portResponse struct {
	Port        int    `json:"port"`
	Error       string `json:"error,omitempty"`
	Suggestions []int  `json:"suggestions,omitempty"`
}

func (a *API) getPort(w http.ResponseWriter, r *http.Request) {
	port := a.Listener.Port()
	writeJSON(w, http.StatusOK, portResponse{Port: port, Suggestions: suggestPorts(port)})
}

// changePort moves the server to the new port and saves it once the move
// worked. The response goes out on this connection, which survives the old
// listener closing.
func (a *API) changePort(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Port int `json:"port"`
	}
	if !readJSON(w, r, &req, true) {
		return
	}
	if req.Port == a.Listener.Port() {
		writeJSON(w, http.StatusOK, portResponse{Port: req.Port})
		return
	}
	if err := checkPort(req.Port); err != nil {
		writeJSON(w, http.StatusConflict, portResponse{Error: err.Error(), Suggestions: suggestPorts(req.Port)})
		return
	}
	if err := a.Listener.Restart(req.Port); err != nil {
		writeJSON(w, http.StatusConflict, portResponse{Error: err.Error(), Suggestions: suggestPorts(req.Port)})
		return
	}
	if a.Settings != nil {
		if err := a.Settings.SetPort(req.Port); err != nil {
			slog.Warn("saving the port failed", "port", req.Port, "err", err)
		}
	}
	writeJSON(w, http.StatusOK, portResponse{Port: req.Port})
}
