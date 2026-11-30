//go:build e2e

// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Command farm-register-e2e runs the real API for end-to-end tests of the app's sync: a fresh
// database on each start, emails kept in memory and readable over HTTP, and a clock tests can
// move forward. NEVER run it where real people or data are: anyone who can reach it reads every
// sign-in code. It listens on localhost only, answers only requests addressed to localhost
// (no DNS rebinding), lets no other web page read the codes (no CORS), and only builds with
// the e2e tag, so it is never part of the Docker image.
//
//	FARM_E2E_DATABASE_URL=postgres://postgres:dev@localhost:55432/postgres?sslmode=disable go run -tags e2e ./cmd/farm-register-e2e
//
// Extra routes: GET /e2e/mail?to=<address> (the last email to that address, with its sign-in
// code or invitation token), POST /e2e/clock?advance=<duration>, GET /e2e/ready.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"regexp"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/alexi-courieux/farm-register/server/internal/api"
	"github.com/alexi-courieux/farm-register/server/internal/config"
	"github.com/alexi-courieux/farm-register/server/internal/mail"
	"github.com/alexi-courieux/farm-register/server/internal/storage"
	"github.com/alexi-courieux/farm-register/server/internal/store"
)

func main() {
	log := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelWarn}))
	if err := run(log); err != nil {
		log.Error("farm-register-e2e stopped", "err", err)
		os.Exit(1)
	}
}

// freshDatabase creates a new, empty database next to the one in adminURL and returns its URL.
func freshDatabase(ctx context.Context, adminURL string) (string, error) {
	conn, err := pgx.Connect(ctx, adminURL)
	if err != nil {
		return "", err
	}
	defer conn.Close(ctx)
	name := fmt.Sprintf("farm_e2e_%d", time.Now().UnixNano())
	if _, err := conn.Exec(ctx, "CREATE DATABASE "+name); err != nil {
		return "", err
	}
	u, err := url.Parse(adminURL)
	if err != nil {
		return "", err
	}
	u.Path = "/" + name
	return u.String(), nil
}

// dropDatabase removes the test database when the server stops.
func dropDatabase(ctx context.Context, adminURL, dbURL string) {
	conn, err := pgx.Connect(ctx, adminURL)
	if err != nil {
		return
	}
	defer conn.Close(ctx)
	u, err := url.Parse(dbURL)
	if err != nil {
		return
	}
	_, _ = conn.Exec(ctx, "DROP DATABASE IF EXISTS "+strings.TrimPrefix(u.Path, "/")+" WITH (FORCE)")
}

var (
	codePattern  = regexp.MustCompile(`\b(\d{4}) (\d{4})\b`) // "1234 5678", as emails show codes
	tokenPattern = regexp.MustCompile(`token=([A-Za-z0-9_%\-]+)`)
)

func run(log *slog.Logger) error {
	adminURL := os.Getenv("FARM_E2E_DATABASE_URL")
	if adminURL == "" {
		return errors.New("set FARM_E2E_DATABASE_URL to a PostgreSQL superuser URL (a throwaway database server)")
	}
	listen := os.Getenv("FARM_E2E_LISTEN")
	if listen == "" {
		listen = "127.0.0.1:8099"
	}
	if !strings.HasPrefix(listen, "127.0.0.1:") && !strings.HasPrefix(listen, "localhost:") {
		return errors.New("FARM_E2E_LISTEN must be on localhost: this server gives away sign-in codes")
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	dbURL, err := freshDatabase(ctx, adminURL)
	if err != nil {
		return fmt.Errorf("creating the test database: %w", err)
	}
	st, err := store.Open(ctx, dbURL)
	if err != nil {
		return err
	}
	defer st.Close()
	if err := st.Migrate(ctx); err != nil {
		return err
	}
	dataDir, err := os.MkdirTemp("", "farm-e2e-*")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dataDir)

	var mu sync.Mutex
	offset := time.Duration(0)
	now := func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		return time.Now().Add(offset)
	}
	captured := &mail.Capture{}
	srv, err := api.New(api.Options{
		// No rate limits: every test client is this machine (RateLimitScale 0).
		// Passkeys (ADR 0015) belong to "localhost": the app under test runs on its own port there.
		Config: config.Config{
			Signup: "open", MaxAttachmentBytes: 20 << 20, RemovedFarmDays: 30,
			PublicURL:       "http://localhost:" + listen[strings.LastIndex(listen, ":")+1:],
			WebAuthnOrigins: []string{"http://localhost:4174"},
		},
		Store:   st,
		Mailer:  captured,
		Storage: storage.Disk{Dir: dataDir},
		Logger:  log,
		Now:     now,
	})
	if err != nil {
		return err
	}
	mux := http.NewServeMux()
	mux.Handle("/", srv.Handler(nil))
	mux.HandleFunc("GET /e2e/ready", func(w http.ResponseWriter, _ *http.Request) { _, _ = io.WriteString(w, "ok") })
	mux.HandleFunc("GET /e2e/mail", func(w http.ResponseWriter, r *http.Request) {
		to := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("to")))
		m, ok := captured.Last(to)
		if !ok {
			http.Error(w, "no email", http.StatusNotFound)
			return
		}
		res := map[string]any{"to": m.To, "subject": m.Subject, "count": captured.Count(to)}
		if c := codePattern.FindStringSubmatch(m.Body); c != nil {
			res["code"] = c[1] + c[2]
		}
		if t := tokenPattern.FindStringSubmatch(m.Body); t != nil {
			res["invitation"] = t[1]
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(res)
	})
	mux.HandleFunc("POST /e2e/clock", func(w http.ResponseWriter, r *http.Request) {
		d, err := time.ParseDuration(r.URL.Query().Get("advance"))
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		mu.Lock()
		offset += d
		mu.Unlock()
		w.WriteHeader(http.StatusNoContent)
	})
	localOnly := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		host := r.Host
		if i := strings.LastIndex(host, ":"); i >= 0 {
			host = host[:i]
		}
		if host != "127.0.0.1" && host != "localhost" {
			http.Error(w, "localhost only", http.StatusForbidden)
			return
		}
		mux.ServeHTTP(w, r)
	})
	httpServer := &http.Server{Addr: listen, Handler: localOnly, ReadHeaderTimeout: 10 * time.Second}
	errs := make(chan error, 1)
	go func() { errs <- httpServer.ListenAndServe() }()
	fmt.Fprintf(os.Stderr, "farm-register-e2e: listening on http://%s (database %s)\n", listen, dbURL[strings.LastIndex(dbURL, "/")+1:])
	select {
	case <-ctx.Done():
	case err := <-errs:
		return err
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	err = httpServer.Shutdown(shutdown)
	st.Close()
	dropDatabase(shutdown, adminURL, dbURL)
	return err
}
