// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package api

import (
	apitypes "github.com/alexi-courieux/farm-register/server/internal/api/generated"
	"github.com/alexi-courieux/farm-register/server/internal/permissions"
	"github.com/alexi-courieux/farm-register/server/internal/store"
)

func toUser(u store.User) apitypes.User {
	return apitypes.User{Id: u.ID, Email: u.Email, DisplayName: u.DisplayName}
}

func toDevice(d store.Device) apitypes.Device {
	return apitypes.Device{Id: d.ID, ClientDeviceId: d.ClientDeviceID, Name: d.Name, Platform: d.Platform, CreatedAt: d.CreatedAt, LastSeenAt: d.LastSeenAt, RevokedAt: d.RevokedAt}
}

func toFarm(f store.Farm) apitypes.Farm {
	farm := apitypes.Farm{Id: f.ID, Name: f.Name, CreatedAt: f.CreatedAt}
	if f.Settings != nil {
		settings := apitypes.FarmSettings(f.Settings)
		farm.Settings = &settings
	}
	return farm
}

func toAuthor(a store.Author) apitypes.Author {
	return apitypes.Author{AuthorId: a.AuthorID, Name: a.Name, UserId: a.UserID, UpdatedBy: a.UpdatedBy, UpdatedAt: a.UpdatedAt}
}

func (s *Server) toFarmAccess(f store.Farm, m store.Membership) apitypes.FarmAccess {
	scopes := permissions.ScopesOf(toPermission(m), s.core.Roles())
	if scopes == nil {
		scopes = []string{}
	}
	return apitypes.FarmAccess{Farm: toFarm(f), Role: m.Role, Scopes: scopes, ValidFrom: m.ValidFrom, ValidUntil: m.ValidUntil}
}

func toPeriod(m store.Membership) apitypes.MembershipPeriod {
	p := apitypes.MembershipPeriod{
		Id: m.ID, UserId: m.UserID, Email: m.Email, DisplayName: m.DisplayName, Role: m.Role,
		ValidFrom: m.ValidFrom, ValidUntil: m.ValidUntil, RevokedAt: m.RevokedAt, InvitedBy: m.InvitedBy, CreatedAt: m.CreatedAt,
	}
	if m.Scopes != nil {
		scopes := m.Scopes
		p.Scopes = &scopes
	}
	return p
}

func toInvitation(i store.Invitation) apitypes.Invitation {
	inv := apitypes.Invitation{
		Id: i.ID, Email: i.Email, Role: i.Role, ValidFrom: i.ValidFrom, ValidUntil: i.ValidUntil,
		CreatedBy: i.CreatedBy, CreatedAt: i.CreatedAt, ExpiresAt: i.ExpiresAt, AcceptedBy: i.AcceptedBy, AcceptedAt: i.AcceptedAt, RevokedAt: i.RevokedAt,
	}
	if i.Scopes != nil {
		scopes := i.Scopes
		inv.Scopes = &scopes
	}
	return inv
}
