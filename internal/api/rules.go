package api

import (
	"net/http"

	"ditto/internal/subscriberule"
)

func (a *API) listRules(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"rules": a.Rules.List()})
}

func (a *API) createRule(w http.ResponseWriter, r *http.Request) {
	var rule subscriberule.Rule
	if !readJSON(w, r, &rule, true) {
		return
	}
	rule.ID = ""
	created, err := a.Rules.Save(rule)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, created)
}

func (a *API) updateRule(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var rule subscriberule.Rule
	if !readJSON(w, r, &rule, true) {
		return
	}
	rule.ID = id
	updated, err := a.Rules.Save(rule)
	if err != nil {
		writeError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

func (a *API) deleteRule(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	if err := a.Rules.Delete(id); err != nil {
		writeError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
