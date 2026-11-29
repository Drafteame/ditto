package httpmock

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"

	"ditto/internal/jsonfile"
)

// ErrNotFound is returned for an unknown mock ID.
var ErrNotFound = errors.New("mock not found")

// Store holds the mocks loaded from one directory, one JSON file per mock,
// and keeps each sequence mock's position in memory. A mock's ID is its
// file name (Source).
type Store struct {
	mu         sync.RWMutex
	mocks      []Mock
	loadErrors []string
	dir        string
}

// NewStore returns an empty store for dir; call Load to read it.
func NewStore(dir string) *Store {
	return &Store{dir: dir}
}

// Load replaces the store's mocks with the files in dir. A file that can't
// be read or parsed is skipped and reported by LoadErrors, so one bad file
// doesn't hide the rest. When several enabled mocks share method, path and
// conditions, the first in file order stays enabled.
func (s *Store) Load() error {
	s.mu.Lock()
	defer s.mu.Unlock()

	mocks, loadErrors, err := loadMocksFromDir(s.dir)
	if err != nil {
		return err
	}
	s.mocks, s.loadErrors = mocks, loadErrors
	for i := range s.mocks {
		for j := i + 1; j < len(s.mocks); j++ {
			if s.mocks[i].Enabled && s.mocks[j].Enabled && sameRoute(s.mocks[i], s.mocks[j]) {
				s.mocks[j].Enabled = false
			}
		}
	}
	return nil
}

// LoadErrors describes the files the last Load skipped, one per entry.
func (s *Store) LoadErrors() []string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return slices.Clone(s.loadErrors)
}

// findBestLocked returns the index of the best matching enabled mock, or -1.
// Caller must hold s.mu (read or write).
func (s *Store) findBestLocked(r *http.Request, reqBody []byte) int {
	bestIdx := -1
	bestScore := -1
	bestPathScore := -1
	for i := range s.mocks {
		m := &s.mocks[i]
		if !m.Enabled {
			continue
		}
		if !strings.EqualFold(m.Method, r.Method) || !matchPath(m.Path, r.URL.Path) {
			continue
		}
		if !matchConditions(m.Match, r, reqBody) {
			continue
		}
		score := m.Match.Specificity()
		pathScore := pathSpecificity(m.Path)
		if score > bestScore || (score == bestScore && pathScore > bestPathScore) {
			bestIdx = i
			bestScore = score
			bestPathScore = pathScore
		}
	}
	return bestIdx
}

// Resolved is a snapshot of what to send for one matched request.
type Resolved struct {
	Status  int
	Headers map[string]string
	Body    []byte
	DelayMs int
	// MockID is the Source of the mock that matched.
	MockID string
	// Sequence-only fields; zero-valued when not a sequence response.
	IsSequence   bool
	SequenceStep int // 1-based step that was served; 0 for reset-fallback
	SequenceLen  int
}

// Resolve finds the best matching mock and returns a response snapshot.
// For sequence mocks, it advances the in-memory counter atomically.
// Returns nil if no mock matches.
func (s *Store) Resolve(r *http.Request, reqBody []byte) *Resolved {
	s.mu.Lock()
	defer s.mu.Unlock()

	idx := s.findBestLocked(r, reqBody)
	if idx < 0 {
		return nil
	}
	m := &s.mocks[idx]

	if !m.IsSequence() {
		return &Resolved{
			Status:  m.Status,
			Headers: m.Headers,
			Body:    m.RawBody,
			DelayMs: m.DelayMs,
			MockID:  m.Source,
		}
	}

	seq := m.Sequence
	n := len(seq.Steps)
	cur := seq.CurrentStep

	// On reset mode, once we've exhausted all steps, serve the static body
	// once and then start over from step 0.
	if seq.OnEnd == "reset" && cur >= n {
		seq.CurrentStep = 0
		return &Resolved{
			Status:       m.Status,
			Headers:      m.Headers,
			Body:         m.RawBody,
			DelayMs:      m.DelayMs,
			MockID:       m.Source,
			IsSequence:   true,
			SequenceStep: 0, // fall-back call between cycles
			SequenceLen:  n,
		}
	}

	// On proxy mode, once we've exhausted all steps, stop resolving this mock
	// so the request can fall through to the real backend target.
	if seq.OnEnd == "proxy" && cur >= n {
		return nil
	}

	// Clamp in case state is out of range (e.g., steps shrank since last call).
	if cur < 0 || cur >= n {
		cur = 0
		seq.CurrentStep = 0
	}

	step := seq.Steps[cur]
	served := cur + 1 // 1-based for logging

	next := cur + 1
	switch seq.OnEnd {
	case "stay":
		if next >= n {
			next = n - 1
		}
	case "reset", "proxy":
		// Let next reach n; the following call serves the static fallback or
		// falls through to the real backend, depending on the mode.
	default: // "loop" and unknown modes
		if next >= n {
			next = 0
		}
	}
	seq.CurrentStep = next

	body := step.Body
	if len(body) == 0 {
		body = []byte("null")
	}
	status := step.Status
	if status == 0 {
		status = m.Status
	}

	return &Resolved{
		Status:       status,
		Headers:      step.Headers,
		Body:         body,
		DelayMs:      step.DelayMs,
		MockID:       m.Source,
		IsSequence:   true,
		SequenceStep: served,
		SequenceLen:  n,
	}
}

