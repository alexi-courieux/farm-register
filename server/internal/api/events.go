// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package api

import (
	"bufio"
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"strconv"

	"github.com/google/uuid"

	apitypes "github.com/alexi-courieux/farm-register/server/internal/api/generated"
	"github.com/alexi-courieux/farm-register/server/internal/permissions"
	"github.com/alexi-courieux/farm-register/server/internal/schema"
	"github.com/alexi-courieux/farm-register/server/internal/store"
)

const (
	maxPushEvents = 500
	// Few farms use a different set of modules: a small cache, emptied when full.
	maxCachedRegistries = 64
)

// farmRegistry is core plus the farm's enabled modules, compiled once per set of manifests.
func (s *Server) farmRegistry(r *http.Request, f store.F) (*schema.Registry, error) {
	mods, err := f.Modules(r.Context())
	if err != nil {
		return nil, err
	}
	h := sha256.New()
	var modules []schema.Module
	for _, m := range mods {
		if !m.Enabled {
			continue
		}
		var mod schema.Module
		if err := json.Unmarshal(m.Manifest, &mod); err != nil {
			return nil, err
		}
		modules = append(modules, mod)
		h.Write([]byte(m.ModuleID + "\x00" + m.Version + "\x00"))
		h.Write(m.Manifest)
		h.Write([]byte{0})
	}
	if len(modules) == 0 {
		return s.core, nil
	}
	var key [32]byte
	copy(key[:], h.Sum(nil))
	s.registryMu.Lock()
	defer s.registryMu.Unlock()
	if reg, ok := s.registries[key]; ok {
		return reg, nil
	}
	reg, err := schema.NewRegistry(modules)
	if err != nil {
		return nil, err
	}
	if len(s.registries) >= maxCachedRegistries {
		clear(s.registries)
	}
	s.registries[key] = reg
	return reg, nil
}

// intake is how events enter the log: a push from a member's device, or an owner's import.
type intake struct {
	f      store.F
	reg    *schema.Registry
	seq    int64
	lookup schema.Lookup
	// For a push: the signed-in person, their membership periods and device. Nil for an import.
	author *access
	// For an import: the owner importing, and the accounts of the farm's members, whose events
	// only they may send (ADR 0010: an import carries device-profile authors, never another member's).
	importer *access
	members  map[string]bool
	results  []apitypes.PushResult
}

func (s *Server) newIntake(r *http.Request, f store.F, author *access) (*intake, error) {
	reg, err := s.farmRegistry(r, f)
	if err != nil {
		return nil, err
	}
	seq, err := f.LockLog(r.Context())
	if err != nil {
		return nil, err
	}
	in := &intake{f: f, reg: reg, seq: seq, author: author, results: []apitypes.PushResult{}}
	in.lookup = func(id string) (*schema.Event, bool) {
		uid, err := uuid.Parse(id)
		if err != nil {
			return nil, false
		}
		body, err := f.EventByID(r.Context(), uid)
		if err != nil {
			return nil, false
		}
		ev, err := schema.DecodeEvent(body)
		return ev, err == nil
	}
	return in, nil
}

func rejected(id *string, reason string, issues []schema.Issue) apitypes.PushResult {
	res := apitypes.PushResult{Id: id, Status: apitypes.Rejected, Reason: &reason}
	if len(issues) > 0 {
		list := make([]apitypes.Issue, 0, len(issues))
		for _, i := range issues {
			issue := apitypes.Issue{Code: i.Code, Message: i.Message}
			if i.Path != "" {
				p := i.Path
				issue.Path = &p
			}
			list = append(list, issue)
		}
		res.Issues = &list
	}
	return res
}

