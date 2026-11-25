---
name: write-adr
description: Write an Architecture Decision Record in docs/adr/ for farm-register. Use when a decision affects the event schema, sync protocol, licensing, SaaS-vs-self-host boundary, a major dependency, or anything contributors will later ask "why is it like this?".
---

# Write an ADR

1. Find the next number: list `docs/adr/` and take the highest `NNNN` + 1, skipping the numbers reserved below.
2. Create `docs/adr/NNNN-<kebab-title>.md` from the template below. Keep it under about one page.
3. If it replaces an earlier ADR, set that ADR's status to `Superseded by NNNN` and link both ways.
4. Add a line to `docs/adr/README.md` (the index), creating the index if needed.

Numbers already reserved by `docs/roadmap.md`, so use them for these topics and don't reuse them for anything else:
- `0001-repo-structure` (written in Phase 0)
- `0002-module-architecture` (plugin constraints, Phase 0)
- `0003-module-contract-v1` (gaps found while building `dairy`, Phase 7)
- `0004-plugin-licensing` (AGPL section 7 exception, MIT SDK; needs legal review, Phase 8)
- `0005-permission-model` (scopes, roles, enforcement, Phase 0)

Other decisions worth an ADR: event log as the source of truth, Go + Postgres (over Supabase/PocketBase/Spring), Capacitor (over React Native), AGPL + CLA, one public repo + private ops repo, UUIDv7 IDs on the device.

## Template

```markdown
# NNNN. <Title>

- Status: Proposed | Accepted | Superseded by NNNN
- Date: YYYY-MM-DD

## Context
What problem, what constraints (offline-first, self-host on small hardware, one maintainer, legal register, AGPL...).

## Decision
What we chose, in one or two sentences, then any detail needed.

## Options considered
- Option A: why not
- Option B: why not

## Consequences
What gets easier, what gets harder, what we must now always do.
```
