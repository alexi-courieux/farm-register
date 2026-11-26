// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package api

import (
	"errors"
	"net/http"
	"strings"

	"github.com/google/uuid"

	apitypes "github.com/alexi-courieux/farm-register/server/internal/api/generated"
	"github.com/alexi-courieux/farm-register/server/internal/store"
)

// The author directory (ADR 0010): events recorded on a device before their author had an
// account carry the device profile's id. The directory names those ids for every device, and
// records which account each profile became.

func (s *Server) listAuthors(w http.ResponseWriter, r *http.Request, a access) error {
	return s.store.InFarm(r.Context(), a.farmID, func(f store.F) error {
		authors, err := f.Authors(r.Context())
		if err != nil {
			return err
		}
		out := make([]apitypes.Author, 0, len(authors))
		for _, au := range authors {
			out = append(out, toAuthor(au))
		}
		writeJSON(w, http.StatusOK, out)
		return nil
	})
}

func (s *Server) putAuthor(w http.ResponseWriter, r *http.Request, a access) error {
	authorID, err := pathUUID(r, "authorId")
	if err != nil {
		return err
	}
	var req apitypes.PutAuthorRequest
	if err := decodeJSON(w, r, &req); err != nil {
		return err
	}
	name := strings.TrimSpace(req.Name)
	if name == "" || len(name) > 100 || strings.ContainsRune(name, 0) {
		return errorf(http.StatusBadRequest, "invalid_request", "name is required (at most 100 characters)")
	}
	// An account is named by its own display name: renaming one here would let a manager put
	// another name on someone's events.
	err = s.store.Tx(r.Context(), func(q store.Q) error {
		_, err := q.UserByID(r.Context(), authorID)
		if err == nil {
			return errorf(http.StatusConflict, "is_an_account", "This id is an account, not a device profile")
		}
		if errors.Is(err, store.ErrNotFound) {
			return nil
		}
		return err
	})
	if err != nil {
		return err
	}
	return s.store.InFarm(r.Context(), a.farmID, func(f store.F) error {
		var userID *uuid.UUID
		if req.UserId != nil {
			id := uuid.UUID(*req.UserId)
			periods, err := f.MembershipsOf(r.Context(), id)
			if err != nil {
				return err
			}
			if len(periods) == 0 {
				return errorf(http.StatusBadRequest, "not_a_member", "Link a profile only to a member of this farm")
			}
			userID = &id
		}
		before, err := f.Author(r.Context(), authorID)
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			return err
		}
		// Which account a profile became is part of the register's audit trail: once set, it stays.
		if before.UserID != nil && (userID == nil || *userID != *before.UserID) {
			return errorf(http.StatusConflict, "already_linked", "This profile is already linked to an account")
		}
		if err := f.PutAuthor(r.Context(), store.Author{AuthorID: authorID, Name: name, UserID: userID, UpdatedBy: a.user.ID}); err != nil {
			return err
		}
		details := map[string]any{"name": name}
		if before.Name != "" && before.Name != name {
			details["previous_name"] = before.Name
		}
		if userID != nil && before.UserID == nil {
			details["linked_to"] = userID.String()
		}
		if err := f.Audit(r.Context(), a.user.ID, "author.set", authorID.String(), details); err != nil {
			return err
		}
		saved, err := f.Author(r.Context(), authorID)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, toAuthor(saved))
		return nil
	})
}
