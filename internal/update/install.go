package update

import (
	"archive/tar"
	"archive/zip"
	"bufio"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"
)

// appName is the file or bundle each release archive holds for goos.
func appName(goos string) string {
	switch goos {
	case "darwin":
		return "Ditto.app"
	case "windows":
		return "ditto.exe"
	default:
		return "ditto"
	}
}

// Target is what an update replaces: the .app bundle on macOS, otherwise the
// running executable.
func Target() (string, error) {
	exe, err := os.Executable()
	if err != nil {
		return "", err
	}
	exe, err = filepath.EvalSymlinks(exe)
	if err != nil {
		return "", err
	}
	return targetFor(exe), nil
}

func targetFor(exe string) string {
	const bundle = ".app" + string(filepath.Separator) + "Contents" + string(filepath.Separator) + "MacOS" + string(filepath.Separator)
	if i := strings.Index(exe, bundle); i >= 0 {
		return exe[:i+len(".app")]
	}
	return exe
}

// CanInstall reports whether an update can replace target: a macOS build
// must run from its .app bundle, and the folder holding target must be
// writable. An app macOS runs from a read-only copy (App Translocation) or
// one in a folder the user cannot write to fails the second check.
func CanInstall(target string) bool {
	if runtime.GOOS == "darwin" && !strings.HasSuffix(target, ".app") {
		return false
	}
	f, err := os.CreateTemp(filepath.Dir(target), ".ditto-write-check-")
	if err != nil {
		return false
	}
	_ = f.Close()
	_ = os.Remove(f.Name())
	return true
}

// RemoveOld deletes the copy the last update moved aside, once the new
// version is the one running.
func RemoveOld(target string) {
	_ = os.RemoveAll(target + ".old")
}

// Install downloads the latest release for this platform, checks it against
// the release's checksums.txt, and puts it in place of target. The current
// app is moved aside as target+".old" and put back if the swap fails. It
// returns the installed version.
func Install(target string) (string, error) {
	rel, err := latestRelease()
	if err != nil {
		return "", err
	}
	if rel.AssetURL == "" {
		return "", fmt.Errorf("release %s has no build for %s/%s", rel.Tag, runtime.GOOS, runtime.GOARCH)
	}
	if rel.ChecksumsURL == "" {
		return "", fmt.Errorf("release %s has no checksums.txt", rel.Tag)
	}
	want, err := expectedSum(rel.ChecksumsURL, rel.AssetName)
	if err != nil {
		return "", err
	}

	// Work next to target so the final rename stays on one filesystem.
	work, err := os.MkdirTemp(filepath.Dir(target), ".ditto-update-")
	if err != nil {
		return "", fmt.Errorf("preparing the update: %w", err)
	}
	defer func() { _ = os.RemoveAll(work) }()

	archive := filepath.Join(work, rel.AssetName)
	got, err := download(rel.AssetURL, archive)
	if err != nil {
		return "", err
	}
	if got != want {
		return "", fmt.Errorf("the download of %s is corrupt (checksum mismatch)", rel.AssetName)
	}

	unpacked := filepath.Join(work, "unpacked")
	if err := extract(archive, unpacked); err != nil {
		return "", fmt.Errorf("unpacking %s: %w", rel.AssetName, err)
	}
	newApp, err := find(unpacked, appName(runtime.GOOS))
	if err != nil {
		return "", err
	}
	if err := swap(target, newApp); err != nil {
		return "", err
	}
	return rel.Tag, nil
}

