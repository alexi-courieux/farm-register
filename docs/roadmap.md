# Farm Register: phased build plan

## Context

[`vision.md`](vision.md) and [ADR 0001](adr/0001-repo-structure.md) describe an offline-first, AGPL animal register: React/TS PWA wrapped in Capacitor, an append-only event log, local SQLite, and later a Go + Postgres sync server for both the SaaS and self-host.

**Objective:** a farmer needs a register of their animals to follow each animal's lifecycle, vaccinations and treatments, production (such as dairy), and movements in and out. They must be able to give other users (employees, vets) access with specific permissions.

Decisions made so far:
- **Targets:** goats and cattle, France first.
- **Architecture:** a small **core kernel** (event log, subject registry, module registry, permissions, sync) extended by **modules**. Species (`cattle`, `goat`), country (`fr`) and production (`dairy`, later `cheese`) are all modules.
- **Modules are runtime third-party plugins in the end**, and they can be proprietary and sold. Built-in modules use the same contract from day one. The runtime loader ships after the built-in modules have proven the contract (Phase 8).
- **Multi-user access comes before dairy.** The sync server, members, roles and vet access (Phases 5–6) ship before the dairy module (Phase 7).
- **Cheese comes later**, as the first plugin built outside the repo.
- **Scaffold:** wipe and re-scaffold as a pnpm monorepo with Vite, TS and oxlint. **UI:** Tailwind + shadcn/ui.

### Permission model (designed in Phase 1, enforced in Phases 5–6)

1. **Each event type maps to a permission scope**, for example:
   - `register.write`: registration, identification, groups
   - `health.write`: treatments, vaccinations, prescriptions
   - `movement.write`: movements and exits (death, slaughter...)
   - `sales.write`: sales (`core.exit` with cause `sale`), so employees can record deaths but not sales
   - `production.write`: dairy and other production modules
   - `register.read`, `exports.run`, `members.manage`, `farm.settings`

   Module manifests declare the scope of every event type they add, for example `dairy.milk_recorded → production.write`.
2. **Every event carries `author` (the user) and `device_id`.** That gives a full audit trail of who recorded what.
3. **Default roles, which the farm owner can adjust:**
   - **Owner:** everything.
   - **Employee:** daily recording (including deaths), but no sales, members or settings.
   - **Vet:** health events and prescriptions, read-only access to the rest.
   - **Viewer** (inspector, accountant, organic certifier): read-only access and exports.
4. **Memberships can expire** (a vet for a visit or a season), and **one account can belong to several farms** (vets, co-op advisors).
5. **Enforcement:**
   - The app hides actions the user isn't allowed to take, even offline.
   - The server is the authority. On `POST /events` it rejects events whose author lacks the scope at `occurred_at`, and the device shows them as "rejected, needs review".
6. **Revoking access:** the server refuses the removed user's tokens and events, and the device wipes its local farm data at its next connection. Data already on an offline device can't be recalled. The docs state this plainly.
7. **Two permission layers.** User permissions (what this person may do) and plugin permissions (what this plugin may do) both apply to every action.
8. **Shared farm phone:** a quick "who's recording?" picker with an optional PIN, so each event still gets the right author.

### Plugin design constraints

These shape the contract from Phase 1, even before runtime loading exists:
1. **Two plugin layers, both first-class.**
   - **Declarative layer** (manifest, event JSON Schemas, form UI schemas, declarative projections, export mappings, reminder rules, i18n, permission scopes). This covers simple modules with no code, and it's what the Go server and the sync layer rely on: the server validates plugin events against schemas and **never runs plugin code**.
   - **Code layer** for real features: full-page tabs, panels, custom workflows, charts, calculations, background jobs, custom exports and custom projections. Plugin code runs **sandboxed in its own iframe/Web Worker** and talks to the app through a **capability-based RPC API**. It is never loaded into the app's own JS context. Reasons: closed, paid third-party code must not get unrestricted access to farm data (personal data under GDPR, and commercially sensitive health records), and plugins must not break when the app updates React or internals.
   - Plugins build their UI with `packages/plugin-ui` (MIT: shadcn components and design tokens), so sandboxed UIs look native.
   - Code projections must be **deterministic** (pure functions of events, no clock/network/random). They run in a worker during replay, and their output goes to `module_records`.
2. **No plugin DDL.** Plugins never ship SQL migrations. They get namespaced events plus a generic `module_records(module_id, kind, id, subject, data JSON)` table with JSON indexes.
3. **Namespaced, versioned events.** `type = "<module>.<event>"` (`dairy.milk_recorded`), with `schema_version` and upcasters for older versions.
4. **Generic subjects.** The envelope has `subjects: [{kind, id}]` (kinds: `animal`, `group`, `lot`, `party`, ...), not `animal_ids`, so cheese lots fit without a core change.
5. **Permissions plus `apiVersion` in the manifest.** Plugins only write their own namespace and read what they declare. Their event types declare the user permission scopes above.
6. **Licensing: plugins can be proprietary and sold** (decided). Plugin authors can keep their code closed and sell it. How this works:
   - The core stays **AGPL-3.0**. An **additional permission** (AGPL section 7, like the GPL linking exception) states that plugins which only use the public plugin API are not covered by the AGPL. The CLA allows this to be added to code contributed in the past.
   - `packages/module-sdk` (types, `defineModule()`, the RPC client) is licensed **MIT** (decided; the same as `packages/plugin-ui`), so a closed plugin can depend on it without AGPL obligations.
   - The boundary is the **manifest plus the sandbox RPC API**. A plugin that imports core internals or forks the app isn't covered by the exception. CI keeps the SDK free of AGPL imports.
   - The exception covers plugins, not modified copies of the core. AGPL still stops anyone from rehosting a closed fork of the core as a SaaS.
   - Before publishing, have a lawyer review the exception text, written in ADR `0004-plugin-licensing`.

---

## Phase 0: Repo foundation (1 weekend)

**Status:** built. Everything below exists and passes locally (lint, typecheck, unit tests, build, e2e). **CI is not running for now** (decided 2026-11-25): the workflow stays in `.github/workflows/ci.yml`, and `pnpm check` plus `pnpm e2e` are run locally before each commit instead.

Notes from building it:
- Workspace packages are consumed as TypeScript source, with no build step. Shared tool versions live in the pnpm `catalog:`.
- `jsdom` is held at v29, which still supports Node 22.13+. v30+ needs Node 22.22+/24.15+. Bump it once contributors are on Node 24 (`.node-version`).
- `scripts/check-sdk-boundary.mjs` also enforces that `modules/*` import only `module-sdk` from the workspace.
- `schema/codegen/generate.mjs` is a stub until Phase 1 adds the first schemas.

