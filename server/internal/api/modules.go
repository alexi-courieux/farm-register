// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package api

import (
	"bytes"
	"encoding/json"
	"net/http"
	"regexp"

	apitypes "github.com/alexi-courieux/farm-register/server/internal/api/generated"
	"github.com/alexi-courieux/farm-register/server/internal/schema"
	"github.com/alexi-courieux/farm-register/server/internal/store"
)

const maxManifestBytes = 256 << 10

var moduleIDPattern = regexp.MustCompile(`^[a-z][a-z0-9_]*$`)

func toFarmModule(m store.FarmModule) apitypes.FarmModule {
	return apitypes.FarmModule{ModuleId: m.ModuleID, Version: m.Version, Enabled: m.Enabled, Manifest: m.Manifest, UpdatedAt: m.UpdatedAt, UpdatedBy: m.UpdatedBy}
}

func (s *Server) listModules(w http.ResponseWriter, r *http.Request, a access) error {
	return s.store.InFarm(r.Context(), a.farmID, func(f store.F) error {
		mods, err := f.Modules(r.Context())
		if err != nil {
			return err
		}
		out := make([]apitypes.FarmModule, 0, len(mods))
		for _, m := range mods {
			out = append(out, toFarmModule(m))
		}
		writeJSON(w, http.StatusOK, out)
		return nil
	})
}

// putModule registers a module's declarative manifest. The whole set of enabled modules must
// still load together (dependencies, namespaces, scopes), as in the app's registry.
func (s *Server) putModule(w http.ResponseWriter, r *http.Request, a access) error {
	moduleID := r.PathValue("moduleId")
	if !moduleIDPattern.MatchString(moduleID) || moduleID == "core" {
		return errorf(http.StatusNotFound, "not_found", "Not found")
	}
	var req apitypes.ModuleRegistration
	if err := decodeJSON(w, r, &req); err != nil {
		return err
	}
	if len(req.Manifest) > maxManifestBytes {
		return errorf(http.StatusRequestEntityTooLarge, "too_large", "The manifest is too large")
	}
	var mod schema.Module
	if err := json.Unmarshal(req.Manifest, &mod); err != nil {
		return errorf(http.StatusBadRequest, "invalid_module", "The manifest isn't valid: "+err.Error())
	}
	if mod.ID != moduleID || mod.Version != req.Version {
		return errorf(http.StatusBadRequest, "invalid_module", "The manifest's id and version must match the request")
	}
	enabled := req.Enabled == nil || *req.Enabled
	var compact bytes.Buffer
	if err := json.Compact(&compact, req.Manifest); err != nil {
		return errorf(http.StatusBadRequest, "invalid_module", err.Error())
	}
	return s.store.InFarm(r.Context(), a.farmID, func(f store.F) error {
		mods, err := f.Modules(r.Context())
		if err != nil {
			return err
		}
		var set []schema.Module
		for _, m := range mods {
			if m.ModuleID == moduleID || !m.Enabled {
				continue
			}
			var other schema.Module
			if err := json.Unmarshal(m.Manifest, &other); err != nil {
				return err
			}
			set = append(set, other)
		}
		if enabled {
			set = append(set, mod)
		}
		if _, err := schema.NewRegistry(set); err != nil {
			return errorf(http.StatusBadRequest, "invalid_module", err.Error())
		}
		fm := store.FarmModule{ModuleID: moduleID, Version: req.Version, Manifest: compact.Bytes(), Enabled: enabled, UpdatedBy: a.user.ID}
		if err := f.PutModule(r.Context(), fm); err != nil {
			return err
		}
		if err := f.Audit(r.Context(), a.user.ID, "module.registered", moduleID, map[string]any{"version": req.Version, "enabled": enabled}); err != nil {
			return err
		}
		mods, err = f.Modules(r.Context())
		if err != nil {
			return err
		}
		for _, m := range mods {
			if m.ModuleID == moduleID {
				writeJSON(w, http.StatusOK, toFarmModule(m))
			}
		}
		return nil
	})
}