// NearMiss is a mock for a request's path that did not answer it, and why.
type NearMiss struct {
	MockID string
	Reason string
}

// maxNearMisses caps how many near misses NearMisses reports.
const maxNearMisses = 5

// NearMisses explains why the mocks whose path matches r did not answer it:
// another method, disabled, a failed match condition, or a finished
// sequence that passes requests through. Call it when Resolve returned nil.
func (s *Store) NearMisses(r *http.Request, reqBody []byte) []NearMiss {
	s.mu.RLock()
	defer s.mu.RUnlock()

	var misses []NearMiss
	for i := range s.mocks {
		m := &s.mocks[i]
		if !matchPath(m.Path, r.URL.Path) {
			continue
		}
		var reason string
		switch {
		case !strings.EqualFold(m.Method, r.Method):
			reason = fmt.Sprintf("answers %s, not %s", strings.ToUpper(m.Method), r.Method)
		case !m.Enabled:
			reason = "is disabled"
		default:
			reason = conditionMismatch(m.Match, r, reqBody)
			if reason == "" && m.IsSequence() && m.Sequence.OnEnd == "proxy" && m.Sequence.CurrentStep >= len(m.Sequence.Steps) {
				reason = "finished its sequence and now passes requests through"
			}
		}
		if reason == "" {
			continue
		}
		misses = append(misses, NearMiss{MockID: m.Source, Reason: reason})
		if len(misses) == maxNearMisses {
			break
		}
	}
	return misses
}

// ResetSequence moves the sequence mock id back to its first step. It
// returns false when there is no such mock or it is not a sequence.
func (s *Store) ResetSequence(id string) bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	i := s.indexLocked(id)
	if i < 0 || s.mocks[i].Sequence == nil {
		return false
	}
	s.mocks[i].Sequence.CurrentStep = 0
	return true
}

// All returns a copy of every mock in load order.
func (s *Store) All() []Mock {
	s.mu.RLock()
	defer s.mu.RUnlock()

	result := make([]Mock, len(s.mocks))
	copy(result, s.mocks)
	return result
}

// Toggle flips mock id's enabled state and saves it. Enabling it disables
// any other mock with the same method, path and match conditions; their IDs
// are returned.
func (s *Store) Toggle(id string) ([]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	i := s.indexLocked(id)
	if i < 0 {
		return nil, ErrNotFound
	}
	mock := s.mocks[i]
	mock.Enabled = !mock.Enabled
	if err := writeMockFile(s.dir, mock); err != nil {
		return nil, err
	}
	s.mocks[i].Enabled = mock.Enabled
	return s.disableDuplicatesLocked(i), nil
}

// Count returns the number of mocks.
func (s *Store) Count() int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return len(s.mocks)
}

// Create validates, enables and saves a new mock, returning the IDs of
// mocks it disabled because they had the same method, path and conditions.
// Without a Source, the file name is derived from the method and path.
func (s *Store) Create(mock Mock) ([]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if err := validateMock(&mock); err != nil {
		return nil, err
	}
	mock.Enabled = true
	if mock.Source == "" {
		mock.Source = generateFilename(mock.Method, mock.Path, s.mocks)
	} else if s.indexLocked(mock.Source) >= 0 {
		return nil, fmt.Errorf("a mock named %q already exists", mock.Source)
	}

	if err := writeMockFile(s.dir, mock); err != nil {
		return nil, err
	}

	s.mocks = append(s.mocks, mock)
	return s.disableDuplicatesLocked(len(s.mocks) - 1), nil
}

