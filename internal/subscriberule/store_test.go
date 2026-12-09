package subscriberule

import (
	"errors"
	"slices"
	"testing"
)

func TestMatches(t *testing.T) {
	cases := []struct {
		pattern, channel string
		want             bool
	}{
		{"/odds/match-1", "/odds/match-1", true},
		{"/odds/match-1", "/odds/match-2", false},
		{"/odds/*", "/odds/match-2", true},
		{"/odds/*", "/bets/1", false},
		{"*", "/anything", true},
	}
	for _, c := range cases {
		if got := Matches(c.pattern, c.channel); got != c.want {
			t.Errorf("Matches(%q, %q) = %v, want %v", c.pattern, c.channel, got, c.want)
		}
	}
}

func TestStoreSavesValidatesAndReloads(t *testing.T) {
	dir := t.TempDir()
	store, err := NewStore(dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, bad := range []Rule{
		{Channel: "", EventID: "e"},
		{Channel: "/a", EventID: "e", TimelineID: "t"},
		{Channel: "/a"},
		{Channel: "/a*/b", EventID: "e"},
	} {
		if _, err := store.Save(bad); err == nil {
			t.Errorf("Save(%+v) succeeded, want an error", bad)
		}
	}
	rule, err := store.Save(Rule{Channel: " /odds/* ", EventID: "odds-change", Enabled: true})
	if err != nil {
		t.Fatal(err)
	}
	if rule.ID == "" || rule.Channel != "/odds/*" {
		t.Fatalf("saved rule = %+v", rule)
	}
	rule.Enabled = false
	if _, err := store.Save(rule); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Save(Rule{ID: "missing", Channel: "/a", EventID: "e"}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("Save(unknown id) error = %v, want ErrNotFound", err)
	}

	reloaded, err := NewStore(dir, nil)
	if err != nil {
		t.Fatal(err)
	}
	if got := reloaded.List(); len(got) != 1 || got[0] != rule {
		t.Fatalf("reloaded rules = %+v, want [%+v]", got, rule)
	}
	if err := reloaded.Delete(rule.ID); err != nil {
		t.Fatal(err)
	}
	if err := reloaded.Delete(rule.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("second Delete error = %v, want ErrNotFound", err)
	}
}

func TestFireRunsEnabledMatchingRulesInOrder(t *testing.T) {
	store, err := NewStore(t.TempDir(), nil)
	if err != nil {
		t.Fatal(err)
	}
	for _, rule := range []Rule{
		{Channel: "/odds/*", EventID: "snapshot", Enabled: true},
		{Channel: "/odds/match-1", TimelineID: "match-flow", Enabled: true},
		{Channel: "/odds/*", EventID: "disabled", Enabled: false},
		{Channel: "/bets/*", EventID: "other", Enabled: true},
	} {
		if _, err := store.Save(rule); err != nil {
			t.Fatal(err)
		}
	}
	var ran []string
	store.Fire("/odds/match-1", Actions{
		SendEvent:    func(id, channel string) error { ran = append(ran, "event:"+id+"@"+channel); return nil },
		PlayTimeline: func(id string) error { ran = append(ran, "timeline:"+id); return nil },
	})
	want := []string{"event:snapshot@/odds/match-1", "timeline:match-flow"}
	if !slices.Equal(ran, want) {
		t.Fatalf("ran %v, want %v", ran, want)
	}
}
