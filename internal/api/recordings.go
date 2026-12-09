package api

import (
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"sort"
	"strconv"

	"ditto/internal/recording"
	"ditto/internal/schema"
	"ditto/internal/sequence"
)

func (a *API) listRecordings(w http.ResponseWriter, r *http.Request) {
	items, err := a.Recorder.List()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"recordings": items, "active_id": a.Recorder.ActiveID()})
}

func (a *API) startRecording(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name        string `json:"name"`
		Description string `json:"description"`
	}
	if !readJSON(w, r, &req, true) {
		return
	}
	manifest, err := a.Recorder.Start(req.Name, req.Description)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, manifest)
}

func (a *API) getRecording(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	manifest, err := a.Recorder.Manifest(id)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, manifest)
}

func (a *API) deleteRecording(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := a.Recorder.Delete(id); err != nil {
		writeError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a *API) stopRecording(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	manifest, err := a.Recorder.Stop(id)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, manifest)
}

// recordingFrames returns a page of one channel's frames: ?channel=,
// ?offset= and ?limit=.
func (a *API) recordingFrames(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	query := r.URL.Query()
	offset, _ := strconv.Atoi(query.Get("offset"))
	limit, _ := strconv.Atoi(query.Get("limit"))
	frames, err := a.Recorder.Frames(id, query.Get("channel"), offset, limit)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"frames": frames, "offset": offset, "limit": limit})
}

func (a *API) listSchemaPacks(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"packs": a.Schemas.Packs()})
}

// uploadSchemaPack imports a .proto file or .zip pack sent as the "pack"
// field of a multipart form.
func (a *API) uploadSchemaPack(w http.ResponseWriter, r *http.Request) {
	r.Body = http.MaxBytesReader(w, r.Body, schema.MaxUploadBytes)
	if err := r.ParseMultipartForm(schema.MaxUploadBytes); err != nil {
		http.Error(w, "invalid multipart upload: "+err.Error(), statusFor(err))
		return
	}
	file, header, err := r.FormFile("pack")
	if err != nil {
		http.Error(w, `missing upload field "pack"`, http.StatusBadRequest)
		return
	}
	defer func() { _ = file.Close() }() // read-only
	pack, err := a.Schemas.Import(header.Filename, file)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, pack)
}

func (a *API) deleteSchemaPack(w http.ResponseWriter, r *http.Request) {
	if err := a.Schemas.DeletePack(r.PathValue("id")); err != nil {
		writeError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a *API) listSchemaTypes(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"types": a.Schemas.Types()})
}

// maxTimelineSteps caps a timeline made from a recording.
const maxTimelineSteps = 500

type recordingTimelineResponse struct {
	Timeline sequence.Sequence `json:"timeline"`
	// Skipped counts frames left out: Ditto's own and the app's frames,
	// control frames and frames without a decoded payload.
	Skipped int `json:"skipped"`
	// Truncated is set when the recording had more than maxTimelineSteps
	// backend events; the timeline keeps the first ones.
	Truncated bool `json:"truncated"`
}

// recordingTimeline saves a stopped recording's backend events, on every
// channel, as a timeline of inline steps that keep the recorded gaps.
func (a *API) recordingTimeline(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	manifest, err := a.Recorder.Manifest(id)
	if err != nil {
		writeError(w, err)
		return
	}
	if manifest.StoppedAt == nil {
		writeError(w, fmt.Errorf("%w: stop the recording first", recording.ErrActive))
		return
	}
	var frames []recording.Frame
	skipped, truncated := 0, false
	for _, ch := range manifest.Channels {
		kept := 0
		err := a.Recorder.Scan(id, ch.Channel, func(frame recording.Frame) bool {
			if !isBackendEvent(frame) {
				skipped++
				return true
			}
			if kept == maxTimelineSteps {
				truncated = true
				return false
			}
			frames = append(frames, frame)
			kept++
			return true
		})
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			writeError(w, err)
			return
		}
	}
	if len(frames) == 0 {
		http.Error(w, "the recording has no backend events with a decoded payload", http.StatusBadRequest)
		return
	}
	sort.SliceStable(frames, func(i, j int) bool { return frames[i].TsMs < frames[j].TsMs })
	if len(frames) > maxTimelineSteps {
		frames, truncated = frames[:maxTimelineSteps], true
	}
	created, err := a.Sequences.Create(timelineFromFrames(manifest, frames))
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, recordingTimelineResponse{Timeline: created, Skipped: skipped, Truncated: truncated})
}

// isBackendEvent reports whether frame came from the real backend and
// carries a payload to send again.
func isBackendEvent(frame recording.Frame) bool {
	return frame.Direction == "upstream" && frame.Decoded != nil && len(frame.Decoded.PayloadJSON) > 0
}

// timelineFromFrames turns frames, sorted by time, into inline steps; each
// step waits the gap since the previous frame.
func timelineFromFrames(manifest recording.Manifest, frames []recording.Frame) sequence.Sequence {
	steps := make([]sequence.Step, 0, len(frames))
	for i, frame := range frames {
		delay := int64(0)
		if i > 0 {
			delay = frame.TsMs - frames[i-1].TsMs
		}
		name := frame.Decoded.Alias
		if name == "" {
			name = frame.Decoded.TypeName
		}
		steps = append(steps, sequence.Step{
			Name: name, DelayMs: max(delay, 0), Channel: frame.Channel,
			TypeName: frame.Decoded.TypeName, Payload: frame.Decoded.PayloadJSON,
		})
	}
	return sequence.Sequence{
		Name:        manifest.Name + " (recorded)",
		Description: "Backend events from recording " + manifest.ID,
		OnEnd:       "stay",
		Steps:       steps,
	}
}
