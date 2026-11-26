// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Package storetest gives each test a fresh, migrated database. It starts PostgreSQL in Docker
// once per test binary (testcontainers), or uses FARM_TEST_DATABASE_URL (a superuser URL) if set.
// Without either, database tests are skipped with a message.
package storetest

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/testcontainers/testcontainers-go/modules/postgres"

	"github.com/alexi-courieux/farm-register/server/internal/store"
)

// PostgresImage is the PostgreSQL version the tests and deploy/docker-compose.yml use.
const PostgresImage = "postgres:18-alpine"

var (
	once     sync.Once
	adminURL string
	startErr error
	counter  atomic.Int64
	// The migration creates a cluster-wide role: run migrations one at a time.
	migrateMu sync.Mutex
)

func start() {
	if u := os.Getenv("FARM_TEST_DATABASE_URL"); u != "" {
		adminURL = u
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()
	defer func() {
		// testcontainers panics in some set-ups without Docker; turn that into a skip too.
		if r := recover(); r != nil {
			startErr = fmt.Errorf("%v", r)
		}
	}()
	c, err := postgres.Run(ctx, PostgresImage,
		postgres.WithDatabase("farm"), postgres.WithUsername("farm"), postgres.WithPassword("farm"),
		postgres.BasicWaitStrategies())
	if err != nil {
		startErr = err
		return
	}
	adminURL, startErr = c.ConnectionString(ctx, "sslmode=disable")
}

// URL returns the URL of a new, empty database, or skips the test without PostgreSQL.
func URL(t testing.TB) string {
	t.Helper()
	once.Do(start)
	if startErr != nil {
		t.Skipf("no PostgreSQL for database tests (start Docker, or set FARM_TEST_DATABASE_URL): %v", startErr)
	}
	ctx := context.Background()
	name := fmt.Sprintf("t_%d_%d", os.Getpid(), counter.Add(1))
	conn, err := pgx.Connect(ctx, adminURL)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close(ctx)
	if _, err := conn.Exec(ctx, "CREATE DATABASE "+name); err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(adminURL)
	if err != nil {
		t.Fatal(err)
	}
	u.Path = "/" + name
	return u.String()
}

// New returns a store on a new, migrated database, closed when the test ends.
func New(t testing.TB) *store.Store {
	t.Helper()
	dbURL := URL(t)
	ctx := context.Background()
	s, err := store.Open(ctx, dbURL)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)
	migrateMu.Lock()
	defer migrateMu.Unlock()
	if err := s.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	return s
}
