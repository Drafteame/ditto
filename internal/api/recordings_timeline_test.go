package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"ditto/internal/adapter"
	"ditto/internal/recording"
)

func TestTimelineFromFramesKeepsRecordedGaps(t *testing.T) {
	frames := []recording.Frame{
		{TsMs: 1000, Channel: "/odds/1", Decoded: &adapter.Decoded{Alias: "oddsChange", PayloadJSON: json.RawMessage(`{"odds":2}`)}},
		{TsMs: 1250, Channel: "/bets/1", Decoded: &adapter.Decoded{TypeName: "bets.Settled", PayloadJSON: json.RawMessage(`{"won":true}`)}},
	}
	seq := timelineFromFrames(recording.Manifest{ID: "rec-1", Name: "Match"}, frames)
	if seq.Name != "Match (recorded)" || len(seq.Steps) != 2 {
		t.Fatalf("timeline = %+v", seq)
	}
	first, second := seq.Steps[0], seq.Steps[1]
	if first.DelayMs != 0 || first.Name != "oddsChange" || first.Channel != "/odds/1" || string(first.Payload) != `{"odds":2}` {
		t.Fatalf("first step = %+v", first)
	}
	if second.DelayMs != 250 || second.Name != "bets.Settled" || second.TypeName != "bets.Settled" || second.Channel != "/bets/1" {
		t.Fatalf("second step = %+v", second)
	}
}

func TestRecordingTimelineSavesOnlyBackendEvents(t *testing.T) {
	recorder, err := recording.NewRecorder(recording.Config{Dir: filepath.Join(t.TempDir(), "recordings"), Adapters: &adapter.Registry{}})
	if err != nil {
		t.Fatal(err)
	}
	manifest, err := recorder.Start("Match", "")
	if err != nil {
		t.Fatal(err)
	}
	api := &API{Deps: Deps{Recorder: recorder, Sequences: newTestSequenceRegistry(t)}}
	timeline := func() *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		api.routes().ServeHTTP(rec, localRequest(http.MethodPost, "/__ditto__/api/recordings/"+manifest.ID+"/timeline"))
		return rec
	}
	if rec := timeline(); rec.Code != http.StatusConflict {
		t.Fatalf("timeline of an active recording = %d %s, want 409", rec.Code, rec.Body)
	}

	for _, input := range []recording.Input{
		{Channel: "/odds/1", Direction: "upstream", Kind: "text", Data: []byte(`{"odds":2}`)},
		{Channel: "/odds/1", Direction: "local", Kind: "text", Data: []byte(`{"type":"subscribe"}`)},
		{Channel: "/odds/1", Direction: "upstream", Kind: "text", Data: []byte(`not json`)},
		{Channel: "/odds/1", Direction: "upstream", Kind: "text", Data: []byte(`{"odds":3}`)},
	} {
		recorder.Record(input)
	}
	if _, err := recorder.Stop(manifest.ID); err != nil {
		t.Fatal(err)
	}

	rec := timeline()
	if rec.Code != http.StatusCreated {
		t.Fatalf("timeline = %d %s, want 201", rec.Code, rec.Body)
	}
	var got recordingTimelineResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if got.Skipped != 2 || got.Truncated || len(got.Timeline.Steps) != 2 {
		t.Fatalf("response = %+v, want 2 steps and 2 skipped", got)
	}
	if string(got.Timeline.Steps[1].Payload) != `{"odds":3}` {
		t.Fatalf("second step payload = %s", got.Timeline.Steps[1].Payload)
	}
}
