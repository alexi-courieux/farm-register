# 0006. Event schemas, codegen and corrections

- Status: Accepted
- Date: 2026-11-25

## Context
Phase 1 defines the envelope and the core events. The same definitions must drive TypeScript types, validation in the app (offline) and, from Phase 5, validation in the Go server. Corrections must keep the log append-only, as a legal register requires, while giving projections the corrected values.

## Decision
1. **One file per core event**, `schema/events/core/<name>.json`, holding the **payload** schema only. The envelope (`schema/events/envelope.json`) is shared; shared types are in `defs.json`, referenced as `urn:farm-register:schema:defs#/$defs/<name>`.
2. Each payload schema carries metadata the validators use beyond JSON Schema:
   - `x-event-type` and `x-schema-version`;
   - `x-subjects`: which subject kinds the event accepts, with counts (kinds not listed are rejected);
   - `x-required-for-kind`: payload fields required for a subject kind (animals need species and sex).
   Module event types declare the same things in their manifest (`subjects`, `schemaVersion`).
3. **Scopes live in `schema/permissions.json`**, not in the event schemas. A scope can depend on one payload field (`core.exit` needs `sales.write` when `cause` is `sale`), and corrections and voids use `$target`: the scope of the event they target. See ADR 0005.
4. **Codegen** (`pnpm codegen`) writes `packages/core/src/generated/`: TypeScript types, plus the schemas and permissions **embedded as data**, so the kernel does no file I/O and runs in the browser, workers and tests. Go types will be generated from the same files in Phase 5.
5. **Corrections** (`core.correction`) replace the payload, `occurred_at` and/or subjects of one target event. The latest correction of an event wins (by `recorded_at`, then `id`); corrections don't stack. A correction can't target another correction: correct the original, or void the correction.
6. **Voids** (`core.void`) cancel their target. Voiding a void or a correction cancels that one instead, restoring the earlier state.
7. **Replay order** is (`occurred_at`, `id`) after corrections and voids are applied, so the same log gives the same state whatever order events arrived in.
8. **Domain problems** (an event about an unknown animal, a birth recorded on a male, an event after an exit, a duplicate tag) are reported as projection issues for review. The events are never dropped.

## Options considered
- **Full event schemas per type** (envelope + payload in one file): more duplication, and every module would have to repeat the envelope.
- **Load schemas from disk at runtime:** needs file access the browser and workers don't have.
- **Corrections that patch individual fields and stack:** harder to reason about and to show to an inspector. Full replacement of the corrected parts, latest wins, is simpler.

## Consequences
- Adding a core event type means: a schema file, a scope in `permissions.json`, `pnpm codegen`, a reducer and tests (the `/add-event-type` skill).
- The codegen fails if an event type has no scope, or a scope has no schema.
- Older `schema_version`s are validated against the current schema for now. That works while changes only add optional fields; the first breaking change needs upcasters, which are not in contract v0 yet (gap for ADR 0003).
