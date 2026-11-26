# server/

The Go sync server: one binary with the web app built in, plus PostgreSQL ([ADR 0009](../docs/adr/0009-sync-server.md)). It runs the SaaS and self-hosted farms alike. Installing it: [`docs/self-hosting/`](../docs/self-hosting/README.md). The API: [`schema/api/openapi.yaml`](../schema/api/openapi.yaml).

## Layout

| Package | |
|---|---|
| `cmd/farm-register` | `main`: settings, migrations, HTTP server. `farm-register migrate`, `version`, `healthcheck`. |
| `cmd/farm-register-e2e` | The API for the app's sync tests: fresh database, emails readable over HTTP, a clock tests move. Localhost only, never deployed ([ADR 0010](../docs/adr/0010-client-sync.md)). |
| `internal/api` | HTTP handlers and the farm access check. `generated/`: types from the OpenAPI spec (`pnpm codegen`). |
| `internal/schema` | Event types and validation, from the same JSON Schemas as the app (`generated/`, copied by `pnpm codegen`). |
| `internal/permissions` | The permission model (ADR 0005), the Go twin of `packages/core/src/permissions.ts`. |
| `internal/store` | Every SQL query, and the embedded migrations. Farm data only through `Store.InFarm` (row-level security). |
| `internal/mail`, `internal/storage` | Sign-in and invitation emails; attachment files on disk. |
| `internal/web` | Serves the web app copied into `dist/` by the Docker build. |

## Develop

```sh
pnpm server:check                   # gofmt, go vet, go test (database tests start PostgreSQL in Docker)
pnpm codegen                        # after changing schema/ (events, permissions or the OpenAPI spec)
```

Run it against a local PostgreSQL, with emails printed to the terminal:

```sh
docker run -d --name farm-pg -e POSTGRES_PASSWORD=dev -p 5432:5432 postgres:18-alpine
cd server
FARM_DATABASE_URL=postgres://postgres:dev@localhost:5432/postgres?sslmode=disable FARM_DEV_MAIL_LOG=true go run ./cmd/farm-register
```

The app's sync tests run against the real server: `pnpm test:sync` (Go and Docker needed) starts a throwaway PostgreSQL and `cmd/farm-register-e2e`, then the Vitest and Playwright sync tests.

The database tests use Docker through testcontainers. Without Docker they are skipped (with a message), or set `FARM_TEST_DATABASE_URL` to a superuser URL of a PostgreSQL to use instead.

## Rules

- **Same rules as the app.** A rule the app and the server both apply gets a case in `schema/testdata/`; both test suites run them. The server may be looser than the app, never stricter.
- **Never trust the client for the farm or the author.** The farm comes from the caller's membership; an event's author must be the signed-in person.
- **Events are append-only**: no `UPDATE` or `DELETE` on `events`, in code or migrations (the farm role can't anyway).
- **Never log payloads, emails or tokens**, only ids, routes and status codes.
