# 0009. Sync server: protocol, accounts and tenant isolation

- Status: Accepted
- Date: 2026-11-26

## Context
Phase 5 adds the Go + PostgreSQL server that both the SaaS and self-hosted farms run (one artifact, invariant 5). It receives events recorded offline, sometimes days later, from several people and devices, and it is the authority on permissions (ADR 0005). It must run on a small arm64 VPS, be maintainable by one person, and never trust the client for the farm or the author.

## Decision
**Stack.** Go standard library HTTP (`net/http` method patterns, no router), `pgx` for PostgreSQL, `goose` migrations embedded in the binary and run at start-up. Queries are written by hand in one `store` package instead of `sqlc`: there are few of them, and `sqlc`'s PostgreSQL parser needs cgo, which most Windows contributors don't have. The API is described in `schema/api/openapi.yaml`; the Go request and response types are generated from it (`oapi-codegen`, types only), and the TS client types will be too (Phase 6).

**Same rules as the app.** `pnpm codegen` copies the envelope, the core event schemas and `permissions.json` into `server/internal/schema/generated/`, embedded in the binary. The server validates events with JSON Schema (`santhosh-tekuri/jsonschema`) against the same files Ajv uses, instead of generated Go types, so both sides read one definition. Permission and validation cases live in `schema/testdata/` and run in both the Vitest and Go suites.

**What the server checks on `POST /v1/farms/{farm}/events`**, event by event, in order, inside one transaction per batch:
1. `farm_id` equals the farm in the URL, which the caller must belong to (a non-revoked membership).
2. **The author is the signed-in user.** A device holds one token per person who signed in on it (the shared farm phone gets one per person), and pushes each person's events with their own token. Otherwise anyone could record a sale in the owner's name.
3. Envelope, payload schema, subject rules, fields required for a subject kind, birth subjects, and the correction/void target (it must be in this farm's log).
4. The author's membership was active at `occurred_at` and grants the event's scope (`$target` and field-dependent scopes as in the app).

Each event is accepted, a duplicate (same id, same content: accepted again, so a retried push is harmless) or rejected with a reason code; one rejection never fails the batch. The same id with different content is rejected (`id_conflict`), because events are immutable. Module-declared domain rules (species, identifier formats, field requirements) stay in the app for now: the server is looser, never stricter, than the device.

**Cursor.** Every farm has its own gapless sequence: the push transaction locks the farm row and numbers its events, so a reader that has seen `seq` N has seen everything before it. `GET /v1/farms/{farm}/events?since=N` pages through them.

**Memberships are periods.** Changing a role or an expiry closes the current row and opens a new one, so an event is judged with the access its author had when it happened. Revoking marks every row of that person in that farm: their tokens no longer reach the farm (`403 farm_access_revoked`, the device wipes its copy), and their unsynced events are refused. An **expired** member (a vet after the visit) can still push events dated inside their window for **30 days** after it ends (long enough to sync a visit's notes, short enough that an old period can't be used to add backdated events years later), but can no longer read the farm.

**Accounts.** Sign in by email code: the server mails a short code (8 digits, 15 minutes, 5 tries), the device sends it back with its device id, and gets an opaque **device token** (random, stored as a SHA-256 hash). A code works in a native app without deep links. Passkeys (`go-webauthn`) and OIDC come later in Phase 5 and give the same device token. `FARM_SIGNUP=invite` (the self-host default) lets only the first account and invited people sign up; the SaaS sets `open`.

**Tenant isolation, twice.** Every farm query goes through the `store` package with the farm id from the authenticated membership. PostgreSQL row-level security is the second line: every farm transaction switches to the `farm_register_app` role (`SET LOCAL ROLE`) with `app.farm_id` set, and that role only sees and writes rows of that farm, and can't update or delete events at all. Account-level queries (sign-in, the list of a person's farms) run as the database owner, outside any farm transaction. The migration creates that role, so the database user needs `CREATEROLE` (true for the Docker image and most managed PostgreSQL).

**Attachments** are stored by id on local disk or S3-compatible storage, immutable like events (same id, other bytes: `409`).

## Options considered
- **`sqlc`:** typed queries, but cgo on Windows or a Docker step for every query change. Revisit if the query count grows a lot.
- **chi router:** Go's `ServeMux` has had method and path patterns since 1.22; one dependency fewer.
- **Generated Go types for every event payload:** a second definition of each schema to keep in step; JSON Schema validation reads the same files as Ajv.
- **A global `bigserial` cursor:** sequence values commit out of order, so a reader can skip an event that commits late. A per-farm counter under a row lock can't.
- **Let a device push events for any author:** simplest for the shared phone, but turns the author field (the legal audit trail) into a claim nobody checks.
- **Magic links only:** a link opens the browser, not the installed app.

## Consequences
- Phase 6 must keep a token per person on a shared device, and group pushes by author.
- A device's clock decides `occurred_at`; a member can still backdate an event into a window they had. The audit trail keeps `recorded_at`, the device and the server's receive time.
- Any rule added to the app's validator for every event should get a fixture in `schema/testdata/` and a Go implementation, or stay app-only on purpose.
- Self-hosters need a PostgreSQL user that can create a role, or must create `farm_register_app` themselves (documented in `docs/self-hosting/`).