// add checks one event and appends it if it passes. Only database errors are returned; a bad
// event becomes a rejected result and never fails the batch.
func (in *intake) add(r *http.Request, raw []byte) error {
	ctx := r.Context()
	if bytes.Contains(raw, []byte(`\u0000`)) {
		// PostgreSQL can't store NUL in text: refuse this event alone, not the whole batch.
		in.results = append(in.results, rejected(nil, "invalid", []schema.Issue{{Code: "invalid_envelope", Message: "Text can't contain the NUL character"}}))
		return nil
	}
	ev, issues := in.reg.Validate(raw, in.lookup)
	if ev == nil {
		var loose struct {
			ID string `json:"id"`
		}
		_ = json.Unmarshal(raw, &loose)
		var id *string
		if loose.ID != "" {
			id = &loose.ID
		}
		in.results = append(in.results, rejected(id, "invalid", issues))
		return nil
	}
	id := ev.ID
	if ev.FarmID != in.f.FarmID.String() {
		in.results = append(in.results, rejected(&id, "wrong_farm", nil))
		return nil
	}
	evID, err := uuid.Parse(ev.ID)
	if err != nil {
		in.results = append(in.results, rejected(&id, "invalid", nil))
		return nil
	}
	exists, same, err := in.f.CompareEvent(ctx, evID, raw)
	if err != nil {
		return err
	}
	if exists {
		if same {
			in.results = append(in.results, apitypes.PushResult{Id: &id, Status: apitypes.Duplicate})
		} else {
			in.results = append(in.results, rejected(&id, "id_conflict", nil))
		}
		return nil
	}
	if in.author != nil && ev.Author != in.author.user.ID.String() {
		// A device pushes each person's events with that person's own token (ADR 0009).
		in.results = append(in.results, rejected(&id, "author_mismatch", nil))
		return nil
	}
	if in.importer != nil && ev.Author != in.importer.user.ID.String() && in.members[ev.Author] {
		in.results = append(in.results, rejected(&id, "author_is_account", nil))
		return nil
	}
	if len(issues) > 0 {
		in.results = append(in.results, rejected(&id, "invalid", issues))
		return nil
	}
	var receivedFrom *uuid.UUID
	if in.importer != nil {
		receivedFrom = &in.importer.device.ID
	}
	if in.author != nil {
		auth := in.authorize(ev)
		if !auth.OK {
			res := rejected(&id, auth.Reason, nil)
			if auth.Scope != "" {
				scope := auth.Scope
				res.Scope = &scope
			}
			in.results = append(in.results, res)
			return nil
		}
		receivedFrom = &in.author.device.ID
	}
	occurred, _ := permissions.ParseTime(ev.OccurredAt)
	in.seq++
	if err := in.f.AppendEvent(ctx, in.seq, store.NewEvent{ID: evID, Type: ev.Type, OccurredAt: occurred, Author: ev.Author, Body: raw, ReceivedFrom: receivedFrom}); err != nil {
		return err
	}
	seq := in.seq
	in.results = append(in.results, apitypes.PushResult{Id: &id, Status: apitypes.Accepted, Seq: &seq})
	return nil
}

// authorize judges the event with the membership period its author had when it happened.
func (in *intake) authorize(ev *schema.Event) permissions.Authorization {
	periods := in.author.periods
	if len(periods) == 0 {
		return permissions.AuthorizeEvent(ev, nil, in.reg, in.lookup, nil)
	}
	chosen := periods[len(periods)-1]
	if t, ok := permissions.ParseTime(ev.OccurredAt); ok {
		for _, p := range periods {
			if p.ActiveAt(t) {
				chosen = p
			}
		}
	}
	m := toPermission(chosen)
	return permissions.AuthorizeEvent(ev, &m, in.reg, in.lookup, nil)
}

