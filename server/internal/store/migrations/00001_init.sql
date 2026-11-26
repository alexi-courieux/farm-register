-- SPDX-FileCopyrightText: Farm Register contributors
-- SPDX-License-Identifier: AGPL-3.0-only

-- Accounts, farms, memberships and the event log (ADR 0009).

-- +goose Up
CREATE TABLE users (
    id           uuid PRIMARY KEY,
    email        text NOT NULL UNIQUE CHECK (email = lower(email)),
    display_name text NOT NULL DEFAULT '',
    created_at   timestamptz NOT NULL DEFAULT now()
);

-- One sign-in attempt by email code. Only the code's hash is kept.
CREATE TABLE login_codes (
    id         uuid PRIMARY KEY,
    email      text NOT NULL,
    code_hash  bytea NOT NULL,
    attempts   int NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    used_at    timestamptz
);
CREATE INDEX login_codes_email ON login_codes (email, created_at);

-- A person signed in on a device. The shared farm phone has one row per person.
CREATE TABLE devices (
    id               uuid PRIMARY KEY,
    user_id          uuid NOT NULL REFERENCES users (id),
    client_device_id text NOT NULL,
    name             text NOT NULL DEFAULT '',
    platform         text NOT NULL DEFAULT '',
    token_hash       bytea NOT NULL UNIQUE,
    created_at       timestamptz NOT NULL DEFAULT now(),
    last_seen_at     timestamptz,
    revoked_at       timestamptz
);
CREATE INDEX devices_user ON devices (user_id);

CREATE TABLE farms (
    id         uuid PRIMARY KEY,
    name       text NOT NULL,
    -- Last event sequence number: the push transaction locks this row, so numbers commit in order.
    event_seq  bigint NOT NULL DEFAULT 0,
    created_by uuid NOT NULL REFERENCES users (id),
    created_at timestamptz NOT NULL DEFAULT now()
);

-- A person's access to a farm during one period. A change of role or expiry closes the row and opens a new one.
CREATE TABLE memberships (
    id          uuid PRIMARY KEY,
    farm_id     uuid NOT NULL REFERENCES farms (id),
    user_id     uuid NOT NULL REFERENCES users (id),
    role        text NOT NULL,
    scopes      text[],
    valid_from  timestamptz,
    valid_until timestamptz,
    revoked_at  timestamptz,
    invited_by  uuid REFERENCES users (id),
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX memberships_farm_user ON memberships (farm_id, user_id);
CREATE INDEX memberships_user ON memberships (user_id);

CREATE TABLE invitations (
    id          uuid PRIMARY KEY,
    farm_id     uuid NOT NULL REFERENCES farms (id),
    email       text CHECK (email = lower(email)),
    role        text NOT NULL,
    scopes      text[],
    valid_from  timestamptz,
    valid_until timestamptz,
    token_hash  bytea NOT NULL UNIQUE,
    created_by  uuid NOT NULL REFERENCES users (id),
    created_at  timestamptz NOT NULL DEFAULT now(),
    expires_at  timestamptz NOT NULL,
    accepted_by uuid REFERENCES users (id),
    accepted_at timestamptz,
    revoked_at  timestamptz
);
CREATE INDEX invitations_farm ON invitations (farm_id);

-- The event log: append-only. body is the event as the device sent it.
CREATE TABLE events (
    farm_id       uuid NOT NULL REFERENCES farms (id),
    seq           bigint NOT NULL,
    id            uuid NOT NULL,
    type          text NOT NULL,
    occurred_at   timestamptz NOT NULL,
    author        text NOT NULL,
    body          jsonb NOT NULL,
    received_at   timestamptz NOT NULL DEFAULT now(),
    received_from uuid REFERENCES devices (id),
    PRIMARY KEY (farm_id, seq),
    UNIQUE (farm_id, id)
);

CREATE TABLE attachments (
    farm_id     uuid NOT NULL REFERENCES farms (id),
    id          uuid NOT NULL,
    media_type  text NOT NULL,
    size_bytes  bigint NOT NULL,
    sha256      text NOT NULL,
    uploaded_by uuid NOT NULL REFERENCES users (id),
    created_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (farm_id, id)
);

-- Modules enabled on a farm: the declarative part of each manifest (the server never runs module code).
CREATE TABLE farm_modules (
    farm_id    uuid NOT NULL REFERENCES farms (id),
    module_id  text NOT NULL,
    version    text NOT NULL,
    manifest   jsonb NOT NULL,
    enabled    boolean NOT NULL DEFAULT true,
    updated_by uuid NOT NULL REFERENCES users (id),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (farm_id, module_id)
);

-- A device the owner shut out of one farm (a lost phone), whoever signed in on it.
CREATE TABLE farm_device_blocks (
    farm_id    uuid NOT NULL REFERENCES farms (id),
    device_id  uuid NOT NULL REFERENCES devices (id),
    blocked_by uuid NOT NULL REFERENCES users (id),
    blocked_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (farm_id, device_id)
);

-- Who changed access or settings, and when. Events carry their own author.
CREATE TABLE audit_log (
    id      bigserial PRIMARY KEY,
    farm_id uuid NOT NULL REFERENCES farms (id),
    at      timestamptz NOT NULL DEFAULT now(),
    actor   uuid REFERENCES users (id),
    action  text NOT NULL,
    target  text NOT NULL DEFAULT '',
    details jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX audit_log_farm ON audit_log (farm_id, id);

-- Row-level security: farm transactions run as farm_register_app with app.farm_id set (ADR 0009).
-- +goose StatementBegin
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'farm_register_app') THEN
        CREATE ROLE farm_register_app NOLOGIN;
    END IF;
END
$$;
-- +goose StatementEnd
GRANT farm_register_app TO CURRENT_USER;
GRANT USAGE ON SCHEMA public TO farm_register_app;
GRANT SELECT ON users, devices TO farm_register_app;
GRANT SELECT, UPDATE ON farms TO farm_register_app;
GRANT SELECT, INSERT, UPDATE ON memberships, invitations, farm_modules TO farm_register_app;
GRANT SELECT, INSERT ON events, attachments, farm_device_blocks, audit_log TO farm_register_app;
GRANT DELETE ON farm_device_blocks TO farm_register_app;
GRANT USAGE ON SEQUENCE audit_log_id_seq TO farm_register_app;

-- Inside a farm, only the people of that farm and their devices are visible.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
CREATE POLICY farm_members ON users TO farm_register_app
    USING (id IN (SELECT user_id FROM memberships));
ALTER TABLE devices ENABLE ROW LEVEL SECURITY;
CREATE POLICY farm_members ON devices TO farm_register_app
    USING (user_id IN (SELECT user_id FROM memberships));

ALTER TABLE farms ENABLE ROW LEVEL SECURITY;
CREATE POLICY farm_isolation ON farms TO farm_register_app
    USING (id = NULLIF(current_setting('app.farm_id', true), '')::uuid);

-- +goose StatementBegin
DO $$
DECLARE
    t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['memberships', 'invitations', 'events', 'attachments', 'farm_modules', 'farm_device_blocks', 'audit_log'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format(
            'CREATE POLICY farm_isolation ON %I TO farm_register_app '
            'USING (farm_id = NULLIF(current_setting(''app.farm_id'', true), '''')::uuid) '
            'WITH CHECK (farm_id = NULLIF(current_setting(''app.farm_id'', true), '''')::uuid)', t);
    END LOOP;
END
$$;
-- +goose StatementEnd

-- +goose Down
DROP TABLE audit_log, farm_device_blocks, farm_modules, attachments, events, invitations, memberships, farms, devices, login_codes, users;
