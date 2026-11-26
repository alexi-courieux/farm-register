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

type FarmModule struct {
	ModuleID  string
	Version   string
	Manifest  json.RawMessage
	Enabled   bool
	UpdatedBy uuid.UUID
	UpdatedAt time.Time
}

func (f F) Modules(ctx context.Context) ([]FarmModule, error) {
	rows, err := f.tx.Query(ctx, "SELECT module_id, version, manifest, enabled, updated_by, updated_at FROM farm_modules WHERE farm_id = $1 ORDER BY module_id", f.FarmID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (FarmModule, error) {
		var m FarmModule
		err := r.Scan(&m.ModuleID, &m.Version, &m.Manifest, &m.Enabled, &m.UpdatedBy, &m.UpdatedAt)
		return m, err
	})
}

// PutModule registers a module's declarative manifest, or updates it.
func (f F) PutModule(ctx context.Context, m FarmModule) error {
	_, err := f.tx.Exec(ctx, `INSERT INTO farm_modules (farm_id, module_id, version, manifest, enabled, updated_by) VALUES ($1, $2, $3, $4, $5, $6)
		ON CONFLICT (farm_id, module_id) DO UPDATE SET version = EXCLUDED.version, manifest = EXCLUDED.manifest, enabled = EXCLUDED.enabled, updated_by = EXCLUDED.updated_by, updated_at = now()`,
		f.FarmID, m.ModuleID, m.Version, m.Manifest, m.Enabled, m.UpdatedBy)
	return err
}

type Attachment struct {
	ID         uuid.UUID
	MediaType  string
	SizeBytes  int64
	SHA256     string
	UploadedBy uuid.UUID
	CreatedAt  time.Time
}

func (f F) Attachment(ctx context.Context, id uuid.UUID) (Attachment, error) {
	var a Attachment
	err := f.tx.QueryRow(ctx, "SELECT id, media_type, size_bytes, sha256, uploaded_by, created_at FROM attachments WHERE farm_id = $1 AND id = $2", f.FarmID, id).
		Scan(&a.ID, &a.MediaType, &a.SizeBytes, &a.SHA256, &a.UploadedBy, &a.CreatedAt)
	return a, notFound(err)
}

func (f F) AddAttachment(ctx context.Context, a Attachment) error {
	_, err := f.tx.Exec(ctx, "INSERT INTO attachments (farm_id, id, media_type, size_bytes, sha256, uploaded_by) VALUES ($1, $2, $3, $4, $5, $6)",
		f.FarmID, a.ID, a.MediaType, a.SizeBytes, a.SHA256, a.UploadedBy)
	if isUniqueViolation(err) {
		return ErrConflict
	}
	return err
}
