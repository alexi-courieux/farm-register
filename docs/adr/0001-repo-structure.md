# 0001. Repository structure

- Status: Accepted
- Date: 2026-11-25

## Context
Farm Register is one product offered two ways: a paid SaaS and a free self-hosted install, from one AGPL-3.0 codebase. The app, the future server and the event schema change together, built-in modules must use the same contract as third-party plugins, and the SaaS must not depend on any private product code. There is one maintainer, so the layout has to stay simple.

## Decision
Two repositories:

| Repo | Visibility | Contents |
|---|---|---|
| `farm-register` | Public, AGPL-3.0 | Everything that runs: app, kernel, modules, schema, server, self-hosting setup, docs |
| `farm-register-cloud` | Private | Only what runs the SaaS: infrastructure, deployment settings, secrets, monitoring, runbooks. No product code. |

The public repo is a pnpm workspace:

```
farm-register/
├── app/                  React + TS PWA, Capacitor later (Phase 4). Module-driven UI shell.
├── packages/
│   ├── core/             AGPL. Kernel: envelope, module registry, permissions, projections, validation
│   ├── module-sdk/       MIT. Manifest types, defineModule(), plugin RPC client. Never imports core.
│   └── plugin-ui/        MIT, from Phase 7. shadcn components and tokens for sandboxed plugin UIs.
├── modules/              Built-in modules, using only the public module-sdk contract
│   ├── cattle/  goat/    species
│   └── fr/               country: ID formats, rules, register exports, reminders
├── schema/               Envelope and core event JSON Schemas, permissions.json, OpenAPI. Codegen source.
├── server/               Go single binary + PostgreSQL (from Phase 5)
├── deploy/               Dockerfile, docker-compose, .env.example (from Phase 5)
├── scripts/              Repo checks (SPDX headers, SDK licence boundary)
├── docs/                 vision, roadmap, ADRs, regulations, self-hosting, user guide
└── Taskfile.yml          dev, test, lint, codegen, build
```

## Options considered
- **Separate repos for app, server and schema:** a change to an event would need coordinated releases across repos. Rejected.
- **SaaS code in a private repo or a closed `ee/` folder from the start:** risks the SaaS drifting from self-host and blurs the AGPL story. If SaaS-only features are ever needed, an `ee/` folder inside the public repo, after its own ADR.
- **Country exports and per-country code inside `app/`** (the original plan): replaced by country modules, so countries can be added the same way third parties will add plugins.

## Consequences
- One pull request can change the schema, kernel, modules and app together.
- `schema/` is the single source of truth for core events; generated code lives in `*/generated/` and CI fails on drift.
- The licence boundary is visible in the tree: `packages/module-sdk` and `packages/plugin-ui` are MIT and CI checks they import nothing from the AGPL core.
- The SaaS deploys the same public Docker image as self-hosters, with config flags for SaaS-only operations.
