// Package subscriberule stores the rules that answer an app's subscribe:
// when an app subscribes to a channel that matches a rule, Ditto sends the
// rule's saved event to that channel or plays its timeline. Rules persist
// to one state file.
package subscriberule

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"ditto/internal/eventlog"
	"ditto/internal/jsonfile"
)

// ErrNotFound is returned for a rule ID that is not stored.
var ErrNotFound = errors.New("subscribe rule not found")

// Rule answers subscribes to Channel with either a saved event (EventID)
// or a timeline (TimelineID).
type Rule struct {
	ID string `json:"id"`
	// Channel is an exact channel, or a prefix ending in * (/odds/*).
	Channel    string `json:"channel"`
	EventID    string `json:"event_id,omitempty"`
	TimelineID string `json:"timeline_id,omitempty"`
	Enabled    bool   `json:"enabled"`
}

// Matches reports whether channel matches pattern: equal, or starting with
// what comes before a trailing *.
func Matches(pattern, channel string) bool {
	if prefix, ok := strings.CutSuffix(pattern, "*"); ok {
		return strings.HasPrefix(channel, prefix)
	}
	return pattern == channel
}

// Actions carry out a rule: send a saved event to the subscribed channel,
// or play a timeline.
type Actions struct {
	SendEvent    func(eventID, channel string) error
	PlayTimeline func(timelineID string) error
}

type state struct {
	Rules []Rule `json:"rules"`
}

// Store holds the rules in creation order. It is safe for concurrent use.
type Store struct {
	mu    sync.RWMutex
	path  string
	rules []Rule
	bus   *eventlog.Bus
}

// NewStore loads the rules stored in dir. bus may be nil, which disables
// the RULE log events.
func NewStore(dir string, bus *eventlog.Bus) (*Store, error) {
	if strings.TrimSpace(dir) == "" {
		return nil, fmt.Errorf("subscribe rules dir is required")
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	s := &Store{path: filepath.Join(dir, "state.json"), bus: bus}
	data, err := os.ReadFile(s.path)
	if os.IsNotExist(err) {
		return s, nil
	}
	if err != nil {
		return nil, err
	}
	var st state
	if err := json.Unmarshal(data, &st); err != nil {
		return nil, fmt.Errorf("load subscribe rules: %w", err)
	}
	for _, rule := range st.Rules {
		if validate(&rule) == nil && jsonfile.ValidID(rule.ID) {
			s.rules = append(s.rules, rule)
		}
	}
	return s, nil
}

// List returns every rule.
func (s *Store) List() []Rule {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return append([]Rule{}, s.rules...)
}

// Save validates and stores rule: a new one when its ID is empty, else a
// replacement for the stored rule with that ID.
func (s *Store) Save(rule Rule) (Rule, error) {
	if err := validate(&rule); err != nil {
		return Rule{}, err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	rules := append([]Rule{}, s.rules...)
	if rule.ID == "" {
		rule.ID = jsonfile.HashedID(rule.Channel, "rule", fmt.Sprintf("%s\n%d", rule.Channel, time.Now().UnixNano()))
		rules = append(rules, rule)
	} else {
		i := indexOf(rules, rule.ID)
		if i < 0 {
			return Rule{}, fmt.Errorf("%w: %q", ErrNotFound, rule.ID)
		}
		rules[i] = rule
	}
	if err := s.write(rules); err != nil {
		return Rule{}, err
	}
	s.rules = rules
	return rule, nil
}

// Delete removes the rule with id.
func (s *Store) Delete(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	i := indexOf(s.rules, id)
	if i < 0 {
		return fmt.Errorf("%w: %q", ErrNotFound, id)
	}
	rules := append(append([]Rule{}, s.rules[:i]...), s.rules[i+1:]...)
	if err := s.write(rules); err != nil {
		return err
	}
	s.rules = rules
	return nil
}

// Fire runs every enabled rule that matches channel, in order, and logs
// each run as a RULE event.
func (s *Store) Fire(channel string, act Actions) {
	for _, rule := range s.List() {
		if !rule.Enabled || !Matches(rule.Channel, channel) {
			continue
		}
		var err error
		what := ""
		if rule.EventID != "" {
			what = "sent saved event " + rule.EventID
			err = act.SendEvent(rule.EventID, channel)
		} else {
			what = "played timeline " + rule.TimelineID
			err = act.PlayTimeline(rule.TimelineID)
		}
		s.publish(rule, channel, what, err)
	}
}

func (s *Store) publish(rule Rule, channel, what string, err error) {
	if s.bus == nil {
		return
	}
	event := eventlog.Event{
		Type: "SOCKET", Method: "RULE", Path: channel, Channel: channel,
		Status: http.StatusOK, Source: "rule:" + rule.ID,
		ResponseBody: fmt.Sprintf("subscribe to %s matched %s: %s", channel, rule.Channel, what),
	}
	if err != nil {
		event.Status, event.Error = http.StatusBadRequest, err.Error()
	}
	s.bus.Publish(event)
}

func (s *Store) write(rules []Rule) error {
	data, err := json.MarshalIndent(state{Rules: rules}, "", "  ")
	if err != nil {
		return err
	}
	return jsonfile.WriteAtomic(s.path, data, 0o644)
}

func validate(rule *Rule) error {
	rule.Channel = strings.TrimSpace(rule.Channel)
	rule.EventID = strings.TrimSpace(rule.EventID)
	rule.TimelineID = strings.TrimSpace(rule.TimelineID)
	switch {
	case rule.Channel == "":
		return fmt.Errorf("channel is required")
	case strings.ContainsAny(rule.Channel, "\r\n"):
		return fmt.Errorf("channel cannot contain newlines")
	case strings.Contains(strings.TrimSuffix(rule.Channel, "*"), "*"):
		return fmt.Errorf("* is only allowed at the end of the channel")
	case (rule.EventID == "") == (rule.TimelineID == ""):
		return fmt.Errorf("a rule needs either a saved event or a timeline")
	}
	return nil
}

func indexOf(rules []Rule, id string) int {
	for i, rule := range rules {
		if rule.ID == id {
			return i
		}
	}
	return -1
}
