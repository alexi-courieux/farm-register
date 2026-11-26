-- SPDX-FileCopyrightText: Farm Register contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Client sync (ADR 0010): the author directory and the farm's shared settings.

-- +goose Up

-- Names of the profiles that recorded events on a device before they had an account (the
-- profile id is the events' author), and the account each one was later linked to.
CREATE TABLE farm_authors (
    farm_id    uuid NOT NULL REFERENCES farms (id),
    author_id  uuid NOT NULL,
    name       text NOT NULL,
    user_id    uuid REFERENCES users (id),
    updated_by uuid NOT NULL REFERENCES users (id),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (farm_id, author_id)
);

-- What every device of the farm needs: country, holding number, the register cover's address and holder.
ALTER TABLE farms ADD COLUMN settings jsonb NOT NULL DEFAULT '{}';

GRANT SELECT, INSERT, UPDATE ON farm_authors TO farm_register_app;
ALTER TABLE farm_authors ENABLE ROW LEVEL SECURITY;
CREATE POLICY farm_isolation ON farm_authors TO farm_register_app
    USING (farm_id = NULLIF(current_setting('app.farm_id', true), '')::uuid)
    WITH CHECK (farm_id = NULLIF(current_setting('app.farm_id', true), '')::uuid);

-- +goose Down
ALTER TABLE farms DROP COLUMN settings;
DROP TABLE farm_authors;
