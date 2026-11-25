# 0002. Core kernel plus modules, with plugin constraints from day one

- Status: Accepted
- Date: 2026-11-25

## Context
The register must cover several species, countries and production types (dairy, later cheese), and the end goal is runtime third-party plugins that may be proprietary and sold. If built-in features are written against app internals, opening a plugin platform later means rewriting them. Plugins will also handle farm data (personal data under GDPR, commercially sensitive health records), so untrusted code must never get unrestricted access. Details are in the "Plugin design constraints" section of `docs/roadmap.md`.

## Decision
A small **core kernel** (`packages/core`: event log, subject registry, module registry, permissions, projections, sync) extended by **modules**. Species (`cattle`, `goat`), country (`fr`) and production (`dairy`) are all modules, and built-in modules use exactly the public contract (`packages/module-sdk`) that third-party plugins will use. The rules, enforced from Phase 1 even before runtime loading exists (Phase 8):

1. **Two plugin layers.** A declarative layer (manifest, event JSON Schemas, form UI schemas, declarative projections, exports, reminders, i18n, permission scopes) that the Go server can validate without running code. A code layer that runs **sandboxed** in an iframe or Web Worker and talks to the app only through a capability-based RPC API.
2. **No plugin DDL.** Plugins never ship SQL. They get namespaced events and a generic `module_records(module_id, kind, id, subject, data JSON)` table.
3. **Namespaced, versioned events:** `type = "<module>.<event>"`, with `schema_version` and upcasters.
4. **Generic subjects:** events reference `subjects: [{kind, id}]`, not `animal_ids`, so new subject kinds (lots, items) need no core change.
5. **Permissions and `apiVersion` in the manifest.** Plugins write only their own namespace and read only what they declare. Every event type declares a user permission scope (see ADR 0005).
6. **Deterministic code projections:** pure functions of events, no clock, network or randomness.
7. **The server never runs plugin code.**

## Options considered
- **Hard-code species and countries in the app, add plugins later:** faster at first, but every built-in feature would need porting and the contract would be untested when third parties arrive.
- **Load plugin code into the app's own JS context:** simplest, but gives closed code full access to farm data and breaks plugins whenever the app updates React or internals.
- **Plugins with their own SQL tables:** migrations from untrusted code on every device and on the server; no way to validate or sync them generically.

## Consequences
- Built-in modules prove the contract before it's opened up; gaps go in ADR 0003 (Phase 7).
- Anything a module needs from the core must go through `module-sdk` or the RPC API. Missing capabilities are added to the contract, never worked around.
- Querying module data is less convenient (JSON in `module_records`, JSON indexes) than dedicated tables.
- Licensing of the SDK and the plugin exception are decided in ADR 0004 (Phase 8, after legal review).
