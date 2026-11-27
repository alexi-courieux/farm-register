-- SPDX-FileCopyrightText: Farm Register contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- A farm its owner removed from the server is kept, out of everyone's reach, until purge_after
-- (30 days by default), so support can restore it after a mistake; then it is erased
-- (docs/operations/removed-farms.md).

-- +goose Up
ALTER TABLE farms ADD COLUMN removed_at timestamptz;
ALTER TABLE farms ADD COLUMN removed_by uuid REFERENCES users (id);
ALTER TABLE farms ADD COLUMN purge_after timestamptz;
CREATE INDEX farms_purge_after ON farms (purge_after) WHERE removed_at IS NOT NULL;

-- +goose Down
DROP INDEX farms_purge_after;
ALTER TABLE farms DROP COLUMN purge_after;
ALTER TABLE farms DROP COLUMN removed_by;
ALTER TABLE farms DROP COLUMN removed_at;
