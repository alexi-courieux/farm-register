// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"

	apitypes "github.com/alexi-courieux/farm-register/server/internal/api/generated"
	"github.com/alexi-courieux/farm-register/server/internal/mail"
	"github.com/alexi-courieux/farm-register/server/internal/permissions"
	"github.com/alexi-courieux/farm-register/server/internal/schema"
	"github.com/alexi-courieux/farm-register/server/internal/store"
)

func (s *Server) createFarm(w http.ResponseWriter, r *http.Request, sess session) {
	var req apitypes.CreateFarmRequest
	if err := decodeJSON(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" || len(name) > 200 {
		writeError(w, http.StatusBadRequest, "invalid_request", "name is required (at most 200 characters)")
		return
	}
	settings, err := checkSettings(req.Settings)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	var farm store.Farm
	var owner store.Membership
	err = s.store.Tx(r.Context(), func(q store.Q) error {
		var err error
		if farm, err = q.CreateFarm(r.Context(), req.Id, name, sess.user.ID); err != nil {
			return err
		}
		if settings != nil {
			if err := q.SetFarmSettings(r.Context(), farm.ID, settings); err != nil {
				return err
			}
			farm.Settings = settings
		}
		periods, err := q.MembershipsOf(r.Context(), farm.ID, sess.user.ID)
		if err == nil && len(periods) > 0 {
			owner = periods[0]
		}
		return err
	})
	if errors.Is(err, store.ErrConflict) {
		writeError(w, http.StatusConflict, "farm_exists", "A farm with this id is already on the server")
		return
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, s.toFarmAccess(farm, owner))
}

func (s *Server) getFarm(w http.ResponseWriter, r *http.Request, a access) error {
	return s.store.InFarm(r.Context(), a.farmID, func(f store.F) error {
		farm, err := f.Farm(r.Context())
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, s.toFarmAccess(farm, *a.current))
		return nil
	})
}

const maxSettingsBytes = 16 << 10

// checkSettings checks farm settings: a JSON object of at most 16 KB, compacted. Nil when absent.
func checkSettings(raw *apitypes.FarmSettings) (json.RawMessage, error) {
	if raw == nil || len(*raw) == 0 || string(*raw) == "null" {
		return nil, nil
	}
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(*raw, &obj); err != nil {
		return nil, errorf(http.StatusBadRequest, "invalid_request", "settings must be an object")
	}
	// Only what every device needs (schema/api/openapi.yaml, FarmSettings): short strings.
	limits := map[string]int{"country": 2, "holding_number": 40, "address": 500, "holder": 500}
	for k, v := range obj {
		max, ok := limits[k]
		var str string
		if !ok || json.Unmarshal(v, &str) != nil || len([]rune(str)) > max {
			return nil, errorf(http.StatusBadRequest, "invalid_request", "settings: unknown or too long field "+k)
		}
	}
	var compact bytes.Buffer
	if err := json.Compact(&compact, *raw); err != nil {
		return nil, errorf(http.StatusBadRequest, "invalid_request", "settings must be an object")
	}
	if compact.Len() > maxSettingsBytes || bytes.Contains(compact.Bytes(), []byte(`\u0000`)) {
		return nil, errorf(http.StatusBadRequest, "invalid_request", "settings are too large or hold the NUL character")
	}
	return compact.Bytes(), nil
}

func (s *Server) patchFarm(w http.ResponseWriter, r *http.Request, a access) error {
	var req apitypes.UpdateFarmRequest
	if err := decodeJSON(w, r, &req); err != nil {
		return err
	}
	var name string
	if req.Name != nil {
		name = strings.TrimSpace(*req.Name)
		if name == "" || len(name) > 200 {
			return errorf(http.StatusBadRequest, "invalid_request", "name can't be empty (at most 200 characters)")
		}
	}
	settings, err := checkSettings(req.Settings)
	if err != nil {
		return err
	}
	if name == "" && settings == nil {
		return errorf(http.StatusBadRequest, "invalid_request", "Give a name or settings")
	}
	return s.store.InFarm(r.Context(), a.farmID, func(f store.F) error {
		if name != "" {
			if err := f.RenameFarm(r.Context(), name); err != nil {
				return err
			}
			if err := f.Audit(r.Context(), a.user.ID, "farm.renamed", "", nil); err != nil {
				return err
			}
		}
		if settings != nil {
			if err := f.SetFarmSettings(r.Context(), settings); err != nil {
				return err
			}
			if err := f.Audit(r.Context(), a.user.ID, "farm.settings_changed", "", nil); err != nil {
				return err
			}
		}
		farm, err := f.Farm(r.Context())
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, toFarm(farm))
		return nil
	})
}