- Delete the template `app/` and the `.idea` folders. Move the docs: idea → `docs/vision.md`, structure → `docs/adr/0001-repo-structure.md`, and update the links in `README.md`, `CLAUDE.md` and `.claude/` (agents and skills). Add ADR `0002-module-architecture.md` (plugin constraints) and ADR `0005-permission-model.md`.
- `.editorconfig`.
- pnpm workspace:
  - `app/`: Vite react-ts, Tailwind v4 + shadcn/ui, oxlint, Vitest + Testing Library, React Router, i18next (en/fr), Playwright.
  - `packages/core/`: pure TS kernel (envelope, module registry, permission checks, projection engine, validation with Ajv).
  - `packages/module-sdk/`: types and helpers for module authors (manifest types, `defineModule()`). **MIT licensed**, with its own `LICENSE`. It must not import anything from `packages/core`; core depends on the SDK, never the reverse.
  - `modules/cattle`, `modules/goat`, `modules/fr`: built-in modules.
  - `schema/` (envelope and core events), `server/` (placeholder), `deploy/`, `docs/`.
- `Taskfile.yml` (`dev`, `test`, `lint`, `codegen`, `build`).
- CI: lint, typecheck, test, codegen drift check, dependency vulnerability scanning (OSV-Scanner for the pnpm lockfile, `govulncheck` once the server exists), SPDX header check (`node scripts/license-headers.mjs`), and a check that `packages/module-sdk` (and later `packages/plugin-ui`) has no AGPL imports.

**Done when:** `task dev` serves an empty shadcn shell, and CI is green.

## Phase 1: Core kernel, permission model and module contract v0 (2–3 weekends)

**Status:** built (branch `mvp`). 86 tests in `packages/core` cover the Done-when list below. Notes from building it:
- Decisions are in [ADR 0006](adr/0006-event-schemas-and-corrections.md) (schema layout, codegen, correction and void semantics) and the updated [ADR 0005](adr/0005-permission-model.md) (new `sales.write` scope, field-dependent scopes).
- French ID formats are in `modules/fr` with sources in `docs/regulations/fr/`, **still to verify** with a farmer or vet. The register rules are only warnings until then.
- Gaps for ADR 0003 (contract v1): upcasters for breaking schema changes; `uiSchemas` and `contributions` (Phase 2); `reminders` and `exports` (Phase 3). Projections rebuild the whole log each time; incremental rebuilds come with SQLite if needed.

- **Envelope** (`schema/events/envelope.json`): `id` (UUIDv7), `farm_id`, `type` (namespaced), `schema_version`, `occurred_at`, `recorded_at`, `device_id`, `author`, `subjects[]`, `payload`, plus optional `attachments[]` (references to files).
- **Core events** (`core.*`), grouped by scope:
  - **Register:** `subject_registered`, `identification` (tag/RFID assigned or replaced), `group_assigned` / `group_left`, `note`.
  - **Lifecycle:**
    - `birth`: one event per kidding or calving, which can create **several offspring**, each with sex, weight and stillborn flag.
    - `breeding`: mating or AI, expected due date.
    - `pregnancy_check`: ultrasound result, number of foetuses.
    - `weaning`.
    - `drying_off`: used by dairy, but core because it changes treatment rules.
  - **Health:** `treatment` (product, dose, meat/milk withdrawal, link to a `prescription`), `prescription` (written by a vet), `vaccination`, `weighing`.
    - `treatment` and `vaccination` carry an optional `product_ref`: `{ item_id?, lot_number?, quantity, unit }`. It costs nothing now and lets the optional `stock` module (Phase 7b) deduct stock automatically without a core change.
  - **In and out:** `movement` (in or out, with a link to a `party`), `exit` (sale, death, slaughter, rendering; cause; link to a `party`).
  - **Contacts:** `party_registered` / `party_updated` for buyers, sellers, transporters, vets, slaughterhouses, rendering service, suppliers. Stores the name, holding number (EDE/CPH), address and role.
  - **Corrections:** `correction` and `void`. Events are never edited.
- **Permission model in `packages/core`:**
  - Mapping from event type to scope, with default roles.
  - `can(user, scope, at)`, written as a pure function so the app and the server apply the same rules.
  - Unit tests for every default role.
- **Module manifest** (`packages/module-sdk`): `id`, `version`, `apiVersion`, `permissions` (plugin capabilities), `scopes` (the user scope of each event type), `dependsOn`, `subjectKinds`, `eventSchemas`, `uiSchemas` (forms), `projections` (declarative reducers: set field, append to list, count, sum, latest), `contributions` (nav tabs, animal-detail panels, dashboard cards, settings pages), `exports`, `reminders`, `i18n`, plus an optional `code` entry (UI entry point, worker entry point, code projections).
- **Plugin RPC API v0** (`packages/module-sdk/rpc`): capabilities such as `subjects.read`, `events.append(own namespace)`, `records.query`, `ui.navigate`, `ui.toast`, `scan.request`, `files.export`, `net.fetch(declared hosts only)`, `jobs.schedule`. Each capability needs a matching manifest permission, and each event appended through it is also checked against the user's scopes. Built-in modules use the same API, so it gets used from the start.
- **Projection engine** in `packages/core`:
  - Replays events through core reducers and module reducers into `subjects` and `module_records`.
  - Ordered by `occurred_at`, then `id`.
  - Handles corrections, voids, batch events, multiple births and group membership.
- **Built-in modules:**
  - `cattle`: FR ID format, breeds, gestation, passport fields.
  - `goat`: electronic ID, breeds, herd/batch handling, multiple births are common.
  - `fr`: holding number/EDE, notification deadlines, register rules, mandatory party fields for movements.
  - Validate these regulatory rules with a farmer or vet, and record the sources in `docs/regulations/fr/`.
- Codegen: `json-schema-to-typescript` for the core schemas. Module schemas are loaded at runtime by Ajv, which is the same path third-party plugins will use.

- Write the `/add-event-type` Claude Code skill from the real workflow (schema, scope, codegen, reducer, tests).

**Done when:** Vitest covers the projection engine (including triplets, stillbirths, group moves and corrections), the permission checks for each role, the module registry (dependency order, apiVersion check) and both species, using only declarative manifests.

## Phase 2: Local data layer and module-driven UI shell (2–3 weekends)