func (s *Server) pushEvents(w http.ResponseWriter, r *http.Request, a access) error {
	var req struct {
		Events []json.RawMessage `json:"events"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		return err
	}
	if req.Events == nil {
		return errorf(http.StatusBadRequest, "invalid_request", "events is required")
	}
	if len(req.Events) > maxPushEvents {
		return errorf(http.StatusBadRequest, "too_many_events", "Push at most "+strconv.Itoa(maxPushEvents)+" events at a time")
	}
	return s.store.InFarm(r.Context(), a.farmID, func(f store.F) error {
		in, err := s.newIntake(r, f, &a)
		if err != nil {
			return err
		}
		for _, raw := range req.Events {
			if err := in.add(r, raw); err != nil {
				return err
			}
		}
		noteIntake(r, in.results)
		writeJSON(w, http.StatusOK, apitypes.PushResponse{Results: in.results, LastSeq: in.seq})
		return nil
	})
}

func (s *Server) pullEvents(w http.ResponseWriter, r *http.Request, a access) error {
	since, err := strconv.ParseInt(r.URL.Query().Get("since"), 10, 64)
	if err != nil || since < 0 {
		if r.URL.Query().Get("since") != "" {
			return errorf(http.StatusBadRequest, "invalid_request", "since must be a sequence number")
		}
		since = 0
	}
	limit := queryLimit(r)
	return s.store.InFarm(r.Context(), a.farmID, func(f store.F) error {
		events, err := f.EventsSince(r.Context(), since, limit+1)
		if err != nil {
			return err
		}
		more := len(events) > limit
		if more {
			events = events[:limit]
		}
		resp := apitypes.PullResponse{Events: make([]apitypes.PulledEvent, 0, len(events)), LastSeq: since, More: more}
		for _, e := range events {
			resp.Events = append(resp.Events, apitypes.PulledEvent{Seq: e.Seq, Event: apitypes.Event(e.Body)})
			resp.LastSeq = e.Seq
		}
		writeJSON(w, http.StatusOK, resp)
		return nil
	})
}

func (s *Server) exportEvents(w http.ResponseWriter, r *http.Request, a access) error {
	// One short transaction per page, written to the client after it ends: a slow reader never
	// holds a database connection.
	var since int64
	started := false
	for {
		var page []store.StoredEvent
		err := s.store.InFarm(r.Context(), a.farmID, func(f store.F) error {
			var err error
			page, err = f.EventsSince(r.Context(), since, 1000)
			return err
		})
		if err != nil {
			if started {
				// Too late for an error status: the file is cut short, and the log says why.
				s.logFor(r.Context()).Error("export cut short", append([]any{"farm_id", a.farmID.String()}, errAttrs(err)...)...)
				return nil
			}
			return err
		}
		if !started {
			w.Header().Set("Content-Type", "application/x-ndjson")
			w.Header().Set("Content-Disposition", `attachment; filename="farm-`+a.farmID.String()+`.ndjson"`)
			w.WriteHeader(http.StatusOK)
			started = true
		}
		for _, e := range page {
			if _, err := w.Write(append(e.Body, '\n')); err != nil {
				return nil
			}
			since = e.Seq
		}
		if len(page) < 1000 {
			return nil
		}
	}
}

const maxImportBytes = 512 << 20

func (s *Server) importEvents(w http.ResponseWriter, r *http.Request, a access) error {
	// Authors are kept as they are (the log is vouched for, not re-checked), so only a full owner
	// may import, never someone given farm.settings as a custom scope.
	if a.current.Role != "owner" || a.current.Scopes != nil {
		return errorf(http.StatusForbidden, "forbidden", "Only a farm owner can import an event log")
	}
	// Spool the upload to a temporary file first: no transaction waits on a slow client.
	tmp, err := os.CreateTemp("", "farm-import-*.ndjson")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	defer tmp.Close()
	if _, err := io.Copy(tmp, http.MaxBytesReader(w, r.Body, maxImportBytes)); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			return errorf(http.StatusRequestEntityTooLarge, "too_large", "The file is too large")
		}
		return errorf(http.StatusBadRequest, "invalid_request", "Couldn't read the file")
	}
	if _, err := tmp.Seek(0, io.SeekStart); err != nil {
		return err
	}
	scanner := bufio.NewScanner(tmp)
	scanner.Buffer(make([]byte, 0, 64<<10), maxJSONBody)
	return s.store.InFarm(r.Context(), a.farmID, func(f store.F) error {
		in, err := s.newIntake(r, f, nil)
		if err != nil {
			return err
		}
		in.importer = &a
		periods, err := f.Memberships(r.Context())
		if err != nil {
			return err
		}
		in.members = map[string]bool{}
		for _, m := range periods {
			in.members[m.UserID.String()] = true
		}
		for scanner.Scan() {
			line := scanner.Bytes()
			if len(line) == 0 {
				continue
			}
			if err := in.add(r, append([]byte(nil), line...)); err != nil {
				return err
			}
		}
		if err := scanner.Err(); err != nil {
			return errorf(http.StatusBadRequest, "invalid_request", "A line of the file is too long or unreadable")
		}
		counts := map[apitypes.PushResultStatus]int{}
		for _, res := range in.results {
			counts[res.Status]++
		}
		if err := f.Audit(r.Context(), a.user.ID, "events.imported", "", counts); err != nil {
			return err
		}
		noteIntake(r, in.results)
		writeJSON(w, http.StatusOK, apitypes.PushResponse{Results: in.results, LastSeq: in.seq})
		return nil
	})
}