// deleteFarm removes the farm from the server, for everyone (its owner's choice). Only a full
// owner, who must type the farm's name. Members' devices delete their copy at their next
// connection; the owner's devices keep theirs (ADR 0010).
func (s *Server) deleteFarm(w http.ResponseWriter, r *http.Request, a access) error {
	if a.current == nil || !isFullOwner(*a.current) {
		return errorf(http.StatusForbidden, "forbidden", "Only a farm owner can remove the farm from the server")
	}
	var req apitypes.DeleteFarmRequest
	if err := decodeJSON(w, r, &req); err != nil {
		return err
	}
	var name string
	err := s.store.InFarm(r.Context(), a.farmID, func(f store.F) error {
		farm, err := f.Farm(r.Context())
		name = farm.Name
		return err
	})
	if err != nil {
		return err
	}
	if strings.TrimSpace(req.ConfirmName) != name {
		return errorf(http.StatusBadRequest, "confirm_name_mismatch", "Type the farm's name to confirm")
	}
	// Kept out of reach for the retention period (support can restore it), then purged.
	now := s.now()
	purgeAfter := now.Add(time.Duration(s.cfg.RemovedFarmDays) * 24 * time.Hour)
	err = s.store.Tx(r.Context(), func(q store.Q) error {
		return q.RemoveFarm(r.Context(), a.farmID, a.user.ID, now, purgeAfter)
	})
	if err != nil {
		return err
	}
	s.logFor(r.Context()).Info("farm removed by its owner", "farm_id", a.farmID.String(), "user_id", a.user.ID.String(), "purge_after", purgeAfter.Format(time.RFC3339))
	if s.cfg.RemovedFarmDays == 0 {
		if _, err := s.PurgeDue(r.Context()); err != nil {
			return err
		}
	}
	w.WriteHeader(http.StatusNoContent)
	return nil
}

// PurgeFarm erases a removed farm now, files included (support: an erasure request). The
// farm must have been removed first.
func (s *Server) PurgeFarm(ctx context.Context, farmID uuid.UUID) error {
	var files []store.StoredFile
	err := s.store.Tx(ctx, func(q store.Q) error {
		removed, err := q.RemovedFarms(ctx)
		if err != nil {
			return err
		}
		if !slices.ContainsFunc(removed, func(f store.RemovedFarm) bool { return f.ID == farmID }) {
			return store.ErrNotFound
		}
		files, err = q.PurgeFarm(ctx, farmID)
		return err
	})
	if err != nil {
		return err
	}
	// Files after the commit: a failure leaves an orphan file, never a farm without its files.
	failed := 0
	for _, f := range files {
		if err := s.files.Delete(ctx, farmID, f.ID, f.SHA256); err != nil {
			failed++
		}
	}
	s.logFor(ctx).Info("removed farm purged", "farm_id", farmID.String(), "files", len(files), "files_failed", failed)
	return nil
}

// PurgeDue erases the removed farms whose retention has ended. Returns how many.
func (s *Server) PurgeDue(ctx context.Context) (int, error) {
	var due []uuid.UUID
	err := s.store.Tx(ctx, func(q store.Q) error {
		var err error
		due, err = q.FarmsToPurge(ctx, s.now())
		return err
	})
	if err != nil {
		return 0, err
	}
	for _, id := range due {
		if err := s.PurgeFarm(ctx, id); err != nil {
			return 0, err
		}
	}
	return len(due), nil
}

func (s *Server) listMembers(w http.ResponseWriter, r *http.Request, a access) error {
	return s.store.InFarm(r.Context(), a.farmID, func(f store.F) error {
		periods, err := f.Memberships(r.Context())
		if err != nil {
			return err
		}
		out := make([]apitypes.MembershipPeriod, 0, len(periods))
		for _, m := range periods {
			p := toPeriod(m)
			// Names are for everyone in the farm; email addresses only for those who manage members.
			if !a.can("members.manage") && m.UserID != a.user.ID {
				p.Email = ""
			}
			out = append(out, p)
		}
		writeJSON(w, http.StatusOK, out)
		return nil
	})
}