**Status:** built (branch `mvp`). The Done-when scenario below is the Playwright test `app/e2e/phase2.spec.ts`, run offline at desktop and phone sizes. Notes from building it:
- **Storage:** sql.js (SQLite in WebAssembly) on the web, with the database file saved to IndexedDB, behind a small driver interface (`app/src/data/sql.ts`). That's what jeep-sqlite does internally, without the web component, and the tests run the same SQL in Node. `@capacitor-community/sqlite` plugs in behind the same interface in Phase 4.
- **Projections live in memory**, rebuilt from the log at startup; they are not mirrored into `subjects`/`module_records` tables yet. Revisit if startup gets slow on a large herd (measure in the Phase 4 field test).
- The module contract gained `uiSchemas` (form hints) and `contributions` (declarative animal panels and record-table tabs). The goat and cattle modules show a kidding/calving panel.
- Event forms are generated from JSON Schema + UI hints with native controls. Birth, registration, contacts and groups have their own screens. Corrections reuse the generated form; cancellations record a `core.void`.
- Enum options a person may not use are hidden using the scope rules (an employee's exit form has no "Sale").
- IndexedDB writes resolve only once their transaction commits; resolving on the request's success could lose a save on an immediate reload (found by the e2e test).
- A field UX review led to: a success message after every save, back to the herd after a batch, a confirmation before an exit, a bottom tab bar on phones with "Record" in thumb reach, clearer "strike out" wording, bigger labels, and localised weights. Its remaining items are scheduled at the top of Phase 3.
- **Added after hands-on testing by the maintainer (2026-11-25):**
  - Add an official or electronic ID after registration ("Add the official ID" on the animal page); IDs typed with spaces are accepted on every form.
  - "Correct the details" opens the entry that created the animal (registration, or the birth for kids born on the farm) with proper widgets.
  - A newborn that came later is added to the same birth ("Add a newborn" on the birth): one kidding, bigger litter. The kernel refuses a birth correction whose subjects aren't the dam and every newborn.
  - Animals that leave and come back: a movement in brings back an animal that left for good (sold and bought back, lost and found), keeping the same animal and its history (`past_exits`). New movement reasons "found" and "quarantine". "Back on the farm" on the animal page, and registering an ear tag that belongs to an animal that left suggests bringing it back instead of a duplicate.
  - Movement form: "Show animals that are out" checkbox.
- **Open questions for later:** a late newborn gets the birth entry's date (add an optional birth date per newborn if it matters for the register); check what the French register requires for a re-entry (Phase 3 regulation work).
- Not yet: a PWA icon set (Phase 4), and the rejected-events inbox (Phase 6).

- SQLite via `@capacitor-community/sqlite` (jeep-sqlite on web).
  - Core tables: `events`, `subjects`, `module_records`, `modules_enabled`, `attachments` (local files plus metadata), `local_users`, `sync_state`, `settings`.
  - Core migrations only.
- A single `appendEvent()`: permission check, then Ajv validation, insert and projection, all in one transaction. Plus a "rebuild projections" action.
- **Attachments on the device:** take a photo or pick a file (prescription, passport, delivery note), stored locally and linked from the event. Uploads come with sync (Phase 6).
- **Local users and the shared phone:** the owner creates local profiles (name, role, optional PIN) and gets a "who's recording?" switcher. These profiles become server accounts in Phase 6.
- The UI shell renders **module contributions** (nav tabs, animal-detail panels) and **event forms** generated from JSON Schema + UI schema with shadcn widgets (consider `@rjsf/core` with a custom shadcn theme, or a small custom renderer). The UI hides actions the current user isn't allowed to take.
- Screens:
  - Farm setup: country and species modules, holding number.
  - Herd overview: counts by species, sex, group and status.
  - Animal list with filters, and animal detail (timeline, lineage, offspring, attachments).
  - Groups.
  - Contacts (parties).
  - Record event: multi-select for batches, multiple offspring for births.
- PWA via `vite-plugin-pwa`.
- Write the `/db-migration` Claude Code skill from the real local migrations.

**Done when:** offline in a browser, you can enable goat + fr, register a herd, record a birth of triplets, a group move, a treatment with a photographed prescription, and a sale to a registered buyer, then reload and find all the data. An "employee" profile can't record a sale. Disabling a module hides its UI but keeps its events.

## Phase 3: Finding animals, reminders, exports, herd import (2–3 weekends)

**Status:** built (branch `mvp`), except what needs a farmer or vet (below). Unit tests in `packages/core` and `app`, Playwright tests in `app/e2e/phase3-*.spec.ts` (desktop and phone sizes). Notes from building it:
- **Finding animals:** a search-first picker on every form; ranking as planned; a 15-digit electronic ID read by a stick reader in keyboard mode resolves to the national ID. **Enter picks an animal only on an exact match** (work number, tag, EID, name), never on a partial one (field UX review: "123" must not become 04123). A reading session in a multi-animal form says "added", "already in the list" or "not found". "Register animal no. …" is offered only for a full official ID or a 15-digit reading; a number belonging to an animal that left says so instead.
- **Field UX items:** all done. The treatment/vaccination prefill uses the last product **for the same species**, says so on screen, and is taken back out if another species is picked.
- **Reminders:** core reminders (withdrawal ends, boosters, expected births) plus declarative module `reminders` (date from the animal state, an event type with an optional payload condition, or a module record). Goat weaning prompt at 8 weeks (common practice). `fr` EdE notification deadlines for cattle and goats, each with its source (`docs/regulations/fr/register.md`). "Done" was a per-device setting at first; since Phase 6 it is a `core.reminder_done` entry for the whole farm ([ADR 0012](adr/0012-farm-wide-reminder-marks.md)).
- **Exports:** the core builds generic register tables (`registerRows`: inventory on a date, movement journal, treatment register; corrections noted, struck-out entries kept and marked); modules declare `exports` as data; the app draws the PDF (`pdf-lib`, MIT) with numbered pages and a visits/signatures page, and CSV per table. The French register must be on paper, updated at least every quarter (arrêté of 5 June 2000, art. 10), so the app reminds to print it 92 days after the last "Printed and filed".
- **Herd import:** CSV (Windows-1252 or UTF-8, `;` or `,`), column mapping guessed from French and English headers, dry run with the same checks as recording, first rows shown as they will be saved, errors by line (downloadable), import as an undoable batch. 200 animals import in a few seconds. Excel files must be saved as CSV first.
- **Backups:** NDJSON log + attachments in a zip (`fflate`, MIT): restore on a new device, or merge into the same farm without duplicates.
- **Schema additions** (optional fields, old logs unchanged): `core.exit.document_number` (rendering voucher for deaths, with an `fr` warning), `core.vaccination` route, prescription and withdrawal dates. Farm address and holder in the farm settings, for the register cover.
- **Phone testing:** `pnpm phone:certs` + `pnpm phone` (local HTTPS, so offline mode and PINs work on a phone on the same Wi-Fi).
- The `/add-country-export` skill is written from the `fr` register.

**Not done, needs someone outside the code:**
- **A farmer or vet accepts the PDF register** (Done-when). Open questions are in `docs/regulations/fr/register.md` (does an inspector accept an app register plus a quarterly printout; cattle birth notification 21 or 27 days; official cause codes).
- **`fr` import adapter for the BDNI/EDE herd inventory:** we haven't seen the export formats. Ask a farmer for a sample file (`/farmer-interview`).
- **Schema gaps left for a decision:** recording "notified to the EdE on …" as an event (so notification reminders clear themselves and the register shows it), a vet-visit event, vehicle registration for goat movements, the *vétérinaire sanitaire* flag on a contact. See "Gaps" in `docs/regulations/fr/register.md`.
- Camera OCR of tag numbers and the BLE reader mode need the native app (Phase 4).

**Change from the plan:** imported events can't have the author "import". The envelope's `author` must be an accountable person (the Phase 5 server checks the author's membership), so imports are recorded by the person who runs them, kept as a batch, and undone by voiding the whole batch.

- **From the Phase 2 field UX review (do first):**
  - A search-first animal picker on every form (work number, typed or from a stick reader in keyboard mode; Enter with one match selects it). It replaces the long `<select>` lists.
  - "Save and next" for single-animal records (weighing a run of kids), keeping date and product.
  - When a search finds nothing: "Register animal no. …" with the number filled in.
  - Search ranking: exact work number, then work numbers ending with the query, then full IDs. Substring matching only for 6+ characters. Enter with one match opens the animal.
  - Treatments prefilled from the last product used; withdrawal entered in days, with the end date computed and stored.
  - One-tap reasons for corrections and strike-outs ("Typing error", "Wrong animal", "Wrong date"…).
  - Sex as big toggle buttons; species-specific newborn labels ("Kid 1", "Calf 1").
- **Find an animal with the tags the farmer already has.** No new tags or labels are required. Every method below resolves to an animal or offers "register new":
  - **Quick search by work number** (*numéro de travail*, the last 4–5 digits of the national ID that farmers actually use), full ID, RFID number or name. This is the default and works everywhere.
  - **Electronic ID readers** (ISO 11784/11785 FDX-B, 134.2 kHz: the official French goat tags and boluses, and electronic cattle tags):
    - Phone NFC (13.56 MHz) **cannot** read these, so the app works with the stick readers farmers already own (Allflex, Agrident, Tru-Test...).
    - **Keyboard mode first:** most readers can pair as a Bluetooth keyboard. A reading typed into the focused search field opens the animal. This needs no integration and works on web, Android and iOS.
    - **BLE mode later:** `@capacitor-community/bluetooth-le` with drivers for each reader model, for continuous reading without focusing a field. A *session mode* (scan 30 goats in a row, then apply one batch event to all of them) builds on it.
    - The RFID number is matched to the animal through `identification` (French goat RFID numbers contain the national ID, so imported herds match automatically).
  - **Camera OCR of the printed ear tag number** (ML Kit text recognition on native). Optional and best-effort, useful for cattle with visual-only tags. The user always confirms the number it found.
- Dropped: QR label printing and QR scanning. They required farmers to add new labels, which is what we want to avoid.
- **Herd import (onboarding):**
  - Import a CSV or spreadsheet with a column-mapping wizard, dry-run preview and error report.
  - An `fr` import adapter for the herd inventory export from BDNI/EDE (check which formats are available).
  - The import creates `subject_registered` events with the author "import", so it's auditable and can be undone with `void`.
- Reminders engine: core evaluates the declarative `reminders` rules from modules. Examples: withdrawal end, boosters, due dates from breeding or pregnancy checks, weaning, and the `fr` notification deadlines. Results appear on the dashboard and can be filtered by the current user's scopes.
- Exports engine:
  - Core runs the declarative `exports` (CSV columns, PDF table layouts via pdf-lib).
  - `fr` ships the *registre d'élevage* for cattle and goats: inventory, movements with parties, and the treatment register with prescriptions.
- NDJSON export/import of the full event log (with attachments as a zip), for portability.
- Write the `/add-country-export` Claude Code skill from the real `fr` exports.

**Done when:** a 200-animal spreadsheet imports in under a minute with clear errors. A farmer or vet accepts the PDF register.

## Phase 4: Mobile packaging, field test, v0.1.0 (1–2 weekends)

**Status:** in progress (branch `mvp`). Done so far:
- **Android app** (Capacitor 8, `app/android/`): the debug APK builds and runs on a Pixel 9 emulator and on a real phone (Galaxy S24+, Android, French locale, installed over Wi-Fi debugging); `pnpm android:smoke` drives it over CDP (setup, register a goat, kill and restart, data kept, backup opens the share sheet) and passes on both. How to build: `docs/android.md`.
- **Storage:** the native apps keep the web storage (sql.js in the WebView) for v0.1.0; the native SQLite plugin waits for a measured need ([ADR 0007](adr/0007-native-app-storage.md)). Measured with `pnpm android:bench` on a generated year (200 does, 2,590 events): cold start 1.0 s, save 0.3 s; 1,000 does (12,244 events): 1.3 s and 0.45 s. No need for native SQLite; to confirm on a mid-range phone in the field test.
- Reminders become **local notifications** at 8:00 on their due day. Photos from forms use the camera (Android asks the first time).
- **Icons:** PWA (any, maskable, Apple touch) and Android adaptive launcher icons from one mark (`pnpm --filter @farm-register/app icons`).
- Edge to edge on Android 15+: no `viewport-fit=cover`, so Capacitor keeps the WebView clear of the system bars.
- **Saving files in the app:** the WebView ignores browser downloads, so backups, the PDF register and CSV exports saved nothing on Android. In the native apps they now open the share sheet (save to Files or Drive, email, print), through `@capacitor/filesystem` and `@capacitor/share` (MIT). `pnpm android:smoke` checks that a backup opens it.

**Still to do:**
- **iOS:** needs a Mac with Xcode (`npx cap add ios`).
- **BLE reader mode:** needs the reader models farmers use (1–2 to test). Keyboard mode already works in the Android app (the reader pairs as a keyboard).
- **Camera OCR of printed tags: tried, then removed** ([ADR 0008](adr/0008-tag-ocr-tesseract.md)). Tesseract on the device (live camera scan and photo) misread too many real tags, even simple, clean ones, to be worth a button. Finding an animal stays typing and stick readers. To revisit only with a better engine (and its own ADR), or if the field test shows farmers need it.
- **Store tracks:** need a Play Console account (and Apple developer account), then `release-mobile.yml` (CI is off for now). The app id is final: `com.alexicourieux.farmregister.app`. Release signing is ready: `pnpm android:release` builds a signed AAB and APK once the maintainer creates the upload key (`docs/android.md`, "Release builds"); the version comes from `app/package.json`.
- **"New version available" prompt (proposed, not built):** on Android builds installed from Play, use the Play In-App Updates API through a Capacitor plugin (`@capawesome/capacitor-app-update`; check it is MIT before adding, invariant 6). Flexible mode: the check runs at start and on return to the foreground, a small banner (Update / Later) offers the update, then "Restart to finish". Never blocks recording (invariant 3), silent when offline, skipped on web, iOS and sideloaded APKs; strings in `en` and `fr`. Immediate (blocking) mode only for a release that must be installed. Needs an ADR for the dependency, and testing on an internal-testing track with a higher `versionCode`.
- **Field test with 1–3 farms**, then **tag v0.1.0**: the maintainer's call. Interview guide (two visits: install and baseline, then a debrief with the PDF register, phone speed, value and price): [`docs/research/2026-11-26-guide-test-terrain.md`](research/2026-11-26-guide-test-terrain.md).

- Capacitor Android/iOS projects, camera (photo attachments, OCR), Bluetooth (RFID reader BLE mode, test with 1–2 common reader models), `@capacitor/local-notifications`, icons, `release-mobile.yml`, internal testing tracks.
- Field test with 1–3 farms, starting from their real herd imported in Phase 3.
- **Tag v0.1.0:** local-only MVP. One device, with local profiles for shared use.

## Phase 5: Go sync server, accounts and permissions, self-host (3–4 weekends)

**Status:** in progress (on `master`). Decisions in [ADR 0009](adr/0009-sync-server.md). Built and tested against PostgreSQL 18 in Docker (`pnpm server:check`):
- **Same rules as the app:** `pnpm codegen` copies the event schemas and `permissions.json` into the server, which validates with JSON Schema; the permission and validation cases in `schema/testdata/` run in both the Vitest and Go suites.
- **Accounts:** sign-in by emailed code (8 digits, 15 minutes, 5 tries), one device token per person per device; `FARM_SIGNUP=invite` (default) or `open`.
- **Farms and members:** membership periods (a role change closes one period and opens the next, so events are judged with the access their author had), invitations by email or link, removal, device blocks, an audit log. No one can grant access they don't have, and a farm keeps at least one owner.
- **Events:** push with one result per event (accepted, duplicate, rejected with a reason), the author must be the signed-in person, checked at `occurred_at`; pull with a per-farm gapless cursor; NDJSON export and import; module registration (declarative manifests only); attachments on disk, immutable.
- **Tenant isolation:** every farm query runs as a restricted role under row-level security, which also forbids updating or deleting events.
- **Self-host:** a 28 MB image with the web app built in (`deploy/Dockerfile`), `deploy/docker-compose.yml`, [`docs/self-hosting/`](self-hosting/README.md). Checked end to end with compose.

**Changes from the plan:** no `sqlc` or chi (stdlib routing, hand-written queries in one package); JSON Schema validation instead of generated Go event types (ADR 0009).

**Reconsider later:** `sqlc` for typed queries, once the number of hand-written queries in `server/internal/store` grows enough to outweigh its cost (cgo on Windows or a Docker step for every query change, ADR 0009).

**Security review (2026-11-26):** tenant isolation, sign-in codes, tokens and push checks held up. Fixed: imports and exports no longer hold a database connection while the client is slow; invitations are capped (30 a day per person, 50 open per farm); sign-in requests are counted the same whatever the address and codes are mailed in the background (no account enumeration); someone given `members.manage` can't act on owners or on people with more access; only full owners import; email addresses only for people who manage members; uploads streamed to disk; STARTTLS required; `FARM_ADMIN_EMAIL` for the first account. An expired member (a vet after the visit) may push events dated inside their old period for 30 days after it ends, then not at all (decided 2026-11-26).

**S3-compatible storage** (2026-11-27): `FARM_S3_*` settings; requests signed by the server itself (SigV4, standard library), tested against RustFS in Docker.

**Passkeys** (2026-11-30, [ADR 0015](adr/0015-passkeys-and-oidc-sign-in.md)): add one in Settings (confirmed by an emailed code or another passkey), sign in with it without any email, confirm a remote device sign-out with it, remove it; emailed notices on add and remove; signing a lost device out removes the passkeys added from it. In the web app on the server's address; tested with a software authenticator in Go and Chrome's virtual authenticator (`pnpm test:sync`). A security review was acted on (step-up to add, notices, challenge cleanup and per-person limit, stricter extra origins). **Android app** (2026-11-30): our `Passkeys` plugin on Credential Manager, offered when the server's `assetlinks.json` names the app (`passkey_android` in `/v1/info`); `pnpm android:passkeys` checks it on the emulator. A full sign-in on Android waits for a server on a public https address (Android checks the link with Google). **Later:** the release key's fingerprint as the server's default (once on Play), iOS with the iOS app; marking a passkey refused as cloned so its owner can remove it.

**Still to do:** optional OIDC (ADR 0015); module-declared rules (species, identifier formats, field requirements) stay app-only for now.

- Go with chi/stdlib, `pgx`, `goose`, `sqlc`.
- Tables:
  - `users`
  - `farms`
  - `memberships`: user, farm, role, custom scopes, `valid_from`/`valid_until`, invited by.
  - `invitations`
  - `devices`
  - `events`: append-only, with a server `seq` cursor.
  - `attachments`
  - `farm_modules`: the modules enabled per farm, plus their schemas and scope mappings.
- **Tenant isolation:** every query is scoped by `farm_id` in a repository layer, with Postgres RLS as a second line of defence.
- **Permission enforcement** on `POST /events`:
  - The server checks the author's membership, its validity window and the event type's scope at `occurred_at`, using the same rules as `packages/core`. Either port them to Go with shared test fixtures, or generate them from `schema/permissions.json`.
  - Events that fail come back as per-event rejections. The rest of the batch is accepted.
- **Plugin-aware validation:** core events are checked with generated Go types, and module events against the registered JSON Schemas (`santhosh-tekuri/jsonschema`). The server never runs plugin code.
- API (OpenAPI):
  - `POST /events` (idempotent), `GET /events?since=`.
  - Farms; members and roles (invite by email or link, change role, set expiry, revoke).
  - Device revocation, attachment upload/download, module registration, NDJSON import/export.
  - An audit log endpoint: who recorded what, and membership changes.
- Auth: magic link, passkeys (`go-webauthn`), optional OIDC, device tokens. Storage: local disk or S3/MinIO.
- `deploy/Dockerfile` (Go binary with the web app embedded) and `docker-compose.yml`. Multi-arch GHCR image. `docs/self-hosting/`.

## Phase 6: Client sync, multi-user and multi-farm, v0.2.0 (2–3 weekends)

**Status:** in progress (on `master`). Decisions in [ADR 0010](adr/0010-client-sync.md). **Connecting stays optional** (decided 2026-11-26): anyone can start a farm on their device for free, without an account and without using the server, and put it on a server later. Built and tested against the real server (`pnpm test:sync`: Vitest on the sync engine, and a Playwright test with an owner, an employee and a vet in three browsers):
- **Setup** offers "Start a farm on this device" or "Join a farm" (sign in, pick a farm or paste an invitation; invitation links `/join?token=` open it directly). **Settings → Server and sharing** puts a local farm on a server: its history is sent, the owner's profile becomes their account.
- **One database per farm**, a farm list in the settings ("Add a farm", switch), accounts kept per device (several people on a shared phone, several servers).
- **Sync** at start, on reconnect, on return to the app, a few seconds after recording and every 5 minutes: settings and modules, push in recording order (a person's own events with their token; events of profiles without an account through the owner's import), pull, names, attachments (uploaded after their event is accepted, downloaded when opened).
- **Profiles and accounts:** "Give an account" turns a shared-phone profile into an invited member (the code is emailed to them and typed on the phone); "Sign in another person" adds a member's profile. The server's **author directory** (`farm_authors`) names profile ids on every device and records which account each became. Access (role, scopes, end date) is refreshed from the server, so the app hides what the server would refuse.
- **Rejected events** stay on the device, out of the register; a "to review" badge leads to the inbox (record again as someone allowed, or dismiss).
- **Members screen:** invite by email or link with a role and an end date, change role or end date, remove, pending invitations, devices (shut out a lost phone).
- **Losing access:** a removed member's or blocked device's copy is deleted at the next connection, with a notice; an expired member's access ends on the device when the server says so.
- The header shows the sync state (synced, offline with entries waiting, to review).
- **Reminders done for the whole farm** ([ADR 0012](adr/0012-farm-wide-reminder-marks.md), added 2026-11-27): "Remove from list" records a `core.reminder_done` entry (undo strikes it out), allowed to whoever may act on the reminder. Reminders for several animals in the same week are one row when their rule says how to group (boosters, expected births, goat weaning, `fr` notification deadlines; withdrawal ends only on the same day), with "Record for all" and "Remove all from list" (confirmed). Reminders overdue by more than two weeks fold at the bottom. Phone notifications follow the groups.
- **Background sync on Android** ([ADR 0011](adr/0011-background-sync-android.md), added 2026-11-27): with the app closed, a WorkManager job about every 30 minutes (with a network) sends what was recorded, then fetches the others' entries, for every farm on a server. On by default, a switch in Settings → Sync. iOS later (`BGAppRefreshTask`, best effort).
- **Online save offered at farm creation** ([ADR 0013](adr/0013-online-save-at-farm-creation.md), added 2026-11-28): after "Start", the owner sees "Save your register online" (emailed code, the same as in the settings) or "Keep it on this phone only" (one tap). It only appears when the default server takes new accounts and the device is online. One reminder on the home page comes once the farm has 10 animals or is 14 days old. Pricing wording waits for Phase 9.

**Reviews (2026-11-27):** a field UX review and a security review of the sync, both acted on. Security: an import can't carry another member's authorship; author links are permanent and renames audited; farm settings have a closed shape; files on the device are kept per farm; farms that aren't open are checked for removal; a removed person's unsent entries no longer block the shared phone; plain http only on a local network; invitation tokens in the URL fragment; the e2e server only builds with `-tags e2e` and answers localhost only. UX: errors in words with a "Sign in" action, cancel and resend on sign-in, confirmations before removing an account or dismissing a refused entry, details of refused entries, share and copy buttons for invitation links, "this phone" can't be blocked, dates in the farmer's format, "exploitant" in French, farm switch from the header, accounts already on the phone offered when joining another farm, invitation links accepted without an extra tap.

**Device signed out** (2026-11-28): Settings lists the devices signed in to each account; signing out a lost phone (confirmed with an emailed code, and the person is emailed) makes the server answer it `device_signed_out`, and the phone deletes the farms it held only through that account (ADR 0010). A security review was acted on (no deadlock between farms, own logout keeps data, step-up code). Decided (2026-11-29): no count of a device's unsent entries before signing it out. **Later, not needed yet:** a shared phone signed out by its owner deletes the unsent entries of people without an account there too; keeping the farm locked until someone sends them is the alternative; a retention period for signed-out device rows (with the Phase 9 GDPR work). The Playwright sync test is flaky at the owner's new-device sign-in step (seen on the code before this change too).

**Tokens in the Android Keystore** (2026-11-29, [ADR 0014](adr/0014-account-tokens-android-keystore.md)): a small plugin of our own encrypts account tokens with a Keystore key; the hidden background page asks over its channel; older records move at the next start. Checked on the emulator with `pnpm android:tokens`.

**Still to do:** tokens in the iOS Keychain (with the iOS app); erasure of names in the author directory (with the Phase 9 GDPR work); passkeys in the Android app and OIDC sign-in (Phase 5); then tag v0.2.0 (the maintainer's call).

- Sync:
  - Push and pull with a cursor, re-project the affected subjects.
  - Upload attachments in the background.
  - Sync on resume and on connectivity change.
- **Rejected events:** a "needs review" inbox, with the reason (permission, schema, domain conflict) and a correction action. Nothing is silently dropped.
- **Account linking:** local profiles from Phase 2 become invited server members, and past events are re-attributed through an auditable mapping.
- **Members screen** (owner): invite, assign a role or custom scopes, set an expiry (vet visit), revoke, see devices.
- **Multi-farm accounts:** a farm picker, so a vet or co-op advisor can switch between farms they belong to. Each farm has its own local database.
- **Revocation:** a revoked device wipes its local data for that farm at the next connection. Document what can't be recalled from an offline device.
- Settings: server URL (SaaS by default, or a custom server), login.
- E2E tests against `docker compose`:
  - Owner, employee and vet on three clients.
  - The employee's offline sale is rejected on sync.
  - The vet's prescription is accepted.
  - An expired vet loses access.
  - All clients converge.
- **Tag v0.2.0:** multi-user.

## Phase 7: `dairy` module, the first production module (1–2 weekends)

**Status:** built (on `master`), decisions in [ADR 0003](adr/0003-module-contract-v1.md). Turn it on in Settings ("Dairy"). Milk recorded per animal or group and milking (litres, destination), start of lactation, drying off from the core; panels "Milk" and "Lactation" on the animal page, a "Milk" table; milk sent to the tank during a milk withdrawal is flagged (`stateChecks`, new in the contract). The **"Lactation curve" tab is the module's own code in a sandboxed iframe** (opaque origin, no network, one MessagePort; every call checked by `app/src/shell/plugins/host.ts`), drawn with the new MIT `packages/plugin-ui`. Tests: core dairy projections and the withdrawal check, host refusals (no permission, other namespaces, contacts, a viewer appending), and a Playwright test that records milk and reads the curve inside the sandbox. The contract stays at `apiVersion` 0 until it is frozen (Phase 7b or now).

**Reviews (2026-11-27):** field UX and security reviews, both acted on. Milk under withdrawal is flagged before saving (for an animal or every animal of a group); "one animal / one group" choice, toggles, litres emptied on "save and next"; lactation started by a birth; the curve readable on a phone (tank milk for the herd, days in milk for an animal). The sandbox can't navigate away with data (the app's `frame-src 'none'`, checked by an e2e test), plugins never get contacts, prescriptions, notes or health history, reads need `register.read`, calls and appends are capped, and a module can only warn on others' event types.

**Proposed for later (not built):** a quick "tank or lot total" milk entry as the default path; a "milk to keep out today" list on the Milk tab; a session grid for individual yields and an import of the monthly *contrôle laitier* results (file format to get from a farmer or the conseil élevage); plausibility hints on litres; a resize protocol for plugin frames; a Worker-based plugin runner (WebRTC isn't covered by CSP) before third-party code; marking events appended by a plugin (schema change, French register question). **Decided (2026-11-28):** build Phase 7b next, and don't freeze `apiVersion` 1 yet: nothing is deployed and nobody depends on the contract, so it stays at 0 and changes when a module needs it. Revisit the freeze before Phase 8.

- Events `dairy.milk_recorded` (per animal or per group, per milking) and `dairy.lactation_started/ended`. All of them use the `production.write` scope.
- Projections: lactation curve, daily and period totals, plus drying-off from the core.
- Cross-module rule: block or flag milk from animals with an active milk withdrawal (reads core `treatment` projections through declared permissions).
- A "Production" nav tab and animal-detail panel, delivered as contributions. **The lactation-curve tab is built as sandboxed plugin code** (iframe + RPC + `plugin-ui`). This runs the code layer for the first time, before Phase 8.
- Ship the minimal sandbox host needed for that: iframe slot, RPC bridge, plugin and user permission checks. Bundled modules only; no installing yet.
- Create `packages/plugin-ui` (MIT: shadcn components and design tokens, no AGPL imports) for the sandboxed tab, and add it to the CI licence check.
- **Purpose:** stress-test the contract. Record the gaps in ADR `0003-module-contract-v1`.

## Phase 7b: `stock` module, consumables (nice to have, 1–2 weekends)

**Status:** built (on `master`). Contract additions in [ADR 0003](adr/0003-module-contract-v1.md). Turn it on in Settings ("Stock"). Products (subjects of kind `item`) with a type, a unit and a low-stock threshold; deliveries (lot, use-by date, supplier, price, invoice), use (for a group or not), counts and losses, per lot; a treatment or vaccination that picks a product "From stock" takes it out of its lot (soonest use-by first is offered), and striking it out gives it back. A count sets the lot at its date, so late-synced entries still add up. Reminders: running low, and a lot nearing its use-by date. Stock and Lots tabs, and a product page with its history (correct or strike out from there). `stock.write` is a core scope (owner, employee). Tests: `packages/core/src/stock.test.ts` (lots, deduction, voids, corrections, order of entries, subject order, reminders, roles), a shared permission case, and `app/e2e/phase7b-stock.spec.ts`.

**Reviews (2026-11-29):** field UX and security, acted on: units in every quantity label, a total for several animals (prefilled from the dose when the units match), a lot picker with what is left and its date, the medicine name replaced when a product is picked (warned if they still differ), why no lot is offered, the group optional for feed, the supplier remembered, lots soonest first and used-up ones hidden, stock records keyed by the product whatever the order of subjects, one module per subject kind.

**Exports built** (2026-12-04, [ADR 0003](adr/0003-module-contract-v1.md)): three exports on the Register and exports page, declared by the module as data on two new generic row sources (`events` and `records`, `packages/core/src/export-rows.ts`): *Stock* (levels per lot, deliveries, used, thrown away, counts), *Medicine log* (medicines and vaccines received, treatments given with lot numbers) and *Feed purchases* (feed received and used, for organic certification). CSV per table; corrections noted and struck-out entries kept, marked. Tests: `packages/core/src/stock.test.ts` and `app/e2e/phase7b-stock.spec.ts`. Still no PDF cover tailored to stock (the cover is the register's).

**Small UX items built** (2026-12-04): the stock list shows quantities with their unit and a "Low" marker when a product is at or below its threshold; a use-by date without a lot number gives a warning, not a block, since a half-used unlabelled bottle must still be entered (a module requirement that triggers on a filled field); a treatment offers medicines, vaccines, minerals and other products, a vaccination vaccines and medicines, never feed or bedding (a product already picked stays); "Save and next product" for a delivery of several products (date, supplier and invoice kept).

**One treatment from several lots** (2026-12-04, [ADR 0003](adr/0003-module-contract-v1.md)): when a bottle runs out, a treatment or vaccination can take its product from more than one lot (`product_ref.more`, optional, so old logs are unchanged); each lot's share comes off that lot, a strike-out gives them all back, and the medicine register shows each lot with its share. The form offers "Take the rest from another lot".

**Daily feed ration built** (2026-12-04, [ADR 0003](adr/0003-module-contract-v1.md)): "Daily ration" for a product and a group (an amount per day for the whole group, from a date; setting it again changes it from that date; "Stop a ration" ends it), listed on the new Rations tab. The app records each day's use by itself, with a fixed UUIDv5 id, so two devices make the same entry and sync keeps one; it catches up two weeks at most, and a day struck out stays out. It is a declarative module `schedule`, run by the app while it is open, not plugin code: no worker runtime was needed, and the server still runs nothing. Tests: `packages/core/src/stock.test.ts` and `ids.test.ts`, `app/src/data/schedules.test.ts`, `app/e2e/phase7b-ration.spec.ts`. Not done: an amount per animal, feed taken from a particular lot, and recording while the Android app is closed.

**Not built yet (proposed):** a count screen with every lot at once; a pack size ("1 bottle = 250 mL"); unit conversions; the reminder number in the reader's format; sensitive fields (supplier, price) hidden from plugins that read stock events; the subject-kind rules and built-in manifests pinned on the server; a maximum on `product_ref.quantity`; GDPR notes for supplier purchase data (purpose, retention).

Optional. It can be skipped or postponed without blocking anything else. If it's postponed past Phase 8, build it out-of-tree as a plugin.

- **Subject kind `item`:** a product such as feed, medicine, vaccine, bedding, minerals, or milking supplies. Each item has a category, unit (kg, L, doses, bales...), unit conversions and a low-stock threshold.
- **Events (scope `stock.write`):**
  - `stock.received`: supplier (`party`), quantity, lot number, expiry date, price, invoice attachment.
  - `stock.consumed`: manual use, for example feed for a group.
  - `stock.adjusted`: inventory count.
  - `stock.discarded`: expired or damaged.
- **Automatic deduction:** the stock projection reads core `treatment`/`vaccination` events that have a `product_ref` and deducts the quantity from the item and lot. The form suggests lots that are in stock and not expired, oldest expiry first.
- **Feed rations:** a daily ration per group. The app **appends** `stock.consumed` events (it never computes them in a projection, because projections must stay deterministic). Each generated event gets a fixed ID derived from the ration, group and date (UUIDv5), so two devices produce the same event and sync removes the duplicate. Built as a declarative schedule run by the app rather than as plugin code through `jobs.schedule` (ADR 0003).
- **Reminders:** low stock, lots nearing expiry.
- **Exports:** stock levels, a medicine purchase/use log with lot numbers (useful for the treatment register and inspections), and feed purchases (organic certification).
- **Purpose:** a second module that tests cross-module reads and scheduled jobs. The `apiVersion: 1` freeze waits until before Phase 8 (decided 2026-11-28: nothing deployed yet).

## Phase 8: Runtime plugin platform (3–4 weekends)

- **Package format:** a signed `.frplugin` (zip) holding the manifest, schemas, UI schemas, scope mappings, i18n and an optional `code.js`. Ed25519 signature, and the app verifies it before install.
- **Loader:** installs into local storage, checks `apiVersion`/`dependsOn`/permissions, registers with the core registry, and syncs the enabled set, schemas and scope mappings to the server (`farm_modules`). Only users with `farm.settings` can install plugins.
- **Sandbox hardening for third-party code:**
  - Separate origin per plugin, strict CSP, network limited to the hosts in the manifest.
  - Per-plugin storage quota, timeouts and kill switch for workers.
  - Permission prompt at install, written in plain language for farmers ("This plugin can read treatment records").
  - Audit log of which plugin wrote which event.
- **Plugin backends:** plugins that need server-side logic (for example calling an external API) use either the developer's own backend through `net.fetch` to declared hosts, or, later, **WASM server plugins** run by the Go server with `wazero` under the same capability model (Phase 9+).
- **Distribution:**
  - Install from URL or file on web/Android and self-hosted instances.
  - **iOS:** code plugins running in WebKit fall under App Store guideline 4.7 (HTML5 mini apps and plug-ins). That requires a reviewed/curated catalog, content that follows Apple's rules, and in-app purchase for paid digital content. Plan for a curated, signed catalog on iOS and check the current guideline text before Phase 8.
  - A public plugin index repo.
- **Commercial plugins:**
  - The manifest gets `license` and `pricing` fields.
  - **Entitlements:** a signed licence token tied to a farm or account, checked by the app at install and refreshed when online, with an offline grace period so farms never lose access in the barn.
  - A plugin's **events and data stay readable** after its licence expires (read-only), so the farm can always export its register. Same "no lock-in" promise as the core.
  - Data-only plugins can be copied easily, so licence checks are a deterrent, not DRM. The real value comes from updates, support, and SaaS-hosted distribution.
  - **iOS:** check App Store rules 3.1.1/3.1.3 before unlocking paid plugins in the iOS app. Purchases made outside the app may need an in-app purchase option too. Web and Android come first.
- `ADR 0004-plugin-licensing` is published, and the AGPL section 7 additional permission is added to `LICENSE` (after legal review).
- **Plugin SDK docs plus a template repo.** Build `cheese` (milk-in → lots → maturing → best-before → sale, lot traceability) **out-of-tree** as the first external plugin to prove the platform.

## Phase 9: SaaS and integrations (ongoing)

- Stripe and sign-up limits behind flags. Private `farm-register-cloud` repo (OpenTofu, EU host such as Scaleway or OVH, monitoring, runbooks including incident response, GDPR register).
- **Compliance before the SaaS launch,** reviewed by a lawyer (the same review as ADR 0004):
  - **GDPR documents:** records of processing (Art. 30), the data processing agreement with farms (Art. 28), list of sub-processors, privacy policy, and whether a DPIA is needed (Art. 35). Document how erasure requests work with an append-only legal register. Write a Claude Code skill to draft these from the actual data model.
  - **EU Cyber Resilience Act:** check whether it applies to the app, the paid SaaS and paid plugins, and in which role (manufacturer, or open-source steward). Its vulnerability-reporting duties apply from September 2026 and the rest from December 2027. If it applies, plan the SBOM, vulnerability handling and reporting process.
  - **SOC 2 / ISO 27001:** not planned. Revisit only if a large customer (co-op, dairy) asks; in the EU, ISO 27001 is the more likely request.
- FR BDNI/EDE notifications on the server.
- **Co-op features:** a dashboard across the farms a co-op advisor belongs to. Basic multi-farm access already ships in Phase 6.
- Pricing.
- **Plugin marketplace (official catalog)**, a new revenue line next to hosting:
  - **10% commission on paid plugins** sold through the catalog. Free plugins pay nothing. To grow the ecosystem, consider 0% on a developer's first €X of revenue, or for the first year.
  - **The commission comes from the marketplace terms, not from the licence.** The plugin licence exception (ADR 0004) stays unconditional. Developers pay because the catalog gives them visibility, payments, VAT handling, licence tokens, updates and one-click install.
  - **The SaaS installs catalog plugins only**, so SaaS customers buy through the marketplace. Self-hosted instances can still sideload plugins from a file or URL.
  - **Payments:** Stripe Connect for payouts to developers, with the platform fee taken automatically. Alternatively, a merchant-of-record service (Paddle, Lemon Squeezy) if you don't want to handle EU VAT on digital sales yourself.
  - **iOS:** paid plugins probably need Apple in-app purchase. Apple takes 15–30% before your 10%, so either take your cut from what's left or allow higher prices on iOS. Check the current App Store rules before launch.
  - **Compliance:** developer terms that follow the EU Platform-to-Business regulation (2019/1150): clear terms, notice before changing them, transparent ranking. The developer terms and the plugin licence exception get a joint legal review.
  - **Developer portal:** submit and review plugins (signing, permission audit), sales dashboard, payout history.

---

## Objective coverage

| Need | Delivered in |
|---|---|
| Animal register | Phases 1–3 (v0.1.0) |
| Lifecycle (births incl. multiples, breeding, pregnancy, weaning, groups, exits) | Phases 1–2 |
| Vaccinations, treatments, prescriptions, withdrawal reminders | Phases 1–3 |
| Movements in and out with contacts, French register export | Phases 1–3 |
| Employee and vet access with permissions | Model in Phase 1, local profiles in Phase 2, enforced multi-user in Phases 5–6 (v0.2.0) |
| Production (dairy) | Phase 7, then cheese as a plugin in Phase 8 |
| Stock of consumables (feed, medicines), nice to have | Phase 7b (optional). Hook prepared in Phase 1 (`product_ref`). |

## Critical files

- `packages/core/src/{envelope,registry,permissions,projection,validation}/`, `packages/module-sdk/src/{manifest.ts,rpc/}`, `packages/plugin-ui/`
- `schema/events/envelope.json`, `schema/events/core/*.json`, `schema/permissions.json`
- `modules/{cattle,goat,fr,dairy,stock}/manifest.ts` (+ schemas, i18n)
- `app/src/db/migrations/`, `app/src/shell/{contributions,forms}/`, `app/src/features/{animals,groups,parties,members,import,scan,reminders,exports,sync,plugins}/`
- `server/internal/{events,permissions,modules,sync,tenants,auth,storage}/`

## Verification

- **Every phase:** `task lint && task test`, and CI green (codegen drift check and the SDK licence check included).
- **Phase 1:** projection unit tests (multiple births, stillbirths, groups, corrections, voids), a permission matrix test for each role, and a fixture "toy" module loaded only from its manifest.
- **Phase 2–3:**
  - Playwright offline E2E: herd, triplets, prescription photo, sale to a buyer, the employee blocked from selling.
  - Import of a 200-row CSV, with golden-file tests.
  - A simulated keyboard-mode RFID reading (fast typed input ending with Enter) opens the right animal. A work-number search returns the right animal, or a list when several animals match.
  - PDF register reviewed by a farmer or vet.
- **Phase 5–6:**
  - Go tests with testcontainers-Postgres.
  - Shared permission fixtures pass in both TS and Go.
  - Cross-farm access is denied (tenant isolation test).
  - Three-client E2E (owner, employee, vet): rejections, vet expiry, revoked-device wipe, convergence.
- **Phase 7:** the dairy module adds no changes to `packages/core` beyond those documented in ADR 0003. The sandboxed lactation tab can't call an RPC method it has no permission for, and a viewer can't record milk.
- **Phase 7b:**
  - A treatment with a `product_ref` reduces the lot's stock.
  - Voiding that treatment restores the stock.
  - The daily ration job is idempotent: one event per group per day, even after restarts or on two devices.
- **Phase 8:** install the out-of-tree `cheese` plugin from a file on web and Android. A tampered signature is rejected. Sandboxed code can't write outside its namespace. A paid test plugin with an expired licence becomes read-only but stays exportable.
