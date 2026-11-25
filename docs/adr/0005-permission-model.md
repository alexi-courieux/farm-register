# 0005. Permission model

- Status: Accepted
- Date: 2026-11-25

## Context
A farmer must be able to give employees, vets and inspectors access with specific rights. The app is offline-first, so a device can record events days before the server sees them, and the register is a legal record that must show who recorded what. Plugins (ADR 0002) add their own event types and must fit the same model. The model is designed in Phase 1 and enforced by the server in Phases 5–6. Full detail is in the "Permission model" section of `docs/roadmap.md`.

## Decision
1. **Every event type maps to a permission scope.** Core types in `schema/permissions.json`, module types in their manifest. Initial scopes: `register.read`, `register.write`, `health.write`, `movement.write`, `sales.write`, `production.write`, `exports.run`, `members.manage`, `farm.settings`. A scope may depend on one payload field: `core.exit` needs `movement.write`, but `sales.write` when its cause is `sale`, so employees can record deaths but not sales. Corrections and voids need the scope of the event they target (`$target`).
2. **Every event carries `author` and `device_id`**, giving a full audit trail.
3. **Default roles, adjustable by the owner:** owner (everything), employee (daily recording including deaths, no sales, members or settings), vet (health events and prescriptions, read-only otherwise), viewer (read-only and exports). Custom scopes per membership are allowed.
4. **Memberships can expire** (`valid_from` / `valid_until`), and one account can belong to several farms.
5. **One pure function, `can(user, scope, at)`, in `packages/core`.** The app uses it to hide actions, even offline. The server is the authority: on `POST /events` it checks the author's scope and membership at `occurred_at`, with the same rules (shared test fixtures in TS and Go).
6. **Rejected events are never dropped.** The device shows them as "rejected, needs review" with the reason and a correction action.
7. **Revocation:** the server refuses the removed user's tokens and events, and the device wipes its local farm data at its next connection. Data already on a device that stays offline can't be recalled, and the docs say so.
8. **Two layers:** user permissions and plugin permissions both apply to every action.
9. **Shared farm phone:** a "who's recording?" profile picker with an optional PIN, so each event still gets the right author. Local profiles become server accounts in Phase 6.

## Options considered
- **Check permissions only in the UI:** an offline device or a modified client could record anything. Rejected; the server must be the authority.
- **Check permissions at sync time instead of `occurred_at`:** would reject a legitimate event recorded by a vet whose access expired before the device synced, or accept one recorded after it expired.
- **Fixed roles only:** too rigid for small farms where one person does several jobs.

## Consequences
- Every new event type needs a scope before it can be recorded.
- Field-dependent scopes are declared as data (`when: [{ field, in, scope }]`), so the Go server applies them without code.
- The permission rules must stay identical in TS and Go; fixtures shared between both test suites catch drift.
- Users can record events offline that are later rejected, so the "needs review" inbox (Phase 6) is required, not optional.
- The limits of revocation for offline devices must be stated plainly in user and self-hosting docs.
