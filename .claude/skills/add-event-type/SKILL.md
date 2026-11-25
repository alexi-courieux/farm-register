---
name: add-event-type
description: Add a new event type, or a field on an existing one, end to end — core JSON Schema or module manifest, permission scope, codegen, validation rules, projection reducer and tests. Use whenever someone wants to record a new kind of thing about an animal, group or contact (e.g. "add a body condition score", "record hoof trimming").
---

# Add or extend an event type

The event log is a legal register: events are never changed after they're written, and old logs must replay forever. Read `docs/adr/0006-event-schemas-and-corrections.md` and `0005-permission-model.md` first. Ask the `schema-steward` agent to review the result.

## 0. Decide where it belongs
- **Core** (`core.<name>`): only if every species and country needs it (registration, identification, lifecycle, health, movements, contacts).
- **Module** (`<module>.<name>`): species-, country- or production-specific. It goes in the module's manifest, not in `schema/`.
- Prefer an optional field on an existing type over a new type. Is it in the current roadmap phase? If not, propose it instead of building it.
- Legal fields: ask the `livestock-regulations-expert` agent, and cite sources in `docs/regulations/<cc>/`.

## 1a. Core event: schema
- New type: `schema/events/core/<name>.json`, payload only, following the existing files: `$id` `urn:farm-register:schema:core:<name>`, `title` `<Name>Payload`, `x-event-type`, `x-schema-version: 1`, `x-subjects` (allowed subject kinds and counts), optional `x-required-for-kind`, `additionalProperties: false`.
- Shared types (`uuid`, `date`, `date_time`, `sex`, `product_ref`, `address`): `$ref` to `urn:farm-register:schema:defs#/$defs/<name>`.
- New field on an existing type: **optional only**. Anything else (rename, retype, now required) needs a new `x-schema-version`, an upcaster and an ADR. Upcasters aren't in contract v0 yet: raise it before doing this.
- Conventions: snake_case, units in names (`weight_kg`), ISO dates, withdrawal periods as end dates (`*_until`).
- Add its scope in `schema/permissions.json` (`event_types`). Use `{ "scope", "when": [...] }` if the scope depends on a payload field.
- Run `pnpm codegen`. It fails if a type has no scope or a scope has no schema. Never edit `packages/core/src/generated/`.

## 1b. Module event: manifest
- Add it under `events` in `modules/<id>/src/index.ts`, keyed `<id>.<name>`: `schema` (payload JSON Schema), `schemaVersion`, `scope` (a core scope, or one the module declares in `scopes` as `<id>.<name>`), `subjects`.
- To react to core or dependency events, list them in `reads`.
- Modules import only `@farm-register/module-sdk` (`pnpm lint` checks it).

## 2. Validation rules
- Rules beyond JSON Schema that need other events or the registry go in `checkDomain` in `packages/core/src/validation.ts` (core) or as `requirements` in a module manifest (fields a country requires: `severity: 'warning'` until a source and a farmer confirm it).

## 3. Projection
- Core: a reducer in `packages/core/src/projection/core-reducers.ts`, and any new state fields in `projection/state.ts`. Batch events apply to every animal subject. Report oddities as `ProjectionIssue`s; never drop an event.
- Module: a declarative projection in the manifest (`set`, `append`, `count`, `sum`, `min`, `max` into `module_records`).

## 4. Tests (required)
In `packages/core/src/**/*.test.ts`, using `test/helpers.ts` (`ev`, `uid`, `expectValid`):
- Given events → expected state, including a **correction** and a **void** of the new event.
- Arrival order doesn't matter: add the event to the shuffled log in the "replay order" test.
- Validation: one valid example, and the main invalid cases.
- Permissions: the new type in the role matrix in `permissions.test.ts` if it uses a new scope.

## 5. Check and wrap up
- `pnpm check` (lint, headers, boundaries, typecheck, tests, build).
- Later phases: form UI schema and i18n (Phase 2), export columns (Phase 3), server validation (Phase 5).
- Summarise what changed in each layer, and anything that could affect replaying older logs.
