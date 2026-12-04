# farm-register

Offline-first farm animal register (web + Android + iOS) for small farms and smallholders. Paid SaaS + free self-hosted, from **one AGPL-3.0 codebase**.
Background and decisions: `docs/vision.md` (why/what), `docs/adr/` (architecture decisions, starting with `0001-repo-structure`). Read them before proposing architecture changes.

## Plan and current phase
**Plan of record: `docs/roadmap.md`.** Where it differs from the idea doc, the roadmap wins.
- Targets: **goats and cattle, France first.**
- Architecture: a small **core kernel** (event log, subject registry, module registry, projections, sync) plus **modules** for species (`cattle`, `goat`), country (`fr`) and production (`dairy` after the MVP), plus `stock` (consumables). Built-in modules use the same contract that third-party plugins will use later.
- Current: **Phase 7b built (`stock` module: products, lots, deduction from treatments, stock exports, and the daily feed ration, a declarative module schedule the app runs while open), Phase 7 built (`dairy` module, sandboxed plugin code, ADR 0003)**; the module contract stays at `apiVersion` 0 until before Phase 8; Phase 6 (client sync) built, waiting for its v0.2.0 tag; with Phase 5 leftovers (passkeys built for the web app and Android, ADR 0015; still OIDC; the GHCR release workflow is built, `docs/releasing.md`) and Phase 4's items that wait on things outside the code (iOS needs a Mac, BLE needs reader hardware, store accounts, the field test and the v0.1.0 tag). Phase 5 built `server/` (ADR 0009): email-code sign-in, farms, membership periods, invitations, event push/pull checked with the same schemas and permission rules as the app (shared cases in `schema/testdata/`), row-level security, and a Docker image with compose (`docs/self-hosting/`). Phase 6 (ADR 0010): **connecting stays optional** (a farm lives on the device, free and offline, until its owner puts it on a server); the sync engine (`app/src/data/sync.ts`), one database per farm (`app/src/data/farms.ts`), accounts on the device (`device.ts`), profiles linked to accounts, the author directory, rejected events kept out of the register for review, members screen, background sync on Android (ADR 0011: a WorkManager job runs the app's own sync in a hidden web view; the app holds a storage lock), and `pnpm test:sync` against the real server. Phases 0–3 are built: the kernel (`packages/core`), the module contract (`packages/module-sdk`), the built-in modules, the offline app, finding animals (work number, stick reader in keyboard mode), reminders, herd import, backups and the FR *registre d'élevage* PDF. Phase 3 still needs a farmer or vet to accept the PDF register. No QR labels (dropped).
- Anything outside the current phase → propose it for the roadmap, don't build it.

## Invariants (never break these)
1. **The event log is the source of truth and a legal record.** Events are append-only and immutable. No update/delete — use correction/void events. Animal state is a rebuildable projection.
2. **Schema first.** Event and API shapes live in `schema/`; TS and Go types are generated. Never hand-edit `*/generated/` (a hook blocks it). Event changes must stay readable by old event logs.
3. **Offline first.** Recording anything must never wait on the network.
4. **Every record carries `farm_id`** (from day one, even while local-only), and the server will scope by authenticated farm, never by client input.
5. **SaaS and self-host run the same artifact.** SaaS-only features sit behind config flags, off by default. Self-host is never crippled. No product code in the private `farm-register-cloud` repo.
6. **Licences:** AGPL-compatible, OSI-approved dependencies only (no FSL/BSL/SSPL, no RxDB premium plugins). `packages/module-sdk` and `packages/plugin-ui` are permissively licensed (so closed plugins can use them) and must **never import AGPL code** from the core.

## Stack
- pnpm monorepo: `app/`, `packages/{core,module-sdk,plugin-ui}`, `modules/{cattle,goat,fr,dairy,stock}`, `schema/`, plus the Go module in `server/` (`pnpm server:check`).
- `app/`: React + TypeScript, Tailwind + shadcn/ui, Capacitor (Android/iOS), SQLite behind `app/src/data/sql.ts`: sql.js (database file saved to IndexedDB), on the web and in the Android/iOS WebView (ADR 0007). The event log is stored; current state is projected in memory by `FarmStore` (`app/src/data/farm-store.ts`), the only way to record anything (`appendEvents`). RFID stick readers in Bluetooth keyboard mode first, BLE later; optional ML Kit OCR of printed tag numbers.
- `server/` (ADR 0009, `server/README.md`): Go single binary + PostgreSQL, stdlib `net/http`, `pgx`, `goose`, JSON Schema validation from the same schema files as the app; must run on arm64 / small VPS. Packaged by `deploy/Dockerfile`.
- IDs: UUIDv7 generated on the device.

## Commands
`Taskfile.yml` wraps the root pnpm scripts, so `task <x>` and `pnpm <x>` are the same (use `pnpm` if Task isn't installed):
- `dev` · `test` · `e2e` (Playwright) · `test:sync` (the app's sync against the real server: Go and Docker) · `lint` (oxlint with warnings as errors, SPDX headers, SDK/module boundary check) · `typecheck` · `codegen` (TS types, plus the server's schema copies and Go API types: needs Go) · `server:check` (gofmt, go vet, go test; database tests need Docker) · `build` · `check` (lint + typecheck + test + server:check + build)
- Workspace packages are consumed as TypeScript source (no build step). Shared tool versions live in the `catalog:` of `pnpm-workspace.yaml`.

## Conventions
- Code, comments, docs and commits in **English**. UI strings only via `app/src/i18n/` (`en` + `fr` minimum), never hard-coded.
- Units in field names (`weight_kg`), ISO 8601 dates, withdrawal periods stored as end dates.
- Every projection change comes with given-events → expected-state tests (include out-of-order and correction events).
- Architecture decisions get an ADR in `docs/adr/` (`/write-adr`).
- Regulatory claims need a cited official source; never invent a rule.
- Events hold personal data (parties, authors, members) and commercially sensitive health records: never log payloads or attachments, only IDs. Animal health data isn't a GDPR special category, but it's personal data when linked to a farmer who is a natural person. Run `security-privacy-reviewer` on schema changes that add personal data.
- Every source file starts with an SPDX header (`SPDX-License-Identifier: AGPL-3.0-only`, or `MIT` in `packages/module-sdk` and `packages/plugin-ui`). A hook adds it to files Claude writes; `node scripts/license-headers.mjs --fix` adds it everywhere, and without `--fix` it checks (for CI). Codegen output must emit it too.

## Project tooling (`.claude/`)
- Skills: `/add-event-type`, `/db-migration`, `/write-adr`, `/farmer-interview`, `/add-country-export` — follow the matching one instead of improvising.
- Agents: `offline-app-engineer` (client code in `app/`), `schema-steward` (any schema change), `livestock-regulations-expert` (legal fields/exports), `field-ux-reviewer` (after UI changes), `security-privacy-reviewer` (before merging server/sync code), `oss-steward` (new dependency or feature scope). From roadmap Phase 5 (server): `sync-engineer`, `go-server-engineer`, `selfhost-devops` (CI and packaging from Phase 0).
