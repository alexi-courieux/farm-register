-- SPDX-FileCopyrightText: Farm Register contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- An emailed code is for one thing: signing in, or signing one of your devices out from another.
-- Each has its own email, and a code works only for what its email said.

-- +goose Up
ALTER TABLE login_codes ADD COLUMN purpose text NOT NULL DEFAULT 'sign_in'
    CHECK (purpose IN ('sign_in', 'sign_out_device'));

-- +goose Down
ALTER TABLE login_codes DROP COLUMN purpose;
