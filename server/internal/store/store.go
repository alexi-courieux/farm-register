// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Package store is the only code that talks to PostgreSQL. Farm data is reached only through
// InFarm, which runs as the farm_register_app role with app.farm_id set, so row-level security
// backs up the farm id the API layer took from the authenticated membership (ADR 0009).
package store

import (
	"context"
	"embed"
	"errors"
	"fmt"
	"io/fs"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
)

//go:embed migrations/*.sql
var migrations embed.FS

// ErrNotFound is returned when a row doesn't exist (or isn't visible from this farm).
var ErrNotFound = errors.New("not found")

// ErrConflict is returned when a unique row already exists.
var ErrConflict = errors.New("conflict")

type Store struct {
	pool *pgxpool.Pool
}

// Open connects to PostgreSQL. The URL is a libpq URL or key=value string.
func Open(ctx context.Context, url string) (*Store, error) {
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		return nil, err
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, fmt.Errorf("database: %w", err)
	}
	return &Store{pool: pool}, nil
}

func (s *Store) Close() { s.pool.Close() }

// Ping checks the database is reachable (for the health check).
func (s *Store) Ping(ctx context.Context) error { return s.pool.Ping(ctx) }

// Migrate applies the embedded migrations that haven't run yet.
func (s *Store) Migrate(ctx context.Context) error {
	sub, err := fs.Sub(migrations, "migrations")
	if err != nil {
		return err
	}
	db := stdlib.OpenDBFromPool(s.pool)
	defer db.Close()
	provider, err := goose.NewProvider(goose.DialectPostgres, db, sub)
	if err != nil {
		return err
	}
	_, err = provider.Up(ctx)
	return err
}

// Q runs queries in a transaction outside any farm: accounts, devices, the list of a person's farms.
type Q struct{ tx pgx.Tx }

// Tx runs fn in an account-level transaction.
func (s *Store) Tx(ctx context.Context, fn func(q Q) error) error {
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error { return fn(Q{tx}) })
}

// F runs queries inside one farm. Row-level security limits it to that farm's rows.
type F struct {
	tx     pgx.Tx
	FarmID uuid.UUID
}

// InFarm runs fn in a transaction restricted to one farm. The farm id must come from the
// authenticated membership, never from the request body.
func (s *Store) InFarm(ctx context.Context, farmID uuid.UUID, fn func(f F) error) error {
	return pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, "SET LOCAL ROLE farm_register_app"); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, "SELECT set_config('app.farm_id', $1, true)", farmID.String()); err != nil {
			return err
		}
		return fn(F{tx: tx, FarmID: farmID})
	})
}

func isUniqueViolation(err error) bool {
	var pg *pgconn.PgError
	return errors.As(err, &pg) && pg.Code == "23505"
}

func notFound(err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	return err
}
