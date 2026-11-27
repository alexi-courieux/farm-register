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

type Farm struct {
	ID        uuid.UUID
	Name      string
	CreatedBy uuid.UUID
	CreatedAt time.Time
	// Settings every device needs (ADR 0010). Only read by Farm, nil elsewhere.
	Settings json.RawMessage
}

// Membership is one period of a person's access to a farm.
type Membership struct {
	ID         uuid.UUID
	FarmID     uuid.UUID
	UserID     uuid.UUID
	Role       string
	Scopes     []string
	ValidFrom  *time.Time
	ValidUntil *time.Time
	RevokedAt  *time.Time
	InvitedBy  *uuid.UUID
	CreatedAt  time.Time
	// Set by queries that join users.
	Email       string
	DisplayName string
}

// ActiveAt reports whether this period grants access at t.
func (m Membership) ActiveAt(t time.Time) bool {
	return (m.ValidFrom == nil || !t.Before(*m.ValidFrom)) &&
		(m.ValidUntil == nil || t.Before(*m.ValidUntil)) &&
		(m.RevokedAt == nil || t.Before(*m.RevokedAt))
}

type Invitation struct {
	ID         uuid.UUID
	FarmID     uuid.UUID
	Email      *string
	Role       string
	Scopes     []string
	ValidFrom  *time.Time
	ValidUntil *time.Time
	CreatedBy  uuid.UUID
	CreatedAt  time.Time
	ExpiresAt  time.Time
	AcceptedBy *uuid.UUID
	AcceptedAt *time.Time
	RevokedAt  *time.Time
}

// Pending reports whether the invitation can still be accepted at t.
func (i Invitation) Pending(t time.Time) bool {
	return i.AcceptedAt == nil && i.RevokedAt == nil && t.Before(i.ExpiresAt)
}

type AuditEntry struct {
	ID      int64
	At      time.Time
	Actor   *uuid.UUID
	Action  string
	Target  string
	Details json.RawMessage
}