// checkGrant checks a role and scopes a manager wants to give: they must exist, and the manager
// can't give access they don't have themselves (no promoting oneself through a helper).
func (s *Server) checkGrant(a access, reg *schema.Registry, role string, scopes *[]string) error {
	roles := s.core.Roles()
	if _, ok := roles[role]; !ok {
		return errorf(http.StatusBadRequest, "invalid_role", "Unknown role "+role)
	}
	if role == "owner" && scopes == nil && !isFullOwner(*a.current) {
		return errorf(http.StatusForbidden, "forbidden", "Only an owner can make someone owner")
	}
	granted := roles[role]
	if scopes != nil {
		for _, sc := range *scopes {
			if !reg.KnownScope(sc) {
				return errorf(http.StatusBadRequest, "invalid_scope", "Unknown scope "+sc)
			}
		}
		granted = *scopes
	}
	for _, sc := range granted {
		if !a.can(sc) {
			return errorf(http.StatusForbidden, "forbidden", "You can't give access you don't have yourself ("+sc+")")
		}
	}
	return nil
}

// isFullOwner: the owner role with its default scopes (not a custom set).
func isFullOwner(m store.Membership) bool { return m.Role == "owner" && m.Scopes == nil }

// mayManage: a manager acts only on people who have no more access than they do, and only a full
// owner acts on an owner (someone given members.manage can't strip the owners).
func (s *Server) mayManage(a access, all []store.Membership, userID uuid.UUID, now time.Time) error {
	for _, m := range all {
		if m.UserID != userID || !m.ActiveAt(now) {
			continue
		}
		if isOwnerAt(m, now) && !isFullOwner(*a.current) {
			return errorf(http.StatusForbidden, "forbidden", "Only an owner can change another owner's access")
		}
		for _, sc := range permissions.ScopesOf(toPermission(m), s.core.Roles()) {
			if !a.can(sc) {
				return errorf(http.StatusForbidden, "forbidden", "This person has access you don't have ("+sc+")")
			}
		}
	}
	return nil
}

// isOwnerAt: the period gives full control of the farm at t.
func isOwnerAt(m store.Membership, t time.Time) bool {
	return m.ActiveAt(t) && m.Role == "owner" && m.Scopes == nil
}

// otherOwners counts the people other than userID who own the farm at t.
func otherOwners(periods []store.Membership, userID uuid.UUID, t time.Time) int {
	seen := map[uuid.UUID]bool{}
	for _, m := range periods {
		if m.UserID != userID && isOwnerAt(m, t) {
			seen[m.UserID] = true
		}
	}
	return len(seen)
}

func (s *Server) setMember(w http.ResponseWriter, r *http.Request, a access) error {
	userID, err := pathUUID(r, "userId")
	if err != nil {
		return err
	}
	var req apitypes.SetMemberRequest
	if err := decodeJSON(w, r, &req); err != nil {
		return err
	}
	now := s.now()
	effective := now
	if req.ValidFrom != nil && req.ValidFrom.After(now) {
		effective = *req.ValidFrom
	}
	if req.ValidUntil != nil && !req.ValidUntil.After(effective) {
		return errorf(http.StatusBadRequest, "invalid_request", "valid_until must be after the change starts")
	}
	return s.store.InFarm(r.Context(), a.farmID, func(f store.F) error {
		reg, err := s.farmRegistry(r, f)
		if err != nil {
			return err
		}
		if err := s.checkGrant(a, reg, req.Role, req.Scopes); err != nil {
			return err
		}
		all, err := f.Memberships(r.Context())
		if err != nil {
			return err
		}
		mine := slices.ContainsFunc(all, func(m store.Membership) bool { return m.UserID == userID && m.RevokedAt == nil })
		if !mine {
			return errorf(http.StatusNotFound, "not_found", "This person isn't a member of the farm; invite them instead")
		}
		if err := s.mayManage(a, all, userID, now); err != nil {
			return err
		}
		staysOwner := req.Role == "owner" && req.Scopes == nil && req.ValidUntil == nil
		if !staysOwner && otherOwners(all, userID, now) == 0 {
			return errorf(http.StatusConflict, "last_owner", "The farm needs another owner before this one can change")
		}
		if err := f.EndMembershipsAt(r.Context(), userID, effective); err != nil {
			return err
		}
		m := store.Membership{UserID: userID, Role: req.Role, ValidFrom: &effective, ValidUntil: req.ValidUntil, InvitedBy: &a.user.ID}
		if req.Scopes != nil {
			m.Scopes = *req.Scopes
		}
		m, err = f.AddMembership(r.Context(), m)
		if err != nil {
			return err
		}
		details := map[string]any{"role": m.Role, "scopes": m.Scopes, "valid_from": m.ValidFrom, "valid_until": m.ValidUntil}
		if err := f.Audit(r.Context(), a.user.ID, "member.changed", userID.String(), details); err != nil {
			return err
		}
		periods, err := f.MembershipsOf(r.Context(), userID)
		if err != nil {
			return err
		}
		writeJSON(w, http.StatusOK, toPeriod(periods[len(periods)-1]))
		return nil
	})
}