// Update replaces mock id, keeping its enabled state and sequence position,
// and returns the IDs of duplicates it disabled. A different Source renames
// the mock's file.
func (s *Store) Update(id string, mock Mock) ([]string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	i := s.indexLocked(id)
	if i < 0 {
		return nil, ErrNotFound
	}
	if err := validateMock(&mock); err != nil {
		return nil, err
	}
	current := s.mocks[i]
	mock.Enabled = current.Enabled

	// Preserve in-memory sequence cursor across edits so callers aren't
	// surprised by a reset mid-flow. If the step count shrank below the
	// saved cursor, Resolve clamps it on the next call.
	if mock.Sequence != nil && current.Sequence != nil {
		mock.Sequence.CurrentStep = current.Sequence.CurrentStep
	}

	if mock.Source == "" {
		mock.Source = current.Source
	}
	if mock.Source != current.Source {
		if s.indexLocked(mock.Source) >= 0 {
			return nil, fmt.Errorf("a mock named %q already exists", mock.Source)
		}
		oldPath := filepath.Join(s.dir, current.Source)
		if err := os.Remove(oldPath); err != nil && !os.IsNotExist(err) {
			return nil, fmt.Errorf("renaming %s: %w", current.Source, err)
		}
	}

	if err := writeMockFile(s.dir, mock); err != nil {
		return nil, err
	}

	s.mocks[i] = mock
	return s.disableDuplicatesLocked(i), nil
}

// Delete removes mock id and its file.
func (s *Store) Delete(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	i := s.indexLocked(id)
	if i < 0 {
		return ErrNotFound
	}

	filePath := filepath.Join(s.dir, s.mocks[i].Source)
	if err := os.Remove(filePath); err != nil && !os.IsNotExist(err) {
		return fmt.Errorf("deleting %s: %w", filePath, err)
	}

	s.mocks = slices.Delete(s.mocks, i, i+1)
	return nil
}

// indexLocked returns the position of mock id, or -1. The caller holds s.mu.
func (s *Store) indexLocked(id string) int {
	return slices.IndexFunc(s.mocks, func(m Mock) bool { return m.Source == id })
}

