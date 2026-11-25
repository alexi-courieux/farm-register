# Farm Register

**An open-source, offline-first animal register for small farms.** Record births, treatments, movements and sales from your phone in the barn, with or without signal, and print the official register when an inspector or vet asks for it.

> **Status: early development (pre-alpha).** Nothing is usable yet. The plan is in [`docs/roadmap.md`](docs/roadmap.md). The first release (v0.1.0) will be a local-only app for **goats and cattle in France**.

## Who it's for

Smallholders, hobby farmers and small livestock farms. Today most of them keep their register on paper or in a spreadsheet, because existing farm software is expensive or built for large operations.

## What it will do

- **Animal register:** official ear tag / electronic ID, birth date, sex, breed, parents and lineage.
- **Events:** births, weighings, treatments and vaccinations (with meat and milk withdrawal periods), movements, sales and deaths.
- **Find an animal with the tags it already has:** search by work number (*numéro de travail*) or full ID, or read its electronic tag with the Bluetooth stick reader you already own. No new labels to print.
- **Herd import:** start from a spreadsheet or your national database export instead of typing every animal in.
- **Reminders:** end of withdrawal periods, vaccine boosters, due dates, regulatory notification deadlines.
- **Exports:** the French *registre d'élevage* (PDF), CSV, and a full export of your data.
- **Works offline.** Everything is saved on the phone first. Several people can share one phone, and each entry records who made it.
- Runs on **Android, iOS and the web** from one codebase.

Later: sync between devices, access for employees and vets with their own permissions, a self-hostable server, a `dairy` module, more countries and species, national database integrations, and third-party plugins.

## Principles

- **Your register is an append-only log.** Nothing is ever silently changed or deleted: corrections are recorded as new entries, as a legal register requires. This also gives you a full audit trail.
- **No lock-in.** You can export your whole history at any time and move between the hosted service and your own server.
- **Self-hosting is a first-class option.** A future hosted service (paid, EU-hosted) will run exactly the same code as the free self-hosted version. The register, exports and reminders are never paywalled in the self-hosted version.
- **Modular.** A small core handles the register. Species (`cattle`, `goat`), countries (`fr`) and production types (`dairy`) are modules on top of it.

## How it's built

| Part | Technology |
|---|---|
| App | React + TypeScript, packaged for Android/iOS with Capacitor |
| Local storage | SQLite on the device |
| Data model | Append-only event log, with JSON Schema definitions in `schema/` |
| Server (later) | Go single binary + PostgreSQL, Docker Compose for self-hosting |

The background is in [`docs/vision.md`](docs/vision.md). Architecture decisions are recorded in [`docs/adr/`](docs/adr/).

## Contributing

Contributions are welcome, and **not only from developers**: farmers, vets and agronomists who can explain or check how registers work in practice are just as valuable. See [CONTRIBUTING.md](CONTRIBUTING.md).

To report a security problem, please follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

## Licence

Farm Register is free software under the **GNU Affero General Public License v3.0 only** ([`LICENSE`](LICENSE)). If you run a modified version as a network service, you must offer its source code to its users.

Contributors sign a [Contributor License Agreement](CLA.md). Contributors keep their copyright, and the CLA guarantees their contributions will always remain available as open source.

The future plugin SDK packages (`packages/module-sdk`, `packages/plugin-ui`) will use a permissive licence, so that plugin authors can choose their own licence, including a proprietary one. See the plugin licensing section of the roadmap.