func (s *Server) removeMember(w http.ResponseWriter, r *http.Request, a access) error {
	userID, err := pathUUID(r, "userId")
	if err != nil {
		return err
	}
	now := s.now()
	return s.store.InFarm(r.Context(), a.farmID, func(f store.F) error {
		all, err := f.Memberships(r.Context())
		if err != nil {
			return err
		}
		if otherOwners(all, userID, now) == 0 {
			return errorf(http.StatusConflict, "last_owner", "The farm needs another owner before this one can leave")
		}
		if err := s.mayManage(a, all, userID, now); err != nil {
			return err
		}
		ok, err := f.RevokeMember(r.Context(), userID, now)
		if err != nil {
			return err
		}
		if !ok {
			return errorf(http.StatusNotFound, "not_found", "This person isn't a member of the farm")
		}
		if err := f.Audit(r.Context(), a.user.ID, "member.removed", userID.String(), nil); err != nil {
			return err
		}
		w.WriteHeader(http.StatusNoContent)
		return nil
	})
}

func (s *Server) listInvitations(w http.ResponseWriter, r *http.Request, a access) error {
	return s.store.InFarm(r.Context(), a.farmID, func(f store.F) error {
		list, err := f.Invitations(r.Context())
		if err != nil {
			return err
		}
		out := make([]apitypes.Invitation, 0, len(list))
		for _, i := range list {
			out = append(out, toInvitation(i))
		}
		writeJSON(w, http.StatusOK, out)
		return nil
	})
}

const (
	maxInvitationsPerDay  = 30
	maxPendingInvitations = 50
)

