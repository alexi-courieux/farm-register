# Contributing to Farm Register

Thank you for helping! This project is at an early stage. The plan of record is [`docs/roadmap.md`](docs/roadmap.md). Check which phase we're in before starting something big.

## Ways to contribute

- **Farm and vet knowledge.** How registers, identification, movements and medicine records work in practice in your country and for your species. You don't need to write code: open an issue, or edit the Markdown in `docs/regulations/<country>/`. Please link the official source for any legal rule.
- **Testing in the field.** Once there's a build, using it on a real farm and telling us what's slow or confusing is very valuable.
- **Translations.** UI text lives in the app's i18n files. English and French are the minimum.
- **Code and docs.** Pick an issue or propose one.

## Before you start

- **Small fixes:** just open a pull request.
- **Anything bigger** (a new feature, event type, module, dependency or architecture change): open an issue first, so we can agree on the approach before you spend time on it. Features outside the current roadmap phase will usually be scheduled for later.

## Contributor License Agreement

All contributions require agreeing to the [CLA](CLA.md), once. A bot will ask you on your first pull request. You keep your copyright. The CLA lets the project offer other licences (for example commercial ones), and promises that your contribution will always stay available as open source.

## Development setup

Requirements:
- **Node.js 24** (the version in `.node-version`; 22.13+ also works) and **pnpm 10** (`corepack enable` sets up the version pinned in `package.json`).
- Git.
- Optional: [Task](https://taskfile.dev). Every `task <x>` command is also available as `pnpm <x>`.
- For the server: Go (`pnpm server:check`, `pnpm codegen`) and Docker (the full stack, database tests, `pnpm test:sync`). See [docs/development.md](docs/development.md) to run the server and app locally with Docker.

```sh
git clone <repo-url>
cd farm-register
pnpm install
pnpm dev          # start the web app at http://localhost:5173
pnpm check        # everything CI runs except e2e, or one by one:
pnpm lint         # oxlint, SPDX headers, SDK/module boundary check
pnpm typecheck
pnpm test         # Vitest, every package
pnpm build
```

End-to-end tests use Playwright. Install its browser once, then run them:

```sh
pnpm --filter @farm-register/app exec playwright install chromium
pnpm e2e
```

The repo is a pnpm workspace: `app/` (the web app), `packages/core` (the AGPL kernel), `packages/module-sdk` (MIT, the module contract), `modules/{cattle,goat,fr}` (built-in modules) and `schema/` (event JSON Schemas). [ADR 0001](docs/adr/0001-repo-structure.md) explains the layout.

## Rules the codebase depends on

These are the project's core invariants. Pull requests that break them can't be merged.

1. **The event log is append-only.** It's a legal register: events are never updated or deleted. Fix mistakes with `correction` or `void` events. The current state of an animal is always computed from its events.
2. **Schema first.** Core event and API definitions live in `schema/` (JSON Schema, OpenAPI). TypeScript and Go types are **generated**, so never edit `*/generated/` by hand. Change the schema and run codegen. Module event schemas ship inside each module and are validated at runtime. Changes must stay compatible with existing event logs: add optional fields only, or bump `schema_version` with an upcaster and an ADR.
3. **Offline first.** Recording anything must never wait on the network.
4. **Every event carries a `farm_id`, an `author` and a `device_id`.** The server must always scope data to the authenticated farm, and check the author's permissions.
5. **Modules use the public contract only.** Built-in modules (`cattle`, `goat`, `fr`, ...) go through `packages/module-sdk` exactly like third-party plugins will: no imports from core internals, no SQL migrations, events only in their own namespace.
6. **The same code for the hosted service and self-hosting.** Hosted-only features (billing, sign-up limits) are behind config flags that are off by default.
7. **Licences.** New dependencies must be OSI-approved and AGPL-compatible: no source-available licences (FSL, BSL, SSPL, Commons Clause, ...). Code in `packages/module-sdk` and `packages/plugin-ui` must never import AGPL code from the core.

## Conventions

- **Language:** code, comments, docs and commit messages in English. User-facing text only through i18n files, never hard-coded.
- **Licence headers:** every source file starts with an SPDX header: `AGPL-3.0-only`, except in the permissively licensed SDK packages (`packages/module-sdk`, `packages/plugin-ui`). Add it automatically with `node scripts/license-headers.mjs --fix`. CI runs the same script without `--fix`.
- **Data:** units in field names (`weight_kg`), ISO 8601 dates. Never log event payloads or attachments, only IDs: they contain personal data about farmers and their trading partners (GDPR), and commercially sensitive health records.
- **Tests:** every change to how events become animal state needs tests (given events, expect state), including events arriving out of order and corrections.
- **Architecture decisions** get a short ADR in `docs/adr/` (context, decision, consequences).
- **Regulatory rules** must cite an official source and the date you checked it. Never guess a legal requirement.

## Pull request checklist

- [ ] Lint, type-check and tests pass
- [ ] SPDX headers present (`node scripts/license-headers.mjs`)
- [ ] Schema changes are backward-compatible and generated code is up to date
- [ ] New UI text is in the i18n files (at least `en` and `fr`)
- [ ] New dependencies have a compatible licence
- [ ] No secrets, `deploy/.env` files or real farm data committed
- [ ] ADR or docs updated if behaviour or architecture changed

Keep pull requests focused on one change. Write commit messages in the imperative ("Add goat breed list"), with a body explaining *why* if it isn't obvious.

## AI-assisted contributions

The repo includes a Claude Code setup (`CLAUDE.md`, plus agents, skills and hooks in `.claude/`) that encodes the rules above. You're welcome to use it or any other tool, but **you are responsible for what you submit**: understand and test every line, and make sure you have the right to contribute it under the CLA.

## Questions

Open an issue or a discussion. For security problems, follow [SECURITY.md](SECURITY.md) instead.
