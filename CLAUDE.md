# farm-register

Offline-first farm animal register (web + Android + iOS) for small farms and smallholders. Paid SaaS + free self-hosted, from **one AGPL-3.0 codebase**.
Background and decisions: `docs/vision.md` (why/what), `docs/adr/` (architecture decisions, starting with `0001-repo-structure`). Read them before proposing architecture changes.

## Plan and current phase
**Plan of record: `docs/roadmap.md`.** Where it differs from the idea doc, the roadmap wins.
- Targets: **goats and cattle, France first.**
- Architecture: a small **core kernel** (event log, subject registry, module registry, projections, sync) plus **modules** for species (`cattle`, `goat`), country (`fr`) and production (`dairy` after the MVP). Built-in modules use the same contract that third-party plugins will use later.
- Current: **Phase 3 (finding animals, reminders, exports, herd import)**, in progress: finding animals, field UX, reminders and backups are built; herd import and the register exports are next. Phases 0–2 are done: the kernel (`packages/core`), the module contract (`packages/module-sdk`), the built-in modules and the offline app (data layer, module-driven UI, local profiles). Then the rest of the local-only MVP (Phases 1–4, tag v0.1.0): register, core events, local profiles and permissions, finding animals by work number / RFID stick reader, herd import, reminders, FR *registre d'élevage* export. No QR labels (dropped). No server, sync or accounts until Phases 5–6.
- Anything outside the current phase → propose it for the roadmap, don't build it.

## Invariants (never break these)
1. **The event log is the source of truth and a legal record.** Events are append-only and immutable. No update/delete — use correction/void events. Animal state is a rebuildable projection.
2. **Schema first.** Event and API shapes live in `schema/`; TS and Go types are generated. Never hand-edit `*/generated/` (a hook blocks it). Event changes must stay readable by old event logs.
3. **Offline first.** Recording anything must never wait on the network.
4. **Every record carries `farm_id`** (from day one, even while local-only), and the server will scope by authenticated farm, never by client input.
5. **SaaS and self-host run the same artifact.** SaaS-only features sit behind config flags, off by default. Self-host is never crippled. No product code in the private `farm-register-cloud` repo.
6. **Licences:** AGPL-compatible, OSI-approved dependencies only (no FSL/BSL/SSPL, no RxDB premium plugins). `packages/module-sdk` and `packages/plugin-ui` are permissively licensed (so closed plugins can use them) and must **never import AGPL code** from the core.

## Stack
- pnpm monorepo: `app/`, `packages/{core,module-sdk}`, `modules/{cattle,goat,fr}`, `schema/`.
- `app/`: React + TypeScript, Tailwind + shadcn/ui, Capacitor (Android/iOS), SQLite behind `app/src/data/sql.ts`: sql.js on the web (database file saved to IndexedDB), `@capacitor-community/sqlite` on Android/iOS from Phase 4. The event log is stored; current state is projected in memory by `FarmStore` (`app/src/data/farm-store.ts`), the only way to record anything (`appendEvents`). RFID stick readers in Bluetooth keyboard mode first, BLE later; optional ML Kit OCR of printed tag numbers.
- `server/` (roadmap Phase 5): Go single binary + PostgreSQL, stdlib-first, must run on arm64 / small VPS.
- IDs: UUIDv7 generated on the device.

## Commands
`Taskfile.yml` wraps the root pnpm scripts, so `task <x>` and `pnpm <x>` are the same (use `pnpm` if Task isn't installed):
- `dev` · `test` · `e2e` (Playwright) · `lint` (oxlint with warnings as errors, SPDX headers, SDK/module boundary check) · `typecheck` · `codegen` · `build` · `check` (lint + typecheck + test + build)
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
- Skills: `/add-event-type`, `/db-migration`, `/write-adr`, `/farmer-interview` — follow the matching one instead of improvising. `/add-country-export` gets written from real code at the end of Phase 3.
- Agents: `offline-app-engineer` (client code in `app/`), `schema-steward` (any schema change), `livestock-regulations-expert` (legal fields/exports), `field-ux-reviewer` (after UI changes), `security-privacy-reviewer` (before merging server/sync code), `oss-steward` (new dependency or feature scope). From roadmap Phase 5 (server): `sync-engineer`, `go-server-engineer`, `selfhost-devops` (CI and packaging from Phase 0).