// CreateFarm creates a farm with its creator as owner. The id is the one the app has used
// since the farm was set up on the device (every event already carries it).
func (q Q) CreateFarm(ctx context.Context, id uuid.UUID, name string, owner uuid.UUID) (Farm, error) {
	f := Farm{ID: id, Name: name, CreatedBy: owner}
	// The farm is put online again by one of its owners while its removed copy is kept for
	// support: they chose a fresh start, so the old copy is erased now.
	var wasOwner bool
	err := q.tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM farms fa JOIN memberships m ON m.farm_id = fa.id
		WHERE fa.id = $1 AND fa.removed_at IS NOT NULL AND m.user_id = $2 AND m.role = 'owner' AND m.scopes IS NULL AND m.revoked_at IS NULL)`, id, owner).Scan(&wasOwner)
	if err != nil {
		return f, err
	}
	if wasOwner {
		if _, err := q.PurgeFarm(ctx, id); err != nil {
			return f, err
		}
	}
	err = q.tx.QueryRow(ctx, "INSERT INTO farms (id, name, created_by) VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING RETURNING created_at", id, name, owner).Scan(&f.CreatedAt)
	if err == pgx.ErrNoRows {
		return f, ErrConflict
	}
	if err != nil {
		return f, err
	}
	_, err = q.tx.Exec(ctx, "INSERT INTO memberships (id, farm_id, user_id, role) VALUES ($1, $2, $3, 'owner')", uuid.Must(uuid.NewV7()), id, owner)
	if err != nil {
		return f, err
	}
	_, err = q.tx.Exec(ctx, "INSERT INTO audit_log (farm_id, actor, action, target) VALUES ($1, $2, 'farm.created', $3)", id, owner, name)
	return f, err
}

const membershipColumns = "m.id, m.farm_id, m.user_id, m.role, m.scopes, m.valid_from, m.valid_until, m.revoked_at, m.invited_by, m.created_at, u.email, u.display_name"

func scanMembership(row pgx.Row) (Membership, error) {
	var m Membership
	err := row.Scan(&m.ID, &m.FarmID, &m.UserID, &m.Role, &m.Scopes, &m.ValidFrom, &m.ValidUntil, &m.RevokedAt, &m.InvitedBy, &m.CreatedAt, &m.Email, &m.DisplayName)
	return m, err
}

func collectMemberships(rows pgx.Rows, err error) ([]Membership, error) {
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Membership, error) { return scanMembership(r) })
}

// MembershipsOf returns every period of a person's access to a farm, oldest first. Used to
// authenticate a farm request before entering the farm transaction.
func (q Q) MembershipsOf(ctx context.Context, farmID, userID uuid.UUID) ([]Membership, error) {
	// A farm removed by its owner is out of everyone's reach (kept only for support, until purged).
	return collectMemberships(q.tx.Query(ctx, "SELECT "+membershipColumns+" FROM memberships m JOIN users u ON u.id = m.user_id JOIN farms f ON f.id = m.farm_id"+
		" WHERE m.farm_id = $1 AND m.user_id = $2 AND f.removed_at IS NULL ORDER BY m.created_at, m.id", farmID, userID))
}

// FarmOf is a farm and the person's membership period that is active now.
type FarmOf struct {
	Farm       Farm
	Membership Membership
}

// FarmsOf lists the farms a person can open now (a vet's list of farms).
func (q Q) FarmsOf(ctx context.Context, userID uuid.UUID, now time.Time) ([]FarmOf, error) {
	rows, err := q.tx.Query(ctx, "SELECT f.id, f.name, f.created_by, f.created_at, "+membershipColumns+
		" FROM memberships m JOIN users u ON u.id = m.user_id JOIN farms f ON f.id = m.farm_id"+
		" WHERE m.user_id = $1 AND f.removed_at IS NULL AND m.revoked_at IS NULL AND (m.valid_from IS NULL OR m.valid_from <= $2) AND (m.valid_until IS NULL OR m.valid_until > $2)"+
		" ORDER BY f.name, f.id", userID, now)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (FarmOf, error) {
		var fo FarmOf
		m := &fo.Membership
		err := r.Scan(&fo.Farm.ID, &fo.Farm.Name, &fo.Farm.CreatedBy, &fo.Farm.CreatedAt,
			&m.ID, &m.FarmID, &m.UserID, &m.Role, &m.Scopes, &m.ValidFrom, &m.ValidUntil, &m.RevokedAt, &m.InvitedBy, &m.CreatedAt, &m.Email, &m.DisplayName)
		return fo, err
	})
}

// DeviceBlocked reports whether the owner shut this device out of the farm.
func (q Q) DeviceBlocked(ctx context.Context, farmID, deviceID uuid.UUID) (bool, error) {
	var blocked bool
	err := q.tx.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM farm_device_blocks WHERE farm_id = $1 AND device_id = $2)", farmID, deviceID).Scan(&blocked)
	return blocked, err
}

// HasPendingInvitation reports whether some farm invited this address and the invitation is still open.
func (q Q) HasPendingInvitation(ctx context.Context, email string, now time.Time) (bool, error) {
	var ok bool
	err := q.tx.QueryRow(ctx, "SELECT EXISTS (SELECT 1 FROM invitations WHERE email = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > $2)", email, now).Scan(&ok)
	return ok, err
}

// CountInvitationsBySince counts the invitations a person created, on any farm, since t (a limit on invitation emails).
func (q Q) CountInvitationsBySince(ctx context.Context, userID uuid.UUID, since time.Time) (int, error) {
	var n int
	err := q.tx.QueryRow(ctx, "SELECT count(*) FROM invitations WHERE created_by = $1 AND created_at >= $2", userID, since).Scan(&n)
	return n, err
}

// InvitationByToken finds an invitation by its token, outside any farm (the invitee isn't a member yet).
func (q Q) InvitationByToken(ctx context.Context, tokenHash []byte) (Invitation, error) {
	return scanInvitation(q.tx.QueryRow(ctx, "SELECT "+invitationColumns+" FROM invitations WHERE token_hash = $1 AND farm_id IN (SELECT id FROM farms WHERE removed_at IS NULL)", tokenHash))
}

// --- Inside a farm ---------------------------------------------------------------

func (f F) Farm(ctx context.Context) (Farm, error) {
	var fa Farm
	err := f.tx.QueryRow(ctx, "SELECT id, name, created_by, created_at, settings FROM farms WHERE id = $1", f.FarmID).Scan(&fa.ID, &fa.Name, &fa.CreatedBy, &fa.CreatedAt, &fa.Settings)
	return fa, notFound(err)
}

func (f F) RenameFarm(ctx context.Context, name string) error {
	_, err := f.tx.Exec(ctx, "UPDATE farms SET name = $2 WHERE id = $1", f.FarmID, name)
	return err
}

// StoredFile is an attachment file to delete after its farm was removed.
type StoredFile struct {
	ID     uuid.UUID
	SHA256 string
}

// RemoveFarm takes a farm out of everyone's reach at its owner's request (DELETE /v1/farms/{id}),
// keeping it until purgeAfter so support can restore it. A farm already removed is not found.
func (q Q) RemoveFarm(ctx context.Context, farmID, by uuid.UUID, at, purgeAfter time.Time) error {
	tag, err := q.tx.Exec(ctx, "UPDATE farms SET removed_at = $2, removed_by = $3, purge_after = $4 WHERE id = $1 AND removed_at IS NULL", farmID, at, by, purgeAfter)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	_, err = q.tx.Exec(ctx, "INSERT INTO audit_log (farm_id, actor, action, target, details) VALUES ($1, $2, 'farm.removed', '', jsonb_build_object('purge_after', $3::timestamptz))", farmID, by, purgeAfter)
	return err
}

// RemovedFarm is a farm kept after its owner removed it, for support.
type RemovedFarm struct {
	ID         uuid.UUID
	Name       string
	RemovedAt  time.Time
	RemovedBy  string // the email of who removed it
	PurgeAfter time.Time
	Events     int64
}

// RemovedFarms lists the farms kept after removal, the oldest first.
func (q Q) RemovedFarms(ctx context.Context) ([]RemovedFarm, error) {
	rows, err := q.tx.Query(ctx, `SELECT f.id, f.name, f.removed_at, coalesce(u.email, ''), f.purge_after, f.event_seq
		FROM farms f LEFT JOIN users u ON u.id = f.removed_by WHERE f.removed_at IS NOT NULL ORDER BY f.removed_at`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (RemovedFarm, error) {
		var f RemovedFarm
		err := r.Scan(&f.ID, &f.Name, &f.RemovedAt, &f.RemovedBy, &f.PurgeAfter, &f.Events)
		return f, err
	})
}

// RestoreFarm puts a removed farm back, as it was (support, after a mistake). The audit log says so.
func (q Q) RestoreFarm(ctx context.Context, farmID uuid.UUID) error {
	tag, err := q.tx.Exec(ctx, "UPDATE farms SET removed_at = NULL, removed_by = NULL, purge_after = NULL WHERE id = $1 AND removed_at IS NOT NULL", farmID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	_, err = q.tx.Exec(ctx, "INSERT INTO audit_log (farm_id, action) VALUES ($1, 'farm.restored')", farmID)
	return err
}

// FarmsToPurge lists removed farms whose retention ended at now.
func (q Q) FarmsToPurge(ctx context.Context, now time.Time) ([]uuid.UUID, error) {
	rows, err := q.tx.Query(ctx, "SELECT id FROM farms WHERE removed_at IS NOT NULL AND purge_after <= $1", now)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[uuid.UUID])
}

// PurgeFarm erases a farm and everything the server holds for it: the event log, attachment
// rows, members, invitations, modules, author directory, device blocks and audit log (after its
// retention, at an erasure request, or when its owner puts it online again). Returns the
// attachment files to delete from storage once this transaction has committed.
func (q Q) PurgeFarm(ctx context.Context, farmID uuid.UUID) ([]StoredFile, error) {
	rows, err := q.tx.Query(ctx, "SELECT id, sha256 FROM attachments WHERE farm_id = $1", farmID)
	if err != nil {
		return nil, err
	}
	files, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (StoredFile, error) {
		var f StoredFile
		err := r.Scan(&f.ID, &f.SHA256)
		return f, err
	})
	if err != nil {
		return nil, err
	}
	for _, table := range []string{"farm_device_blocks", "audit_log", "farm_authors", "farm_modules", "attachments", "events", "invitations", "memberships"} {
		if _, err := q.tx.Exec(ctx, "DELETE FROM "+table+" WHERE farm_id = $1", farmID); err != nil {
			return nil, err
		}
	}
	tag, err := q.tx.Exec(ctx, "DELETE FROM farms WHERE id = $1", farmID)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 0 {
		return nil, ErrNotFound
	}
	return files, nil
}

// SetFarmSettings sets the settings of a farm just created, outside any farm transaction.
func (q Q) SetFarmSettings(ctx context.Context, farmID uuid.UUID, settings json.RawMessage) error {
	_, err := q.tx.Exec(ctx, "UPDATE farms SET settings = $2 WHERE id = $1", farmID, settings)
	return err
}

// SetFarmSettings replaces the farm's shared settings (a JSON object).
func (f F) SetFarmSettings(ctx context.Context, settings json.RawMessage) error {
	_, err := f.tx.Exec(ctx, "UPDATE farms SET settings = $2 WHERE id = $1", f.FarmID, settings)
	return err
}

// Author is a name in the farm's author directory: a profile id that recorded events on a
// device before it had an account, and the account it was linked to, if any (ADR 0010).
type Author struct {
	AuthorID  uuid.UUID
	Name      string
	UserID    *uuid.UUID
	UpdatedBy uuid.UUID
	UpdatedAt time.Time
}

func (f F) Authors(ctx context.Context) ([]Author, error) {
	rows, err := f.tx.Query(ctx, "SELECT author_id, name, user_id, updated_by, updated_at FROM farm_authors WHERE farm_id = $1 ORDER BY name, author_id", f.FarmID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Author, error) {
		var a Author
		err := r.Scan(&a.AuthorID, &a.Name, &a.UserID, &a.UpdatedBy, &a.UpdatedAt)
		return a, err
	})
}

func (f F) Author(ctx context.Context, id uuid.UUID) (Author, error) {
	var a Author
	err := f.tx.QueryRow(ctx, "SELECT author_id, name, user_id, updated_by, updated_at FROM farm_authors WHERE farm_id = $1 AND author_id = $2", f.FarmID, id).
		Scan(&a.AuthorID, &a.Name, &a.UserID, &a.UpdatedBy, &a.UpdatedAt)
	return a, notFound(err)
}

// PutAuthor names a profile id, or renames it, and links it to an account or not.
func (f F) PutAuthor(ctx context.Context, a Author) error {
	_, err := f.tx.Exec(ctx, `INSERT INTO farm_authors (farm_id, author_id, name, user_id, updated_by) VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (farm_id, author_id) DO UPDATE SET name = EXCLUDED.name, user_id = EXCLUDED.user_id, updated_by = EXCLUDED.updated_by, updated_at = now()`,
		f.FarmID, a.AuthorID, a.Name, a.UserID, a.UpdatedBy)
	return err
}

// Memberships lists every membership period of the farm, people in order of arrival.
func (f F) Memberships(ctx context.Context) ([]Membership, error) {
	return collectMemberships(f.tx.Query(ctx, "SELECT "+membershipColumns+" FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.farm_id = $1 ORDER BY m.created_at, m.id", f.FarmID))
}

func (f F) MembershipsOf(ctx context.Context, userID uuid.UUID) ([]Membership, error) {
	return collectMemberships(f.tx.Query(ctx, "SELECT "+membershipColumns+" FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.farm_id = $1 AND m.user_id = $2 ORDER BY m.created_at, m.id", f.FarmID, userID))
}

// AddMembership opens a new membership period.
func (f F) AddMembership(ctx context.Context, m Membership) (Membership, error) {
	m.ID = uuid.Must(uuid.NewV7())
	m.FarmID = f.FarmID
	err := f.tx.QueryRow(ctx, "INSERT INTO memberships (id, farm_id, user_id, role, scopes, valid_from, valid_until, invited_by) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING created_at",
		m.ID, m.FarmID, m.UserID, m.Role, m.Scopes, m.ValidFrom, m.ValidUntil, m.InvitedBy).Scan(&m.CreatedAt)
	return m, err
}

// EndMembershipsAt closes a person's open periods at t, so a new one can take over from there.
// A period that hasn't started by t is ended where it starts (it never applies).
func (f F) EndMembershipsAt(ctx context.Context, userID uuid.UUID, t time.Time) error {
	_, err := f.tx.Exec(ctx, "UPDATE memberships SET valid_until = greatest(coalesce(valid_from, $3), $3) WHERE farm_id = $1 AND user_id = $2 AND revoked_at IS NULL AND (valid_until IS NULL OR valid_until > $3)",
		f.FarmID, userID, t)
	return err
}

// RevokeMember removes a person from the farm: every period is marked revoked.
func (f F) RevokeMember(ctx context.Context, userID uuid.UUID, at time.Time) (bool, error) {
	tag, err := f.tx.Exec(ctx, "UPDATE memberships SET revoked_at = $3 WHERE farm_id = $1 AND user_id = $2 AND revoked_at IS NULL", f.FarmID, userID, at)
	return tag.RowsAffected() > 0, err
}

const invitationColumns = "id, farm_id, email, role, scopes, valid_from, valid_until, created_by, created_at, expires_at, accepted_by, accepted_at, revoked_at"

func scanInvitation(row pgx.Row) (Invitation, error) {
	var i Invitation
	err := row.Scan(&i.ID, &i.FarmID, &i.Email, &i.Role, &i.Scopes, &i.ValidFrom, &i.ValidUntil, &i.CreatedBy, &i.CreatedAt, &i.ExpiresAt, &i.AcceptedBy, &i.AcceptedAt, &i.RevokedAt)
	return i, notFound(err)
}

func (f F) CreateInvitation(ctx context.Context, inv Invitation, tokenHash []byte) (Invitation, error) {
	inv.ID = uuid.Must(uuid.NewV7())
	inv.FarmID = f.FarmID
	return scanInvitation(f.tx.QueryRow(ctx, "INSERT INTO invitations (id, farm_id, email, role, scopes, valid_from, valid_until, token_hash, created_by, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING "+invitationColumns,
		inv.ID, inv.FarmID, inv.Email, inv.Role, inv.Scopes, inv.ValidFrom, inv.ValidUntil, tokenHash, inv.CreatedBy, inv.ExpiresAt))
}

// CountPendingInvitations counts the farm's invitations that can still be accepted.
func (f F) CountPendingInvitations(ctx context.Context, now time.Time) (int, error) {
	var n int
	err := f.tx.QueryRow(ctx, "SELECT count(*) FROM invitations WHERE farm_id = $1 AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > $2", f.FarmID, now).Scan(&n)
	return n, err
}

func (f F) Invitations(ctx context.Context) ([]Invitation, error) {
	rows, err := f.tx.Query(ctx, "SELECT "+invitationColumns+" FROM invitations WHERE farm_id = $1 ORDER BY created_at DESC", f.FarmID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (Invitation, error) { return scanInvitation(r) })
}

// InvitationForUpdate locks an invitation of this farm, so it can be accepted only once.
func (f F) InvitationForUpdate(ctx context.Context, id uuid.UUID) (Invitation, error) {
	return scanInvitation(f.tx.QueryRow(ctx, "SELECT "+invitationColumns+" FROM invitations WHERE farm_id = $1 AND id = $2 FOR UPDATE", f.FarmID, id))
}

func (f F) AcceptInvitation(ctx context.Context, id, userID uuid.UUID) error {
	_, err := f.tx.Exec(ctx, "UPDATE invitations SET accepted_by = $3, accepted_at = now() WHERE farm_id = $1 AND id = $2", f.FarmID, id, userID)
	return err
}

func (f F) RevokeInvitation(ctx context.Context, id uuid.UUID) error {
	tag, err := f.tx.Exec(ctx, "UPDATE invitations SET revoked_at = now() WHERE farm_id = $1 AND id = $2 AND accepted_at IS NULL AND revoked_at IS NULL", f.FarmID, id)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return err
}

// Devices lists the devices of the farm's people, with the farm's blocks.
type FarmDevice struct {
	Device
	Blocked bool
}

func (f F) Devices(ctx context.Context) ([]FarmDevice, error) {
	rows, err := f.tx.Query(ctx, "SELECT d.id, d.user_id, d.client_device_id, d.name, d.platform, d.created_at, d.last_seen_at, d.revoked_at, b.device_id IS NOT NULL"+
		" FROM devices d LEFT JOIN farm_device_blocks b ON b.device_id = d.id AND b.farm_id = $1"+
		" WHERE d.user_id IN (SELECT user_id FROM memberships WHERE farm_id = $1) ORDER BY d.created_at", f.FarmID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (FarmDevice, error) {
		var d FarmDevice
		err := r.Scan(&d.ID, &d.UserID, &d.ClientDeviceID, &d.Name, &d.Platform, &d.CreatedAt, &d.LastSeenAt, &d.RevokedAt, &d.Blocked)
		return d, err
	})
}

func (f F) BlockDevice(ctx context.Context, deviceID, by uuid.UUID) error {
	_, err := f.tx.Exec(ctx, "INSERT INTO farm_device_blocks (farm_id, device_id, blocked_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", f.FarmID, deviceID, by)
	return err
}

func (f F) UnblockDevice(ctx context.Context, deviceID uuid.UUID) error {
	_, err := f.tx.Exec(ctx, "DELETE FROM farm_device_blocks WHERE farm_id = $1 AND device_id = $2", f.FarmID, deviceID)
	return err
}

// Audit records a change of access or settings. details must not hold event payloads.
func (f F) Audit(ctx context.Context, actor uuid.UUID, action, target string, details any) error {
	if details == nil {
		details = map[string]any{}
	}
	b, err := json.Marshal(details)
	if err != nil {
		return err
	}
	_, err = f.tx.Exec(ctx, "INSERT INTO audit_log (farm_id, actor, action, target, details) VALUES ($1, $2, $3, $4, $5)", f.FarmID, actor, action, target, b)
	return err
}

// AuditLog pages through the farm's audit log, newest first, before id `before` (0: from the newest).
func (f F) AuditLog(ctx context.Context, before int64, limit int) ([]AuditEntry, error) {
	if before <= 0 {
		before = 1<<63 - 1
	}
	rows, err := f.tx.Query(ctx, "SELECT id, at, actor, action, target, details FROM audit_log WHERE farm_id = $1 AND id < $2 ORDER BY id DESC LIMIT $3", f.FarmID, before, limit)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (AuditEntry, error) {
		var e AuditEntry
		err := r.Scan(&e.ID, &e.At, &e.Actor, &e.Action, &e.Target, &e.Details)
		return e, err
	})
}
