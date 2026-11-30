-- SPDX-FileCopyrightText: Farm Register contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Passkeys (ADR 0015): a person's WebAuthn credentials, and the short-lived challenges of the
-- ceremonies that add or use them. Like login_codes, account-level tables outside any farm.

-- +goose Up
CREATE TABLE passkeys (
    id            uuid PRIMARY KEY,
    user_id       uuid NOT NULL REFERENCES users (id),
    -- The authenticator's credential id, as the browser or phone sends it back at sign-in.
    credential_id bytea NOT NULL UNIQUE,
    -- go-webauthn's Credential: public key, flags, signature counter, transports.
    credential    jsonb NOT NULL,
    name          text NOT NULL DEFAULT '',
    created_at    timestamptz NOT NULL DEFAULT now(),
    last_used_at  timestamptz
);
CREATE INDEX passkeys_user ON passkeys (user_id);

-- One ceremony: adding a passkey (user_id set), signing in, or confirming a device sign-out.
-- Used once; only the server reads its session.
CREATE TABLE webauthn_challenges (
    id         uuid PRIMARY KEY,
    user_id    uuid REFERENCES users (id),
    purpose    text NOT NULL CHECK (purpose IN ('register', 'sign_in', 'sign_out_device')),
    session    jsonb NOT NULL,
    expires_at timestamptz NOT NULL,
    used_at    timestamptz
);

-- +goose Down
DROP TABLE webauthn_challenges;
DROP TABLE passkeys;
