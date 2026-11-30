-- SPDX-FileCopyrightText: Farm Register contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Passkeys (ADR 0015): a person's WebAuthn credentials, and the short-lived challenges of the
-- ceremonies that add or use them. Like login_codes, account-level tables outside any farm.

-- +goose Up
CREATE TABLE passkeys (
    id                uuid PRIMARY KEY,
    user_id           uuid NOT NULL REFERENCES users (id),
    -- The authenticator's credential id, as the browser or phone sends it back at sign-in.
    credential_id     bytea NOT NULL UNIQUE,
    -- go-webauthn's Credential: public key, flags, signature counter, transports.
    credential        jsonb NOT NULL,
    name              text NOT NULL DEFAULT '',
    -- The device it was added from: signing that device out remotely removes it too.
    created_by_device uuid REFERENCES devices (id),
    created_at        timestamptz NOT NULL DEFAULT now(),
    last_used_at      timestamptz
);
CREATE INDEX passkeys_user ON passkeys (user_id);

-- One ceremony: adding a passkey (user_id set), signing in, or a step-up (user_id set: this
-- person proves it's them, to add a passkey or sign a device out). Used once.
CREATE TABLE webauthn_challenges (
    id         uuid PRIMARY KEY,
    user_id    uuid REFERENCES users (id),
    purpose    text NOT NULL CHECK (purpose IN ('register', 'sign_in', 'step_up')),
    session    jsonb NOT NULL,
    expires_at timestamptz NOT NULL,
    used_at    timestamptz
);
CREATE INDEX webauthn_challenges_expiry ON webauthn_challenges (expires_at);
CREATE INDEX webauthn_challenges_user ON webauthn_challenges (user_id, purpose) WHERE user_id IS NOT NULL;

-- An emailed code can also confirm adding a passkey.
ALTER TABLE login_codes DROP CONSTRAINT login_codes_purpose_check;
ALTER TABLE login_codes ADD CONSTRAINT login_codes_purpose_check
    CHECK (purpose IN ('sign_in', 'sign_out_device', 'add_passkey'));

-- +goose Down
DELETE FROM login_codes WHERE purpose = 'add_passkey';
ALTER TABLE login_codes DROP CONSTRAINT login_codes_purpose_check;
ALTER TABLE login_codes ADD CONSTRAINT login_codes_purpose_check
    CHECK (purpose IN ('sign_in', 'sign_out_device'));
DROP TABLE webauthn_challenges;
DROP TABLE passkeys;