func (s *Server) createInvitation(w http.ResponseWriter, r *http.Request, a access) error {
	var req apitypes.CreateInvitationRequest
	if err := decodeJSON(w, r, &req); err != nil {
		return err
	}
	now := s.now()
	inv := store.Invitation{Role: req.Role, ValidFrom: req.ValidFrom, ValidUntil: req.ValidUntil, CreatedBy: a.user.ID}
	if req.Email != nil && strings.TrimSpace(*req.Email) != "" {
		email, ok := normalizeEmail(*req.Email)
		if !ok {
			return errorf(http.StatusBadRequest, "invalid_email", "This doesn't look like an email address")
		}
		inv.Email = &email
	}
	if req.Scopes != nil {
		inv.Scopes = *req.Scopes
	}
	days := 7
	if req.ExpiresInDays != nil {
		days = *req.ExpiresInDays
	}
	if days < 1 || days > 30 {
		return errorf(http.StatusBadRequest, "invalid_request", "expires_in_days must be between 1 and 30")
	}
	inv.ExpiresAt = now.Add(time.Duration(days) * 24 * time.Hour)
	if req.ValidUntil != nil && !req.ValidUntil.After(now) {
		return errorf(http.StatusBadRequest, "invalid_request", "valid_until must be in the future")
	}
	// Invitations send email from this server's domain: cap them, so it can't relay spam.
	err := s.store.Tx(r.Context(), func(q store.Q) error {
		n, err := q.CountInvitationsBySince(r.Context(), a.user.ID, now.Add(-24*time.Hour))
		if err == nil && n >= maxInvitationsPerDay {
			return errorf(http.StatusTooManyRequests, "rate_limited", "You have sent many invitations today; try again tomorrow")
		}
		return err
	})
	if err != nil {
		return err
	}
	token, hash := newToken("fri_")
	var created store.Invitation
	var farmName string
	err = s.store.InFarm(r.Context(), a.farmID, func(f store.F) error {
		pending, err := f.CountPendingInvitations(r.Context(), now)
		if err != nil {
			return err
		}
		if pending >= maxPendingInvitations {
			return errorf(http.StatusConflict, "too_many_invitations", "The farm has many open invitations; withdraw some first")
		}
		reg, err := s.farmRegistry(r, f)
		if err != nil {
			return err
		}
		if err := s.checkGrant(a, reg, req.Role, req.Scopes); err != nil {
			return err
		}
		if created, err = f.CreateInvitation(r.Context(), inv, hash); err != nil {
			return err
		}
		farm, err := f.Farm(r.Context())
		if err != nil {
			return err
		}
		farmName = farm.Name
		return f.Audit(r.Context(), a.user.ID, "invitation.created", created.ID.String(), map[string]any{"role": inv.Role, "scopes": inv.Scopes, "valid_until": inv.ValidUntil})
	})
	if err != nil {
		return err
	}
	if inv.Email != nil && s.mailer.Enabled() {
		inviter := a.user.DisplayName
		if inviter == "" {
			inviter = a.user.Email
		}
		language := ""
		if req.Language != nil {
			language = string(*req.Language)
		}
		if err := s.mailer.Send(r.Context(), mail.Invitation(*inv.Email, language, farmName, inviter, token, s.cfg.PublicURL)); err != nil {
			// The invitation exists and its token is in the answer: the owner can pass it on another way.
			s.logFor(r.Context()).Error("sending an invitation failed", "invitation_id", created.ID, "err", err)
		}
	}
	writeJSON(w, http.StatusCreated, apitypes.CreatedInvitation{Invitation: toInvitation(created), Token: token})
	return nil
}

func (s *Server) revokeInvitation(w http.ResponseWriter, r *http.Request, a access) error {
	id, err := pathUUID(r, "invitationId")
	if err != nil {
		return err
	}
	return s.store.InFarm(r.Context(), a.farmID, func(f store.F) error {
		if err := f.RevokeInvitation(r.Context(), id); err != nil {
			return err
		}
		if err := f.Audit(r.Context(), a.user.ID, "invitation.revoked", id.String(), nil); err != nil {
			return err
		}
		w.WriteHeader(http.StatusNoContent)
		return nil
	})
}

