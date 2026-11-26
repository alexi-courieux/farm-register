# schema/

The single source of truth for core event and API shapes. TypeScript and Go types are **generated** from here (`pnpm codegen` or `task codegen`); never edit a `*/generated/` folder by hand.

Layout (see [`docs/roadmap.md`](../docs/roadmap.md)):

- `events/envelope.json`: the envelope every event shares.
- `events/core/*.json`: one JSON Schema per `core.*` event type.
- `permissions.json`: the permission scope of each core event type, and the default roles ([ADR 0005](../docs/adr/0005-permission-model.md)).
- `api/openapi.yaml`: the sync and HTTP API (from Phase 5).
- `codegen/`: the generator. It also copies the schemas into `server/internal/schema/generated/` (the Go server embeds and validates with the same files) and, once `api/openapi.yaml` exists, generates the Go API types (`go tool oapi-codegen`, so it needs Go).
- `testdata/`: permission and validation cases that both `packages/core` (Vitest) and the Go server run, so their rules can't drift apart ([ADR 0009](../docs/adr/0009-sync-server.md)). Add a case whenever a rule both sides apply changes.

Module event schemas don't live here: they ship inside each module and are validated when the app runs ([ADR 0002](../docs/adr/0002-module-architecture.md)).

Changes must stay readable by existing event logs: add optional fields only, or bump `schema_version` with an upcaster and an ADR.
