# Open-source idea: Farm animal register (web + Android + iOS)

Noted 2026-11-25. Updated 2026-11-25 (stack review, business model, Supabase dropped).

> **Background document.** This is the original idea and its reasoning. The plan of record is [`roadmap.md`](roadmap.md), and where the two differ the roadmap wins. For example, QR codes and camera scanning were dropped in favour of work-number search and the RFID stick readers farmers already own.

## Concept

An offline-first app to manage a farm's animal register: identification, lineage, health, movements and regulatory exports. Aimed at small farms, hobby farmers and smallholders who are underserved by expensive SaaS.

Delivered as a **paid SaaS** plus a **free, open-source self-hosted option** from the same codebase.

## Why it's worth doing

- **Real need, weak competition.** Existing tools (Breedr, Farmbrite) are paid SaaS or aimed at large operations.
- **Regulatory pull.** Many countries require animal registers (EU holding registers and cattle passports, UK CPH/movement records, organic certification logs). Exporting in the official format is a strong adoption reason.
- **Contributors beyond developers.** Farmers, vets and agronomists can contribute domain knowledge.
- **Self-hosting appeal.** Co-ops and farms can run their own instance. "No lock-in, you can leave anytime" is also a selling point for the SaaS.

## Risks

1. **Offline-first is mandatory.** Barns and fields have poor signal. Needs local storage plus sync with conflict resolution (mitigated by the event-log model below).
2. **Three platforms for one maintainer.** Avoid separate native apps.
3. **Scope creep in the data model.** Start with one species and the core register only.
4. **SaaS and self-host drifting apart.** Keep one codebase and one deployable artifact.

## Business model & licensing

- **License: AGPL-3.0 + CLA.** AGPL stops competitors from rehosting it as a closed SaaS. The CLA (contributor licence agreement) keeps the option to relicense or sell commercial licences.
- **One codebase.** The SaaS is the OSS code plus operations. SaaS-only features (billing, sign-up, usage limits) sit behind config flags, off by default.
- **Multi-tenant from day one.** Every record carries a `farm_id`, enforced on the server. SaaS = many farms; self-host = one farm or co-op.
- **Self-host is not crippled.** The core register, exports and reminders stay free.
- **Paid on the SaaS:** hosting, backups and multi-device sync with no setup; direct integrations with national databases (FR BDNI, UK BCMS, ...); co-op and vet multi-farm access; support.
- **Portability:** export/import of the event log lets a farm move from the SaaS to self-host and back.
- **GDPR:** EU hosting, documented data processing (farmers', members' and trading partners' personal data; health and medicine records are commercially sensitive, though animal health is not a GDPR special category).

## Suggested architecture

| Layer | Choice | Notes |
|---|---|---|
| Client | React + TypeScript PWA, wrapped with Capacitor for Android and iOS | One codebase, largest contributor pool. QR scan via Capacitor ML Kit plugin (iOS Safari lacks `BarcodeDetector`), zxing fallback on web. |
| Data model | **Append-only event log** (birth, movement, treatment, weighing, sale/death) with client-generated UUIDv7 | Matches the legal register, gives a free audit trail, makes sync and portability simple. Animal state = projection of events. |
| Local data | SQLite via `@capacitor-community/sqlite` (web via jeep-sqlite) | Plain SQL. Avoid RxDB premium-licensed storage plugins. |
| Server | **Go single binary + PostgreSQL** | Same artifact for SaaS and self-host. Sync = `POST /events` + `GET /events?since=cursor`. |
| Auth | OIDC / passkeys / magic links via a Go library | |
| Billing | Stripe, behind a config flag | SaaS only |
| File storage | S3-compatible (photos, PDF exports) | MinIO or local disk for self-host |
| Deploy | Docker Compose (app + Postgres) | SaaS: same binary on managed Postgres, EU region |
| Identity | Official ear tag ID (+ RFID where present), QR code pointing to it | Phone camera scanning is the main interaction |
| i18n | From day one | Country-specific exports as modules/plugins |

Repo layout: public AGPL monorepo `farm-register` (`app/`, `packages/`, `modules/`, `server/`, `schema/`, `deploy/`, `docs/`) plus a private `farm-register-cloud` repo for SaaS operations. See [ADR 0001](adr/0001-repo-structure.md).

### Rejected options

- **Supabase (+ PowerSync for offline sync): DROPPED.** It speeds up SaaS development (auth, row-level security, storage), but it doesn't solve offline sync on its own. Self-hosting means ~10 containers plus a PowerSync service whose server license is source-available (FSL), which is a poor fit for a light, fully open self-host option.
- **PocketBase:** single SQLite node, a poor fit for a multi-tenant SaaS.
- **Spring Boot:** JVM footprint is too heavy for self-hosting on a small VPS, NAS or Raspberry Pi.
- **React Native:** weaker web story for no real gain.

## MVP scope (a few weekends)

- One species (cattle or sheep): ear tag ID, birth date, sex, breed, parents
- Events: weighing, treatment/vaccination, movement, birth, sale/death
- QR scan to open an animal
- Reminders (withdrawal periods, vaccination due dates)
- CSV/PDF export of the register
- Fully offline, no backend; sync and SaaS are phase 2

## Roadmap

1. **MVP:** local-only app (above), event-log model.
2. **Phase 2:** Go sync server, auth, multi-tenancy, Docker Compose self-host.
3. **Phase 3:** SaaS launch (billing, EU hosting), first national database integration.

## Open questions

- Do I have a personal link to farming (family, friends, a local farm) to get a real tester?
- Which species and which country's regulations to target first?
- Talk to 2-3 small farmers first: how do they track animals today (paper, spreadsheet)? Would they pay, and for what?
- SaaS pricing: per farm, per animal count, or flat?

## Other ideas considered

- **OCPP 1.6/2.0.1 charge-point simulator and test harness** (Go core + React UI with PixiJS/Leaflet fleet map). Smaller and more focused, builds on Flo experience. Features: YAML scenario DSL, Cucumber-style runner, load mode (1,000+ chargers), Docker image and GitHub Action.
- **Serverless IoT starter kit** (SAM/CloudFormation, IoT Core, Go Lambdas, DynamoDB, React dashboard).
- **Sky Map open-sourced** (skymap.alexicourieux.com): fastest path to a public repo.
- **a11y-check for MUI/React** (CLI/ESLint plugin + Playwright checks).
- **Spring Boot + Cucumber API contract-testing template**: crowded space.