func (s *Server) acceptInvitation(w http.ResponseWriter, r *http.Request, sess session) {
	var req apitypes.AcceptInvitationRequest
	if err := decodeJSON(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	now := s.now()
	invalid := errorf(http.StatusNotFound, "invalid_invitation", "This invitation is wrong, has expired, or was already used")
	var inv store.Invitation
	err := s.store.Tx(r.Context(), func(q store.Q) error {
		var err error
		inv, err = q.InvitationByToken(r.Context(), hashToken(strings.TrimSpace(req.Token)))
		if errors.Is(err, store.ErrNotFound) {
			return invalid
		}
		return err
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if inv.Email != nil && *inv.Email != sess.user.Email {
		s.fail(w, r, errorf(http.StatusForbidden, "wrong_account", "This invitation is for another email address"))
		return
	}
	var result apitypes.FarmAccess
	err = s.store.InFarm(r.Context(), inv.FarmID, func(f store.F) error {
		inv, err := f.InvitationForUpdate(r.Context(), inv.ID)
		if err != nil {
			return err
		}
		if !inv.Pending(now) {
			return invalid
		}
		current, err := f.MembershipsOf(r.Context(), sess.user.ID)
		if err != nil {
			return err
		}
		if slices.ContainsFunc(current, func(m store.Membership) bool { return m.ActiveAt(now) }) {
			return errorf(http.StatusConflict, "already_member", "You are already a member of this farm; the owner can change your access instead")
		}
		start := now
		if inv.ValidFrom != nil && inv.ValidFrom.After(now) {
			start = *inv.ValidFrom
		}
		// Joining again (after an expiry) closes what's left of earlier periods.
		if err := f.EndMembershipsAt(r.Context(), sess.user.ID, start); err != nil {
			return err
		}
		m, err := f.AddMembership(r.Context(), store.Membership{UserID: sess.user.ID, Role: inv.Role, Scopes: inv.Scopes, ValidFrom: &start, ValidUntil: inv.ValidUntil, InvitedBy: &inv.CreatedBy})
		if err != nil {
			return err
		}
		if err := f.AcceptInvitation(r.Context(), inv.ID, sess.user.ID); err != nil {
			return err
		}
		if err := f.Audit(r.Context(), sess.user.ID, "invitation.accepted", inv.ID.String(), map[string]any{"role": m.Role}); err != nil {
			return err
		}
		farm, err := f.Farm(r.Context())
		if err != nil {
			return err
		}
		result = s.toFarmAccess(farm, m)
		return nil
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (s *Server) farmDevices(w http.ResponseWriter, r *http.Request, a access) error {
	return s.store.InFarm(r.Context(), a.farmID, func(f store.F) error {
		devices, err := f.Devices(r.Context())
		if err != nil {
			return err
		}
		out := make([]apitypes.FarmDevice, 0, len(devices))
		for _, d := range devices {
			out = append(out, apitypes.FarmDevice{
				Id: d.ID, UserId: d.UserID, ClientDeviceId: d.ClientDeviceID, Name: d.Name, Platform: d.Platform,
				// No last_seen_at: it is updated by requests to any farm, so it would show activity elsewhere.
				CreatedAt: d.CreatedAt, RevokedAt: d.RevokedAt, Blocked: d.Blocked,
			})
		}
		writeJSON(w, http.StatusOK, out)
		return nil
	})
}

func (s *Server) blockDevice(w http.ResponseWriter, r *http.Request, a access) error {
	return s.setDeviceBlock(w, r, a, true)
}

func (s *Server) unblockDevice(w http.ResponseWriter, r *http.Request, a access) error {
	return s.setDeviceBlock(w, r, a, false)
}

func (s *Server) setDeviceBlock(w http.ResponseWriter, r *http.Request, a access, block bool) error {
	deviceID, err := pathUUID(r, "deviceId")
	if err != nil {
		return err
	}
	if block && deviceID == a.device.ID {
		return errorf(http.StatusConflict, "own_device", "You can't shut out the device you are using")
	}
	return s.store.InFarm(r.Context(), a.farmID, func(f store.F) error {
		devices, err := f.Devices(r.Context())
		if err != nil {
			return err
		}
		i := slices.IndexFunc(devices, func(d store.FarmDevice) bool { return d.ID == deviceID })
		if i < 0 {
			return errorf(http.StatusNotFound, "not_found", "No such device among the farm's people")
		}
		all, err := f.Memberships(r.Context())
		if err != nil {
			return err
		}
		if err := s.mayManage(a, all, devices[i].UserID, s.now()); err != nil {
			return err
		}
		action := "device.unblocked"
		if block {
			action = "device.blocked"
			err = f.BlockDevice(r.Context(), deviceID, a.user.ID)
		} else {
			err = f.UnblockDevice(r.Context(), deviceID)
		}
		if err != nil {
			return err
		}
		if err := f.Audit(r.Context(), a.user.ID, action, deviceID.String(), nil); err != nil {
			return err
		}
		w.WriteHeader(http.StatusNoContent)
		return nil
	})
}

func (s *Server) audit(w http.ResponseWriter, r *http.Request, a access) error {
	before, _ := strconv.ParseInt(r.URL.Query().Get("before"), 10, 64)
	limit := queryLimit(r)
	return s.store.InFarm(r.Context(), a.farmID, func(f store.F) error {
		entries, err := f.AuditLog(r.Context(), before, limit)
		if err != nil {
			return err
		}
		page := apitypes.AuditPage{Entries: make([]apitypes.AuditEntry, 0, len(entries))}
		for _, e := range entries {
			page.Entries = append(page.Entries, apitypes.AuditEntry{Id: e.ID, At: e.At, Actor: e.Actor, Action: e.Action, Target: e.Target, Details: e.Details})
		}
		if len(entries) == limit {
			next := entries[len(entries)-1].ID
			page.NextBefore = &next
		}
		writeJSON(w, http.StatusOK, page)
		return nil
	})
}

func queryLimit(r *http.Request) int {
	limit, err := strconv.Atoi(r.URL.Query().Get("limit"))
	if err != nil || limit < 1 {
		return 500
	}
	return min(limit, 1000)
}
