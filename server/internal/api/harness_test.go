// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package api_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/alexi-courieux/farm-register/server/internal/api"
	"github.com/alexi-courieux/farm-register/server/internal/config"
	"github.com/alexi-courieux/farm-register/server/internal/mail"
	"github.com/alexi-courieux/farm-register/server/internal/storage"
	"github.com/alexi-courieux/farm-register/server/internal/store"
	"github.com/alexi-courieux/farm-register/server/internal/store/storetest"
)

// harness is a real server on a fresh database, with captured emails and a clock tests can move.
type harness struct {
	t     *testing.T
	url   string
	mail  *mail.Capture
	store *store.Store
	srv   *api.Server
	mu    sync.Mutex
	clock time.Time
	logs  *logBuffer
}

// logBuffer keeps what the server logged (JSON lines), for tests about the log itself.
type logBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *logBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

// lines are the logged lines, each decoded.
func (b *logBuffer) lines() []map[string]any {
	b.mu.Lock()
	defer b.mu.Unlock()
	var out []map[string]any
	for _, l := range bytes.Split(b.buf.Bytes(), []byte("\n")) {
		var v map[string]any
		if json.Unmarshal(l, &v) == nil {
			out = append(out, v)
		}
	}
	return out
}

func (b *logBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

func newHarness(t *testing.T, signup string) *harness {
	t.Helper()
	return newHarnessOn(t, storetest.New(t), signup)
}

func newHarnessOn(t *testing.T, st *store.Store, signup string) *harness {
	t.Helper()
	return newHarnessWith(t, st, config.Config{Signup: signup, MaxAttachmentBytes: 1 << 20, RemovedFarmDays: 30, RateLimitScale: 1})
}

func newHarnessWith(t *testing.T, st *store.Store, cfg config.Config) *harness {
	t.Helper()
	h := &harness{t: t, mail: &mail.Capture{}, store: st, clock: time.Now().UTC(), logs: &logBuffer{}}
	srv, err := api.New(api.Options{
		Config:  cfg,
		Store:   st,
		Mailer:  h.mail,
		Storage: storage.Disk{Dir: t.TempDir()},
		Logger:  slog.New(slog.NewJSONHandler(h.logs, &slog.HandlerOptions{Level: slog.LevelDebug})),
		Now:     h.now,
	})
	if err != nil {
		t.Fatal(err)
	}
	h.srv = srv
	ts := httptest.NewServer(srv.Handler(nil))
	t.Cleanup(ts.Close)
	h.url = ts.URL
	return h
}

func (h *harness) now() time.Time {
	h.mu.Lock()
	defer h.mu.Unlock()
	return h.clock
}

// advance moves the server's clock (a vet's visit ends, an invitation expires).
func (h *harness) advance(d time.Duration) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.clock = h.clock.Add(d)
}

type response struct {
	status int
	body   []byte
	header http.Header
}

func (r response) json(t *testing.T) map[string]any {
	t.Helper()
	var v map[string]any
	if err := json.Unmarshal(r.body, &v); err != nil {
		t.Fatalf("not a JSON object (status %d): %s", r.status, r.body)
	}
	return v
}

func (r response) list(t *testing.T) []any {
	t.Helper()
	var v []any
	if err := json.Unmarshal(r.body, &v); err != nil {
		t.Fatalf("not a JSON list (status %d): %s", r.status, r.body)
	}
	return v
}

func (r response) errorCode() string {
	var v struct {
		Error struct{ Code string } `json:"error"`
	}
	_ = json.Unmarshal(r.body, &v)
	return v.Error.Code
}

// client is one person signed in on one device.
type client struct {
	h      *harness
	token  string
	userID string
	device string
	email  string
}

func (h *harness) request(method, path, token string, body any, contentType string) response {
	h.t.Helper()
	var reader io.Reader
	switch b := body.(type) {
	case nil:
	case []byte:
		reader = bytes.NewReader(b)
	case string:
		reader = strings.NewReader(b)
	default:
		j, err := json.Marshal(b)
		if err != nil {
			h.t.Fatal(err)
		}
		reader = bytes.NewReader(j)
		contentType = "application/json"
	}
	req, err := http.NewRequest(method, h.url+path, reader)
	if err != nil {
		h.t.Fatal(err)
	}
	if contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		h.t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return response{status: res.StatusCode, body: b, header: res.Header}
}

func (c *client) do(method, path string, body any) response {
	c.h.t.Helper()
	return c.h.request(method, path, c.token, body, "")
}

// codePattern finds a code as emails show it, in groups of four digits ("1234 5678"); the
// server takes it with or without the space.
var codePattern = regexp.MustCompile(`\b\d{4} \d{4}\b`)

// waitMail waits for an email to arrive after the efore ones (codes are sent in the background).
func (h *harness) waitMail(to string, before int) (mail.Message, bool) {
	for range 100 {
		if h.mail.Count(to) > before {
			return h.mail.Last(to)
		}
		time.Sleep(10 * time.Millisecond)
	}
	return mail.Message{}, false
}