// validateMock checks the fields a mock needs and fills in defaults. A
// Source must be a plain .json file name: it names the mock's file inside
// the store directory.
func validateMock(mock *Mock) error {
	if mock.Method == "" || mock.Path == "" {
		return fmt.Errorf("method and path are required")
	}
	if !strings.HasPrefix(mock.Path, "/") {
		return fmt.Errorf("path %q must start with / (no scheme or host)", mock.Path)
	}
	if strings.Contains(mock.Path, "?") {
		return fmt.Errorf("path %q must not contain a query string; add query parameters as match conditions", mock.Path)
	}
	if mock.Status != 0 && (mock.Status < 100 || mock.Status > 599) {
		return fmt.Errorf("status %d must be between 100 and 599", mock.Status)
	}
	for _, step := range sequenceSteps(mock) {
		if step.Status != 0 && (step.Status < 100 || step.Status > 599) {
			return fmt.Errorf("sequence step status %d must be between 100 and 599", step.Status)
		}
	}
	if src := mock.Source; src != "" &&
		(src != filepath.Base(src) || strings.ContainsAny(src, `/\`) || !strings.HasSuffix(src, ".json") || src == ".json") {
		return fmt.Errorf("source %q must be a .json file name", src)
	}
	if mock.Status == 0 {
		mock.Status = 200
	}
	mock.RawBody = []byte(mock.Body)
	return nil
}

// disableDuplicatesLocked disables and saves every other enabled mock with
// the same method, path and match conditions as the enabled mock at i,
// returning their IDs. The caller holds s.mu.
func (s *Store) disableDuplicatesLocked(i int) []string {
	active := s.mocks[i]
	if !active.Enabled {
		return nil
	}

	var disabled []string
	for j := range s.mocks {
		if j == i || !s.mocks[j].Enabled || !sameRoute(s.mocks[j], active) {
			continue
		}
		s.mocks[j].Enabled = false
		if err := writeMockFile(s.dir, s.mocks[j]); err != nil {
			slog.Warn("saving a disabled duplicate mock failed", "mock", s.mocks[j].Source, "err", err)
		}
		disabled = append(disabled, s.mocks[j].Source)
	}
	return disabled
}

// sameRoute reports whether a and b answer the same requests: same method,
// path and match conditions.
func sameRoute(a, b Mock) bool {
	return strings.EqualFold(a.Method, b.Method) && a.Path == b.Path && a.Match.Equals(b.Match)
}

func sequenceSteps(mock *Mock) []Step {
	if mock.Sequence == nil {
		return nil
	}
	return mock.Sequence.Steps
}

func generateFilename(method, path string, existing []Mock) string {
	clean := strings.ReplaceAll(path, "/", "_")
	clean = strings.TrimPrefix(clean, "_")
	if clean == "" {
		clean = "root"
	}
	base := fmt.Sprintf("%s_%s", strings.ToLower(method), clean)
	name := base + ".json"

	taken := make(map[string]bool, len(existing))
	for _, m := range existing {
		taken[m.Source] = true
	}

	for i := 2; taken[name]; i++ {
		name = fmt.Sprintf("%s_%d.json", base, i)
	}
	return name
}

func writeMockFile(dir string, mock Mock) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("creating mocks dir: %w", err)
	}

	fileData := struct {
		Method       string            `json:"method"`
		Path         string            `json:"path"`
		Status       int               `json:"status"`
		Headers      map[string]string `json:"headers,omitempty"`
		Body         json.RawMessage   `json:"body"`
		DelayMs      int               `json:"delay_ms,omitempty"`
		Match        *Match            `json:"match,omitempty"`
		ResponseMode string            `json:"response_mode,omitempty"`
		Sequence     *Sequence         `json:"sequence,omitempty"`
		Disabled     bool              `json:"disabled,omitempty"`
	}{
		Method:       mock.Method,
		Path:         mock.Path,
		Status:       mock.Status,
		Headers:      mock.Headers,
		Body:         mock.Body,
		DelayMs:      mock.DelayMs,
		ResponseMode: mock.ResponseMode,
		Disabled:     !mock.Enabled,
	}
	if mock.Sequence != nil {
		seqCopy := *mock.Sequence
		seqCopy.CurrentStep = 0 // never persist in-memory cursor to disk
		fileData.Sequence = &seqCopy
	}
	if !mock.Match.IsEmpty() {
		fileData.Match = &mock.Match
	}

	data, err := json.MarshalIndent(fileData, "", "  ")
	if err != nil {
		return fmt.Errorf("marshaling mock: %w", err)
	}

	filePath := filepath.Join(dir, mock.Source)
	return jsonfile.WriteAtomic(filePath, data, 0o644)
}

// loadMocksFromDir reads every *.json mock in dir. Files that can't be read
// or aren't valid mocks are skipped and described in the second result; the
// error is only for a directory that can't be listed.
func loadMocksFromDir(dir string) ([]Mock, []string, error) {
	if _, err := os.Stat(dir); os.IsNotExist(err) {
		return nil, nil, nil
	}

	files, err := filepath.Glob(filepath.Join(dir, "*.json"))
	if err != nil {
		return nil, nil, err
	}

	var mocks []Mock
	var loadErrors []string
	for _, file := range files {
		mock, err := loadMockFile(file)
		if err != nil {
			slog.Warn("skipping mock file", "file", file, "err", err)
			loadErrors = append(loadErrors, fmt.Sprintf("%s: %v", filepath.Base(file), err))
			continue
		}
		mocks = append(mocks, mock)
	}
	return mocks, loadErrors, nil
}

func loadMockFile(file string) (Mock, error) {
	data, err := os.ReadFile(file)
	if err != nil {
		return Mock{}, err
	}
	var stored struct {
		Mock
		Disabled bool `json:"disabled"`
	}
	if err := json.Unmarshal(data, &stored); err != nil {
		return Mock{}, fmt.Errorf("invalid JSON: %w", err)
	}
	mock := stored.Mock
	if mock.Method == "" || mock.Path == "" {
		return Mock{}, fmt.Errorf("method and path are required")
	}
	if mock.Status == 0 {
		mock.Status = 200
	}
	mock.RawBody = []byte(mock.Body)
	mock.Enabled = !stored.Disabled
	mock.Source = filepath.Base(file)
	return mock, nil
}
