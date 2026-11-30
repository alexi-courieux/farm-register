// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package store

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

// Passkey is one WebAuthn credential of a person (ADR 0015). Credential is go-webauthn's
// Credential as JSON; the store doesn't look inside it.
type Passkey struct {
	ID           uuid.UUID
	UserID       uuid.UUID
	CredentialID []byte
	Credential   json.RawMessage
	Name         string
	CreatedAt    time.Time
	LastUsedAt   *time.Time
}

// WebAuthnChallenge is one passkey ceremony in progress. Session is go-webauthn's SessionData as JSON.
type WebAuthnChallenge struct {
	ID        uuid.UUID
	UserID    *uuid.UUID
	Purpose   string
	Session   json.RawMessage
	ExpiresAt time.Time
	UsedAt    *time.Time
}

const passkeyColumns = "id, user_id, credential_id, credential, name, created_at, last_used_at"

func scanPasskey(row pgx.Row) (Passkey, error) {
	var p Passkey
	err := row.Scan(&p.ID, &p.UserID, &p.CredentialID, &p.Credential, &p.Name, &p.CreatedAt, &p.LastUsedAt)
	return p, notFound(err)
}

// CreatePasskey adds a credential. A credential id already used (by anyone) is ErrConflict.
func (q Q) CreatePasskey(ctx context.Context, userID, fromDevice uuid.UUID, credentialID []byte, credential json.RawMessage, name string) (Passkey, error) {
	// ON CONFLICT rather than catching the error, which would abort the transaction (and the
	// challenge it used up).
	p, err := scanPasskey(q.tx.QueryRow(ctx,
		"INSERT INTO passkeys (id, user_id, credential_id, credential, name, created_by_device) VALUES ($1, $2, $3, $4, $5, $6)"+
			" ON CONFLICT (credential_id) DO NOTHING RETURNING "+passkeyColumns,
		uuid.Must(uuid.NewV7()), userID, credentialID, credential, name, fromDevice))
	if errors.Is(err, ErrNotFound) {
		return p, ErrConflict
	}
	return p, err
}

func (q Q) PasskeysOf(ctx context.Context, userID uuid.UUID) ([]Passkey, error) {
	return q.passkeysOf(ctx, userID, "")
}

// PasskeysOfForUpdate reads a person's passkeys and locks them (a step-up updates a counter).
func (q Q) PasskeysOfForUpdate(ctx context.Context, userID uuid.UUID) ([]Passkey, error) {
	return q.passkeysOf(ctx, userID, " FOR UPDATE")
}

func (q Q) passkeysOf(ctx context.Context, userID uuid.UUID, lock string) ([]Passkey, error) {
	rows, err := q.tx.Query(ctx, "SELECT "+passkeyColumns+" FROM passkeys WHERE user_id = $1 ORDER BY created_at"+lock, userID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Passkey, error) { return scanPasskey(r) })
}

// PasskeyByCredentialID finds a credential and locks it, so two sign-ins with it can't race on its counter.
func (q Q) PasskeyByCredentialID(ctx context.Context, credentialID []byte) (Passkey, error) {
	return scanPasskey(q.tx.QueryRow(ctx, "SELECT "+passkeyColumns+" FROM passkeys WHERE credential_id = $1 FOR UPDATE", credentialID))
}

// PasskeyUsed keeps the credential as the last sign-in left it (counter, flags) and when it was used.
func (q Q) PasskeyUsed(ctx context.Context, id uuid.UUID, credential json.RawMessage, at time.Time) error {
	_, err := q.tx.Exec(ctx, "UPDATE passkeys SET credential = $2, last_used_at = $3 WHERE id = $1", id, credential, at)
	return err
}

// DeletePasskey removes one of this person's passkeys and returns it.
func (q Q) DeletePasskey(ctx context.Context, userID, id uuid.UUID) (Passkey, error) {
	return scanPasskey(q.tx.QueryRow(ctx, "DELETE FROM passkeys WHERE id = $1 AND user_id = $2 RETURNING "+passkeyColumns, id, userID))
}

func (q Q) CreateWebAuthnChallenge(ctx context.Context, userID *uuid.UUID, purpose string, session json.RawMessage, expiresAt time.Time) (uuid.UUID, error) {
	id := uuid.Must(uuid.NewV7())
	_, err := q.tx.Exec(ctx, "INSERT INTO webauthn_challenges (id, user_id, purpose, session, expires_at) VALUES ($1, $2, $3, $4, $5)",
		id, userID, purpose, session, expiresAt)
	return id, err
}

// UseWebAuthnChallenge takes a challenge that is unused and not expired, and marks it used, so
// a response can be checked against it only once. Anything else is ErrNotFound.
func (q Q) UseWebAuthnChallenge(ctx context.Context, id uuid.UUID, purpose string, now time.Time) (WebAuthnChallenge, error) {
	var c WebAuthnChallenge
	err := q.tx.QueryRow(ctx,
		"UPDATE webauthn_challenges SET used_at = $3 WHERE id = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > $3"+
			" RETURNING id, user_id, purpose, session, expires_at, used_at", id, purpose, now).
		Scan(&c.ID, &c.UserID, &c.Purpose, &c.Session, &c.ExpiresAt, &c.UsedAt)
	return c, notFound(err)
}

// DeleteSpentWebAuthnChallenges removes challenges that can no longer be used: expired, used,
// and (for a person) their earlier ones of the same purpose, so each person has at most one.
func (q Q) DeleteSpentWebAuthnChallenges(ctx context.Context, userID *uuid.UUID, purpose string, now time.Time) error {
	if _, err := q.tx.Exec(ctx, "DELETE FROM webauthn_challenges WHERE expires_at < $1 OR used_at IS NOT NULL", now); err != nil {
		return err
	}
	if userID == nil {
		return nil
	}
	_, err := q.tx.Exec(ctx, "DELETE FROM webauthn_challenges WHERE user_id = $1 AND purpose = $2", *userID, purpose)
	return err
}