// signIn runs the email-code sign-in and fails the test if it doesn't work.
func (h *harness) signIn(email, deviceID string, extra map[string]any) *client {
	h.t.Helper()
	start := map[string]any{"email": email}
	for k, v := range extra {
		start[k] = v
	}
	before := h.mail.Count(strings.ToLower(email))
	res := h.request("POST", "/v1/auth/email/start", "", start, "")
	if res.status != http.StatusAccepted {
		h.t.Fatalf("start: %d %s", res.status, res.body)
	}
	loginID := res.json(h.t)["login_id"]
	msg, ok := h.waitMail(strings.ToLower(email), before)
	if !ok {
		h.t.Fatalf("no code was sent to %s", email)
	}
	code := codePattern.FindString(msg.Body)
	verify := map[string]any{"login_id": loginID, "code": code, "device": map[string]any{"id": deviceID, "name": "Test phone", "platform": "android"}}
	for k, v := range extra {
		verify[k] = v
	}
	res = h.request("POST", "/v1/auth/email/verify", "", verify, "")
	if res.status != http.StatusOK {
		h.t.Fatalf("verify: %d %s", res.status, res.body)
	}
	var sess struct {
		Token string
		User  struct{ ID string }
	}
	if err := json.Unmarshal(res.body, &sess); err != nil {
		h.t.Fatal(err)
	}
	return &client{h: h, token: sess.Token, userID: sess.User.ID, device: deviceID, email: strings.ToLower(email)}
}

// createFarm puts a new farm on the server, owned by c.
func (c *client) createFarm(name string) string {
	c.h.t.Helper()
	id := uuid.Must(uuid.NewV7()).String()
	res := c.do("POST", "/v1/farms", map[string]any{"id": id, "name": name})
	if res.status != http.StatusCreated {
		c.h.t.Fatalf("create farm: %d %s", res.status, res.body)
	}
	return id
}

// invite makes owner invite someone with a role, and has them sign in and accept.
func (h *harness) invite(owner *client, farm, email, role string, extra map[string]any) *client {
	h.t.Helper()
	req := map[string]any{"email": email, "role": role}
	for k, v := range extra {
		req[k] = v
	}
	res := owner.do("POST", "/v1/farms/"+farm+"/invitations", req)
	if res.status != http.StatusCreated {
		h.t.Fatalf("invite: %d %s", res.status, res.body)
	}
	token := res.json(h.t)["token"].(string)
	member := h.signIn(email, "device-"+email, nil)
	res = member.do("POST", "/v1/invitations/accept", map[string]any{"token": token})
	if res.status != http.StatusOK {
		h.t.Fatalf("accept: %d %s", res.status, res.body)
	}
	return member
}

const goat = "00000000-0000-7000-8000-0000000000aa"

// event builds an event of the farm, recorded by c, that happened at `at`.
func (c *client) event(farm, typ string, at time.Time, subjects []map[string]string, payload map[string]any) map[string]any {
	return map[string]any{
		"id":             uuid.Must(uuid.NewV7()).String(),
		"farm_id":        farm,
		"type":           typ,
		"schema_version": 1,
		"occurred_at":    at.UTC().Format(time.RFC3339),
		"recorded_at":    at.UTC().Format(time.RFC3339),
		"device_id":      c.device,
		"author":         c.userID,
		"subjects":       subjects,
		"payload":        payload,
	}
}

func animal(id string) []map[string]string { return []map[string]string{{"kind": "animal", "id": id}} }

type pushResult struct {
	ID     string
	Status string
	Seq    int64
	Reason string
	Scope  string
	Issues []struct{ Code string }
}

func (c *client) push(farm string, events ...map[string]any) []pushResult {
	c.h.t.Helper()
	res := c.do("POST", "/v1/farms/"+farm+"/events", map[string]any{"events": events})
	if res.status != http.StatusOK {
		c.h.t.Fatalf("push: %d %s", res.status, res.body)
	}
	var out struct{ Results []pushResult }
	if err := json.Unmarshal(res.body, &out); err != nil {
		c.h.t.Fatal(err)
	}
	if len(out.Results) != len(events) {
		c.h.t.Fatalf("%d results for %d events", len(out.Results), len(events))
	}
	return out.Results
}

func expectStatus(t *testing.T, got []pushResult, want ...string) {
	t.Helper()
	for i, w := range want {
		parts := strings.SplitN(w, ":", 2)
		g := got[i]
		desc := g.Status
		if g.Reason != "" {
			desc += ":" + g.Reason
		}
		if g.Status != parts[0] || (len(parts) == 2 && g.Reason != parts[1]) {
			t.Errorf("event %d: got %s (scope %q, issues %v), want %s", i, desc, g.Scope, g.Issues, w)
		}
	}
}

func registration(c *client, farm, id string, at time.Time) map[string]any {
	return c.event(farm, "core.subject_registered", at, animal(id), map[string]any{"species": "goat", "sex": "female"})
}

func short(s string) string { return fmt.Sprintf("%.8s", s) }
