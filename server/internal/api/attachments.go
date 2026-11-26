// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package api

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"mime"
	"net/http"
	"os"
	"regexp"
	"strconv"

	apitypes "github.com/alexi-courieux/farm-register/server/internal/api/generated"
	"github.com/alexi-courieux/farm-register/server/internal/storage"
	"github.com/alexi-courieux/farm-register/server/internal/store"
)

// The envelope's media_type pattern (schema/events/envelope.json).
var mediaTypePattern = regexp.MustCompile(`^[a-z]+/[a-z0-9.+-]+$`)

func toAttachment(a store.Attachment) apitypes.Attachment {
	return apitypes.Attachment{Id: a.ID, MediaType: a.MediaType, SizeBytes: a.SizeBytes, Sha256: a.SHA256, CreatedAt: a.CreatedAt}
}

func (s *Server) putAttachment(w http.ResponseWriter, r *http.Request, a access) error {
	id, err := pathUUID(r, "attachmentId")
	if err != nil {
		return err
	}
	mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || !mediaTypePattern.MatchString(mediaType) {
		return errorf(http.StatusBadRequest, "invalid_request", "Content-Type must be the file's media type, e.g. image/jpeg")
	}
	// Stream it to a temporary file while hashing it, before any transaction: memory stays flat
	// and no database connection waits on a slow upload.
	tmp, err := os.CreateTemp("", "farm-upload-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	defer tmp.Close()
	hasher := sha256.New()
	size, err := io.Copy(io.MultiWriter(tmp, hasher), http.MaxBytesReader(w, r.Body, s.cfg.MaxAttachmentBytes))
	if err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			return errorf(http.StatusRequestEntityTooLarge, "too_large", "The file is larger than this server accepts ("+strconv.FormatInt(s.cfg.MaxAttachmentBytes>>20, 10)+" MB)")
		}
		return errorf(http.StatusBadRequest, "invalid_request", "The upload was cut short")
	}
	digest := hex.EncodeToString(hasher.Sum(nil))
	return s.store.InFarm(r.Context(), a.farmID, func(f store.F) error {
		existing, err := f.Attachment(r.Context(), id)
		if err == nil {
			if existing.SHA256 != digest {
				return errorf(http.StatusConflict, "conflict", "Another file is already stored with this id")
			}
			writeJSON(w, http.StatusOK, toAttachment(existing))
			return nil
		}
		if !errors.Is(err, store.ErrNotFound) {
			return err
		}
		// The file first: if the database insert then fails, a retry finds the file and adds the row.
		if _, err := tmp.Seek(0, io.SeekStart); err != nil {
			return err
		}
		if err := s.files.Put(r.Context(), a.farmID, id, digest, tmp, size); err != nil {
			return err
		}
		att := store.Attachment{ID: id, MediaType: mediaType, SizeBytes: size, SHA256: digest, UploadedBy: a.user.ID}
		if err := f.AddAttachment(r.Context(), att); err != nil {
			return err
		}
		stored, err := f.Attachment(r.Context(), id)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusCreated, toAttachment(stored))
		return nil
	})
}

func (s *Server) getAttachment(w http.ResponseWriter, r *http.Request, a access) error {
	id, err := pathUUID(r, "attachmentId")
	if err != nil {
		return err
	}
	var att store.Attachment
	err = s.store.InFarm(r.Context(), a.farmID, func(f store.F) error {
		att, err = f.Attachment(r.Context(), id)
		return err
	})
	if err != nil {
		return err
	}
	file, err := s.files.Open(r.Context(), a.farmID, id, att.SHA256)
	if errors.Is(err, storage.ErrNotFound) {
		return errorf(http.StatusNotFound, "not_found", "Not found")
	}
	if err != nil {
		return err
	}
	defer file.Close()
	h := w.Header()
	h.Set("Content-Type", att.MediaType)
	h.Set("Content-Length", strconv.FormatInt(att.SizeBytes, 10))
	// Never rendered as a page of this site, whatever was uploaded.
	h.Set("Content-Disposition", "attachment")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	h.Set("Cache-Control", "private, max-age=31536000, immutable")
	w.WriteHeader(http.StatusOK)
	_, _ = io.Copy(w, file)
	return nil
}
