// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package store

import (
	"context"
	"encoding/json"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// StoredEvent is an event of the log with its place in the farm's sequence.
type StoredEvent struct {
	Seq  int64
	Body json.RawMessage
}

// NewEvent is what the push stores for an accepted event.
type NewEvent struct {
	ID         uuid.UUID
	Type       string
	OccurredAt time.Time
	Author     string
	Body       []byte
	// The signed-in device that pushed it (nil for an NDJSON import).
	ReceivedFrom *uuid.UUID
}

// LockLog locks the farm's sequence for this transaction and returns its last number.
// Pushes to one farm run one after the other, so sequence numbers become visible in order
// and a reader never skips an event that commits late (ADR 0009).
func (f F) LockLog(ctx context.Context) (int64, error) {
	var seq int64
	err := f.tx.QueryRow(ctx, "SELECT event_seq FROM farms WHERE id = $1 FOR UPDATE", f.FarmID).Scan(&seq)
	return seq, notFound(err)
}

// AppendEvent stores an event at seq. LockLog must have been called in this transaction.
func (f F) AppendEvent(ctx context.Context, seq int64, e NewEvent) error {
	_, err := f.tx.Exec(ctx, "INSERT INTO events (farm_id, seq, id, type, occurred_at, author, body, received_from) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
		f.FarmID, seq, e.ID, e.Type, e.OccurredAt, e.Author, e.Body, e.ReceivedFrom)
	if err != nil {
		return err
	}
	_, err = f.tx.Exec(ctx, "UPDATE farms SET event_seq = $2 WHERE id = $1", f.FarmID, seq)
	return err
}

// EventByID returns an event of this farm's log.
func (f F) EventByID(ctx context.Context, id uuid.UUID) (json.RawMessage, error) {
	var body json.RawMessage
	err := f.tx.QueryRow(ctx, "SELECT body FROM events WHERE farm_id = $1 AND id = $2", f.FarmID, id).Scan(&body)
	return body, notFound(err)
}

// CompareEvent reports whether an event with this id is in the log and, if so, whether it has
// the same content (JSON equality: key order and spacing don't matter).
func (f F) CompareEvent(ctx context.Context, id uuid.UUID, body []byte) (exists, same bool, err error) {
	err = f.tx.QueryRow(ctx, "SELECT body = $3::jsonb FROM events WHERE farm_id = $1 AND id = $2", f.FarmID, id, body).Scan(&same)
	if err == pgx.ErrNoRows {
		return false, false, nil
	}
	return err == nil, same, err
}

// EventsSince returns up to limit events after seq, in order.
func (f F) EventsSince(ctx context.Context, since int64, limit int) ([]StoredEvent, error) {
	rows, err := f.tx.Query(ctx, "SELECT seq, body FROM events WHERE farm_id = $1 AND seq > $2 ORDER BY seq LIMIT $3", f.FarmID, since, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (StoredEvent, error) {
		var e StoredEvent
		err := r.Scan(&e.Seq, &e.Body)
		return e, err
	})
}

// LastSeq is the sequence number of the farm's latest event (0 if none).
func (f F) LastSeq(ctx context.Context) (int64, error) {
	var seq int64
	err := f.tx.QueryRow(ctx, "SELECT event_seq FROM farms WHERE id = $1", f.FarmID).Scan(&seq)
	return seq, notFound(err)
}
