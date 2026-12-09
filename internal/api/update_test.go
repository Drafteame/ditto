package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestInstallUpdateIsRefusedBeforeAnythingIsDownloaded(t *testing.T) {
	quit := func() { t.Error("Quit called") }
	for _, tc := range []struct {
		name, remote, contentType string
		quit                      func()
		want                      int
	}{
		{"another machine", "192.168.1.20:5000", "application/json", quit, http.StatusForbidden},
		{"a page that cannot send JSON", "127.0.0.1:5000", "text/plain", quit, http.StatusUnsupportedMediaType},
		{"a build without a window", "[::1]:5000", "application/json", nil, http.StatusConflict},
	} {
		t.Run(tc.name, func(t *testing.T) {
			a := &API{Deps: Deps{Quit: tc.quit}}
			req := httptest.NewRequest(http.MethodPost, "/__ditto__/api/update/install", strings.NewReader("{}"))
			req.RemoteAddr = tc.remote
			req.Header.Set("Content-Type", tc.contentType)
			rec := httptest.NewRecorder()
			a.installUpdate(rec, req)
			if rec.Code != tc.want {
				t.Errorf("status = %d (%s), want %d", rec.Code, strings.TrimSpace(rec.Body.String()), tc.want)
			}
		})
	}
}