// expectedSum reads name's SHA-256 from a sha256sum-style checksums file.
func expectedSum(url, name string) (string, error) {
	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Get(url)
	if err != nil {
		return "", fmt.Errorf("downloading checksums: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("downloading checksums: status %d", resp.StatusCode)
	}
	scanner := bufio.NewScanner(resp.Body)
	for scanner.Scan() {
		fields := strings.Fields(scanner.Text())
		if len(fields) == 2 && strings.TrimPrefix(fields[1], "*") == name {
			return strings.ToLower(fields[0]), nil
		}
	}
	if err := scanner.Err(); err != nil {
		return "", fmt.Errorf("reading checksums: %w", err)
	}
	return "", fmt.Errorf("checksums.txt has no entry for %s", name)
}

// download saves url to path and returns its SHA-256.
func download(url, path string) (string, error) {
	client := &http.Client{Timeout: 10 * time.Minute}
	resp, err := client.Get(url)
	if err != nil {
		return "", fmt.Errorf("downloading the update: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("downloading the update: status %d", resp.StatusCode)
	}
	f, err := os.Create(path)
	if err != nil {
		return "", err
	}
	defer func() { _ = f.Close() }()
	h := sha256.New()
	if _, err := io.Copy(io.MultiWriter(f, h), resp.Body); err != nil {
		return "", fmt.Errorf("downloading the update: %w", err)
	}
	if err := f.Close(); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// extract unpacks a .zip or .tar.gz archive into dest. Entries that would
// land outside dest, and links, are refused.
func extract(archive, dest string) error {
	switch {
	case strings.HasSuffix(archive, ".zip"):
		return extractZip(archive, dest)
	case strings.HasSuffix(archive, ".tar.gz"):
		return extractTarGz(archive, dest)
	default:
		return fmt.Errorf("unknown archive type: %s", filepath.Base(archive))
	}
}

func extractZip(archive, dest string) error {
	r, err := zip.OpenReader(archive)
	if err != nil {
		return err
	}
	defer func() { _ = r.Close() }()
	for _, f := range r.File {
		// Windows tools may write backslashes.
		path, err := within(dest, strings.ReplaceAll(f.Name, `\`, "/"))
		if err != nil {
			return err
		}
		mode := f.Mode()
		switch {
		case mode.IsDir():
			if err := os.MkdirAll(path, 0o755); err != nil {
				return err
			}
		case mode.IsRegular():
			rc, err := f.Open()
			if err != nil {
				return err
			}
			err = writeFile(path, rc, mode.Perm())
			_ = rc.Close()
			if err != nil {
				return err
			}
		default:
			return fmt.Errorf("%s: unsupported entry type %s", f.Name, mode.Type())
		}
	}
	return nil
}

func extractTarGz(archive, dest string) error {
	f, err := os.Open(archive)
	if err != nil {
		return err
	}
	defer func() { _ = f.Close() }()
	gz, err := gzip.NewReader(f)
	if err != nil {
		return err
	}
	tr := tar.NewReader(gz)
	for {
		hdr, err := tr.Next()
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return err
		}
		path, err := within(dest, hdr.Name)
		if err != nil {
			return err
		}
		switch hdr.Typeflag {
		case tar.TypeDir:
			if err := os.MkdirAll(path, 0o755); err != nil {
				return err
			}
		case tar.TypeReg:
			if err := writeFile(path, tr, hdr.FileInfo().Mode().Perm()); err != nil {
				return err
			}
		default:
			return fmt.Errorf("%s: unsupported entry type %q", hdr.Name, hdr.Typeflag)
		}
	}
}

// within joins name onto dest, refusing names that climb out of it.
func within(dest, name string) (string, error) {
	path := filepath.Join(dest, filepath.FromSlash(name))
	if !strings.HasPrefix(path, dest+string(filepath.Separator)) {
		return "", fmt.Errorf("archive entry %q is outside the archive", name)
	}
	return path, nil
}

func writeFile(path string, r io.Reader, perm fs.FileMode) error {
	if perm == 0 {
		perm = 0o644 // archives made on Windows carry no permissions
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, perm|0o200)
	if err != nil {
		return err
	}
	if _, err := io.Copy(f, r); err != nil {
		_ = f.Close()
		return err
	}
	return f.Close()
}

// find returns the first file or folder under root called name.
func find(root, name string) (string, error) {
	var found string
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.Name() == name {
			found = path
			return fs.SkipAll
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	if found == "" {
		return "", fmt.Errorf("the update has no %s", name)
	}
	return found, nil
}

// swap moves target aside as target+".old" and newApp into its place,
// putting target back if that fails. A running executable can be renamed on
// every platform, Windows included.
func swap(target, newApp string) error {
	old := target + ".old"
	if err := os.RemoveAll(old); err != nil {
		return fmt.Errorf("removing the previous backup: %w", err)
	}
	if err := os.Rename(target, old); err != nil {
		return fmt.Errorf("moving the current app aside: %w", err)
	}
	if err := os.Rename(newApp, target); err != nil {
		if restoreErr := os.Rename(old, target); restoreErr != nil {
			return fmt.Errorf("installing the update: %w (putting the current app back also failed: %v)", err, restoreErr)
		}
		return fmt.Errorf("installing the update: %w", err)
	}
	return nil
}

// Relaunch starts a helper that waits for this process to exit and then
// opens target with args. The caller quits right after: starting the new
// version first would find the port still taken and move it to another one.
func Relaunch(target string, args []string) error {
	pid := strconv.Itoa(os.Getpid())
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "windows":
		script := "Wait-Process -Id " + pid + " -ErrorAction SilentlyContinue; Start-Process -FilePath " + psQuote(target)
		if len(args) > 0 {
			quoted := make([]string, len(args))
			for i, a := range args {
				quoted[i] = psQuote(a)
			}
			script += " -ArgumentList " + strings.Join(quoted, ",")
		}
		cmd = exec.Command("powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", script)
	case "darwin":
		const script = `pid=$1; app=$2; shift 2; while kill -0 "$pid" 2>/dev/null; do sleep 0.2; done; exec open "$app" --args "$@"`
		cmd = exec.Command("/bin/sh", append([]string{"-c", script, "sh", pid, target}, args...)...)
	default:
		const script = `pid=$1; app=$2; shift 2; while kill -0 "$pid" 2>/dev/null; do sleep 0.2; done; exec "$app" "$@"`
		cmd = exec.Command("/bin/sh", append([]string{"-c", script, "sh", pid, target}, args...)...)
	}
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("starting the new version: %w", err)
	}
	return cmd.Process.Release()
}

func psQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", "''") + "'"
}
