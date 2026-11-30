// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package store

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type User struct {
	ID          uuid.UUID
	Email       string
	DisplayName string
	CreatedAt   time.Time
}

type LoginCode struct {
	ID        uuid.UUID
	Email     string
	Purpose   string
	CodeHash  []byte
	Attempts  int
	ExpiresAt time.Time
	UsedAt    *time.Time
}

type Device struct {
	ID             uuid.UUID
	UserID         uuid.UUID
	ClientDeviceID string
	Name           string
	Platform       string
	CreatedAt      time.Time
	LastSeenAt     *time.Time
	RevokedAt      *time.Time
}

func (q Q) CountUsers(ctx context.Context) (int, error) {
	var n int
	err := q.tx.QueryRow(ctx, "SELECT count(*) FROM users").Scan(&n)
	return n, err
}

func (q Q) UserByEmail(ctx context.Context, email string) (User, error) {
	var u User
	err := q.tx.QueryRow(ctx, "SELECT id, email, display_name, created_at FROM users WHERE email = $1", email).
		Scan(&u.ID, &u.Email, &u.DisplayName, &u.CreatedAt)
	return u, notFound(err)
}

func (q Q) UserByID(ctx context.Context, id uuid.UUID) (User, error) {
	var u User
	err := q.tx.QueryRow(ctx, "SELECT id, email, display_name, created_at FROM users WHERE id = $1", id).
		Scan(&u.ID, &u.Email, &u.DisplayName, &u.CreatedAt)
	return u, notFound(err)
}

func (q Q) CreateUser(ctx context.Context, email, displayName string) (User, error) {
	u := User{ID: uuid.Must(uuid.NewV7()), Email: email, DisplayName: displayName}
	err := q.tx.QueryRow(ctx, "INSERT INTO users (id, email, display_name) VALUES ($1, $2, $3) RETURNING created_at", u.ID, email, displayName).Scan(&u.CreatedAt)
	if isUniqueViolation(err) {
		return u, ErrConflict
	}
	return u, err
}

func (q Q) SetDisplayName(ctx context.Context, id uuid.UUID, name string) error {
	_, err := q.tx.Exec(ctx, "UPDATE users SET display_name = $2 WHERE id = $1", id, name)
	return err
}

// CreateLoginCodeWithID stores a code under an id chosen by the caller (the code's hash includes it).
// purpose is "sign_in" or "sign_out_device".
func (q Q) CreateLoginCodeWithID(ctx context.Context, id uuid.UUID, email, purpose string, codeHash []byte, expiresAt time.Time) error {
	_, err := q.tx.Exec(ctx, "INSERT INTO login_codes (id, email, purpose, code_hash, expires_at) VALUES ($1, $2, $3, $4, $5)", id, email, purpose, codeHash, expiresAt)
	return err
}

// LoginCodeForUpdate reads a code and locks it, so two tries can't race past the attempt limit.
func (q Q) LoginCodeForUpdate(ctx context.Context, id uuid.UUID) (LoginCode, error) {
	var c LoginCode
	err := q.tx.QueryRow(ctx, "SELECT id, email, purpose, code_hash, attempts, expires_at, used_at FROM login_codes WHERE id = $1 FOR UPDATE", id).
		Scan(&c.ID, &c.Email, &c.Purpose, &c.CodeHash, &c.Attempts, &c.ExpiresAt, &c.UsedAt)
	return c, notFound(err)
}

func (q Q) CountLoginAttempt(ctx context.Context, id uuid.UUID) error {
	_, err := q.tx.Exec(ctx, "UPDATE login_codes SET attempts = attempts + 1 WHERE id = $1", id)
	return err
}

func (q Q) UseLoginCode(ctx context.Context, id uuid.UUID) error {
	_, err := q.tx.Exec(ctx, "UPDATE login_codes SET used_at = now() WHERE id = $1", id)
	return err
}

// DeleteExpiredLoginCodes removes codes that expired before t.
func (q Q) DeleteExpiredLoginCodes(ctx context.Context, before time.Time) error {
	_, err := q.tx.Exec(ctx, "DELETE FROM login_codes WHERE expires_at < $1", before)
	return err
}

const deviceColumns = "id, user_id, client_device_id, name, platform, created_at, last_seen_at, revoked_at"

func scanDevice(row pgx.Row) (Device, error) {
	var d Device
	err := row.Scan(&d.ID, &d.UserID, &d.ClientDeviceID, &d.Name, &d.Platform, &d.CreatedAt, &d.LastSeenAt, &d.RevokedAt)
	return d, notFound(err)
}

func (q Q) CreateDevice(ctx context.Context, userID uuid.UUID, clientDeviceID, name, platform string, tokenHash []byte) (Device, error) {
	return scanDevice(q.tx.QueryRow(ctx,
		"INSERT INTO devices (id, user_id, client_device_id, name, platform, token_hash) VALUES ($1, $2, $3, $4, $5, $6) RETURNING "+deviceColumns,
		uuid.Must(uuid.NewV7()), userID, clientDeviceID, name, platform, tokenHash))
}

// DeviceByToken finds the signed-in device of a token, if it isn't revoked, and notes it was seen.
func (q Q) DeviceByToken(ctx context.Context, tokenHash []byte) (Device, error) {
	return scanDevice(q.tx.QueryRow(ctx,
		"UPDATE devices SET last_seen_at = now() WHERE token_hash = $1 AND revoked_at IS NULL RETURNING "+deviceColumns, tokenHash))
}

// DeviceWipeRequested reports whether a token belonged to a device its owner signed out from
// another device. That device then deletes the farms it held through it (a lost phone, ADR 0010).
func (q Q) DeviceWipeRequested(ctx context.Context, tokenHash []byte) (bool, error) {
	var out bool
	err := q.tx.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM devices WHERE token_hash = $1 AND revoked_at IS NOT NULL AND wipe_requested_at IS NOT NULL)", tokenHash).Scan(&out)
	return out, err
}

func (q Q) DevicesOf(ctx context.Context, userID uuid.UUID) ([]Device, error) {
	rows, err := q.tx.Query(ctx, "SELECT "+deviceColumns+" FROM devices WHERE user_id = $1 ORDER BY created_at", userID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Device, error) { return scanDevice(r) })
}

// RevokeDevice signs a device out for good. Only its own user may do it (a lost phone).
func (q Q) RevokeDevice(ctx context.Context, userID, deviceID uuid.UUID) error {
	return q.revokeDevice(ctx, userID, deviceID, false)
}

// SignOutDeviceRemotely signs another of this person's devices out for good and asks it to
// delete the farms it held through this account when it next connects (a lost or sold phone).
func (q Q) SignOutDeviceRemotely(ctx context.Context, userID, deviceID uuid.UUID) error {
	return q.revokeDevice(ctx, userID, deviceID, true)
}

func (q Q) revokeDevice(ctx context.Context, userID, deviceID uuid.UUID, wipe bool) error {
	tag, err := q.tx.Exec(ctx, "UPDATE devices SET revoked_at = coalesce(revoked_at, now()),"+
		" wipe_requested_at = CASE WHEN $3 THEN coalesce(wipe_requested_at, now()) ELSE wipe_requested_at END"+
		" WHERE id = $1 AND user_id = $2", deviceID, userID, wipe)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	if err == nil && wipe {
		// A lost or stolen device: the passkeys added from it go too, so whoever holds it
		// can't come back in with one (ADR 0015).
		_, err = q.tx.Exec(ctx, "DELETE FROM passkeys WHERE created_by_device = $1 AND user_id = $2", deviceID, userID)
	}
	return err
}
