-- SPDX-FileCopyrightText: Farm Register contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- A device signed out from another of its owner's devices (a lost phone) is told so, and deletes
-- the farms it held through that account (ADR 0010). A device's own logout, or an administrator
-- revoking every session, only sets revoked_at: those devices are asked to sign in again and keep
-- their data.

-- +goose Up
ALTER TABLE devices ADD COLUMN wipe_requested_at timestamptz;

-- +goose Down
ALTER TABLE devices DROP COLUMN wipe_requested_at;
