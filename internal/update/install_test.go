package update

import (
	"archive/tar"
	"archive/zip"
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

const testTag = "v9.9.9"

// appFile is the executable inside the installed app at target.
func appFile(target string) string {
	if runtime.GOOS == "darwin" {
		return filepath.Join(target, "Contents", "MacOS", "ditto")
	}
	return target
}

// installedApp makes an app holding "old" the way a release installs it.
func installedApp(t *testing.T) string {
	t.Helper()
	target := filepath.Join(t.TempDir(), appName(runtime.GOOS))
	if err := os.MkdirAll(filepath.Dir(appFile(target)), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(appFile(target), []byte("old"), 0o755); err != nil {
		t.Fatal(err)
	}
	return target
}

// releaseArchive packs an app holding "new" the way release.yml does for
// this platform, and returns the asset name and bytes.
func releaseArchive(t *testing.T) (string, []byte) {
	t.Helper()
	base := "ditto_" + testTag + "_" + runtime.GOOS + "_" + runtime.GOARCH
	inner := base + "/" + appName(runtime.GOOS)
	if runtime.GOOS == "darwin" {
		inner += "/Contents/MacOS/ditto"
	}
	var buf bytes.Buffer
	if runtime.GOOS == "linux" {
		gz := gzip.NewWriter(&buf)
		tw := tar.NewWriter(gz)
		for _, hdr := range []*tar.Header{
			{Name: base + "/", Typeflag: tar.TypeDir, Mode: 0o755},
			{Name: inner, Typeflag: tar.TypeReg, Mode: 0o755, Size: 3},
		} {
			if err := tw.WriteHeader(hdr); err != nil {
				t.Fatal(err)
			}
		}
		_, _ = tw.Write([]byte("new"))
		_ = tw.Close()
		_ = gz.Close()
		return base + ".tar.gz", buf.Bytes()
	}
	zw := zip.NewWriter(&buf)
	hdr := &zip.FileHeader{Name: inner, Method: zip.Deflate}
	hdr.SetMode(0o755)
	w, err := zw.CreateHeader(hdr)
	if err != nil {
		t.Fatal(err)
	}
	_, _ = w.Write([]byte("new"))
	_ = zw.Close()
	return base + ".zip", buf.Bytes()
}

// fakeRelease serves a latest release with archive and a checksums.txt
// stating sum for it, and points releasesURL at it.
func fakeRelease(t *testing.T, name string, archive []byte, sum string) {
	t.Helper()
	mux := http.NewServeMux()
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	mux.HandleFunc("/latest", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{
			"tag_name": testTag,
			"html_url": srv.URL + "/page",
			"assets": []map[string]string{
				{"name": name, "browser_download_url": srv.URL + "/asset"},
				{"name": "checksums.txt", "browser_download_url": srv.URL + "/checksums"},
			},
		})
	})
	mux.HandleFunc("/asset", func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write(archive) })
	mux.HandleFunc("/checksums", func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte("0000  other.zip\n" + sum + "  " + name + "\n"))
	})
	old := releasesURL
	releasesURL = srv.URL + "/latest"
	t.Cleanup(func() { releasesURL = old })
}

func sha(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func TestInstallReplacesTheAppWithTheVerifiedRelease(t *testing.T) {
	name, archive := releaseArchive(t)
	fakeRelease(t, name, archive, sha(archive))
	target := installedApp(t)

	version, err := Install(target)
	if err != nil {
		t.Fatal(err)
	}
	if version != testTag {
		t.Errorf("version = %q, want %q", version, testTag)
	}
	if got, _ := os.ReadFile(appFile(target)); string(got) != "new" {
		t.Errorf("installed app holds %q, want the new release", got)
	}
	if got, _ := os.ReadFile(appFile(target + ".old")); string(got) != "old" {
		t.Errorf("backup holds %q, want the old app", got)
	}
	if runtime.GOOS != "windows" {
		if info, err := os.Stat(appFile(target)); err != nil || info.Mode().Perm()&0o100 == 0 {
			t.Errorf("installed executable lost its exec bit: %v %v", info.Mode(), err)
		}
	}
	assertOnlyAppAndBackup(t, target)

	RemoveOld(target)
	if _, err := os.Stat(target + ".old"); !os.IsNotExist(err) {
		t.Errorf("RemoveOld left the backup: %v", err)
	}
}

func TestInstallRefusesACorruptDownload(t *testing.T) {
	name, archive := releaseArchive(t)
	fakeRelease(t, name, archive, sha([]byte("something else")))
	target := installedApp(t)

	if _, err := Install(target); err == nil || !strings.Contains(err.Error(), "checksum") {
		t.Fatalf("Install error = %v, want a checksum mismatch", err)
	}
	if got, _ := os.ReadFile(appFile(target)); string(got) != "old" {
		t.Errorf("app holds %q after a failed update, want it untouched", got)
	}
	if _, err := os.Stat(target + ".old"); !os.IsNotExist(err) {
		t.Errorf("a failed update left a backup: %v", err)
	}
	assertOnlyApp(t, target)
}

// assertOnlyAppAndBackup checks no download or unpack folder is left next
// to the app.
func assertOnlyAppAndBackup(t *testing.T, target string) {
	t.Helper()
	assertDir(t, target, filepath.Base(target), filepath.Base(target)+".old")
}

func assertOnlyApp(t *testing.T, target string) {
	t.Helper()
	assertDir(t, target, filepath.Base(target))
}

func assertDir(t *testing.T, target string, want ...string) {
	t.Helper()
	entries, err := os.ReadDir(filepath.Dir(target))
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, e := range entries {
		got = append(got, e.Name())
	}
	if strings.Join(got, ",") != strings.Join(want, ",") {
		t.Errorf("folder holds %v, want %v", got, want)
	}
}

func TestExtractRefusesEntriesOutsideTheArchive(t *testing.T) {
	dir := t.TempDir()
	archive := filepath.Join(dir, "evil.zip")
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	w, _ := zw.Create("../escaped")
	_, _ = w.Write([]byte("x"))
	_ = zw.Close()
	if err := os.WriteFile(archive, buf.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := extract(archive, filepath.Join(dir, "out")); err == nil {
		t.Fatal("extract accepted an entry outside the archive")
	}
	if _, err := os.Stat(filepath.Join(dir, "escaped")); !os.IsNotExist(err) {
		t.Errorf("the entry was written outside: %v", err)
	}
}

func TestSwapPutsTheAppBackWhenTheNewOneCannotMove(t *testing.T) {
	target := installedApp(t)
	if err := swap(target, filepath.Join(t.TempDir(), "missing")); err == nil {
		t.Fatal("swap succeeded without a new app")
	}
	if got, _ := os.ReadFile(appFile(target)); string(got) != "old" {
		t.Errorf("app holds %q, want it put back", got)
	}
	assertOnlyApp(t, target)
}

func TestTargetIsTheBundleOnMacOS(t *testing.T) {
	sep := string(filepath.Separator)
	bundle := sep + filepath.Join("Applications", "Ditto.app")
	if got := targetFor(filepath.Join(bundle, "Contents", "MacOS", "ditto")); got != bundle {
		t.Errorf("targetFor(bundle exe) = %q, want %q", got, bundle)
	}
	plain := sep + filepath.Join("usr", "local", "bin", "ditto")
	if got := targetFor(plain); got != plain {
		t.Errorf("targetFor(plain exe) = %q, want it unchanged", got)
	}
}
