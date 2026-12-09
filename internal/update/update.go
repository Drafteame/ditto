// Package update checks GitHub Releases for a newer Ditto build and installs
// it in place of the running app.
package update

import (
	"encoding/json"
	"fmt"
	"net/http"
	"runtime"
	"strconv"
	"strings"
	"time"
)

// releasesURL is the latest-release endpoint; tests point it at a fake.
var releasesURL = "https://api.github.com/repos/Drafteame/ditto/releases/latest"

// release is the latest release as far as this platform cares.
type release struct {
	Tag          string
	PageURL      string
	AssetName    string // empty when the release has no build for this platform
	AssetURL     string
	ChecksumsURL string
}

func latestRelease() (release, error) {
	client := &http.Client{Timeout: 5 * time.Second}
	resp, err := client.Get(releasesURL)
	if err != nil {
		return release{}, fmt.Errorf("failed to check for updates: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()

	if resp.StatusCode != http.StatusOK {
		return release{}, fmt.Errorf("GitHub API returned %d", resp.StatusCode)
	}

	var body struct {
		TagName string `json:"tag_name"`
		HTMLURL string `json:"html_url"`
		Assets  []struct {
			Name               string `json:"name"`
			BrowserDownloadURL string `json:"browser_download_url"`
		} `json:"assets"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return release{}, fmt.Errorf("failed to parse release: %w", err)
	}

	rel := release{Tag: body.TagName, PageURL: body.HTMLURL}
	platformSuffix := fmt.Sprintf("%s_%s", runtime.GOOS, runtime.GOARCH)
	for _, asset := range body.Assets {
		switch {
		case asset.Name == "checksums.txt":
			rel.ChecksumsURL = asset.BrowserDownloadURL
		case rel.AssetName == "" && strings.Contains(asset.Name, platformSuffix):
			rel.AssetName = asset.Name
			rel.AssetURL = asset.BrowserDownloadURL
		}
	}
	return rel, nil
}

// Check queries GitHub Releases and returns the latest version tag
// and a download URL for the current platform.
func Check() (latestVersion, downloadURL string, err error) {
	rel, err := latestRelease()
	if err != nil {
		return "", "", err
	}
	downloadURL = rel.PageURL // fallback to release page
	if rel.AssetURL != "" {
		downloadURL = rel.AssetURL
	}
	return rel.Tag, downloadURL, nil
}

// IsNewer returns true if `latest` is strictly newer than `current`.
// Accepts versions in the format "v1.2.3" (the leading "v" is optional, extra
// pre-release suffixes are ignored). Returns false if either version can't be
// parsed or they're equal.
func IsNewer(latest, current string) bool {
	lp := parseVersion(latest)
	cp := parseVersion(current)
	if lp == nil || cp == nil {
		return false
	}
	for i := 0; i < 3; i++ {
		if lp[i] != cp[i] {
			return lp[i] > cp[i]
		}
	}
	return false
}

// parseVersion extracts major, minor, patch from a semver string.
// Returns nil if it can't parse.
func parseVersion(v string) []int {
	v = strings.TrimPrefix(strings.TrimSpace(v), "v")
	// Drop any pre-release/build suffix (everything after "-" or "+")
	for _, sep := range []string{"-", "+"} {
		if idx := strings.Index(v, sep); idx >= 0 {
			v = v[:idx]
		}
	}
	parts := strings.Split(v, ".")
	if len(parts) < 3 {
		return nil
	}
	out := make([]int, 3)
	for i := 0; i < 3; i++ {
		n, err := strconv.Atoi(parts[i])
		if err != nil {
			return nil
		}
		out[i] = n
	}
	return out
}
