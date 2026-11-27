// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Package storage keeps attachment files (photos of prescriptions, passports, delivery notes).
// Files are immutable and stored under their farm, id and SHA-256, so two uploads with the same
// id but different bytes can never overwrite each other; the database says which one counts.
package storage

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"

	"github.com/google/uuid"
)

// ErrNotFound is returned for a file that isn't stored.
var ErrNotFound = errors.New("attachment not found")

type Storage interface {
	// Put stores the file if it isn't there yet. sha256 is its hex digest and size its length, already checked.
	Put(ctx context.Context, farmID, id uuid.UUID, sha256 string, r io.Reader, size int64) error
	Open(ctx context.Context, farmID, id uuid.UUID, sha256 string) (io.ReadCloser, error)
	// Delete removes a file (its farm was removed from the server). A missing file is not an error.
	Delete(ctx context.Context, farmID, id uuid.UUID, sha256 string) error
}

// Disk stores files in a directory: <dir>/<farm id>/<attachment id>-<sha256>.
type Disk struct{ Dir string }

func (d Disk) path(farmID, id uuid.UUID, sha256 string) string {
	return filepath.Join(d.Dir, farmID.String(), id.String()+"-"+sha256)
}

func (d Disk) Put(_ context.Context, farmID, id uuid.UUID, sha256 string, r io.Reader, _ int64) error {
	final := d.path(farmID, id, sha256)
	if _, err := os.Stat(final); err == nil {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(final), 0o750); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(final), ".upload-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err := io.Copy(tmp, r); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	// Same name means same bytes, so replacing a file another upload just wrote is harmless.
	return os.Rename(tmp.Name(), final)
}

func (d Disk) Delete(_ context.Context, farmID, id uuid.UUID, sha256 string) error {
	err := os.Remove(d.path(farmID, id, sha256))
	if errors.Is(err, fs.ErrNotExist) {
		err = nil
	}
	// The farm's folder goes with its last file; still in use, it stays (Remove fails, ignored).
	_ = os.Remove(filepath.Dir(d.path(farmID, id, sha256)))
	return err
}

func (d Disk) Open(_ context.Context, farmID, id uuid.UUID, sha256 string) (io.ReadCloser, error) {
	f, err := os.Open(d.path(farmID, id, sha256))
	if errors.Is(err, fs.ErrNotExist) {
		return nil, ErrNotFound
	}
	return f, err
}
