# 0010. Client sync: optional connection, accounts on the device, authors and rejected events

- Status: Accepted
- Date: 2026-11-26

## Context
Phase 6 connects the app to the sync server (ADR 0009). The maintainer decided (2026-11-26) that the app **stays offline first and connecting is optional**: anyone can start a farm on their device and use it for free without an account and without using server resources, then put it on a server later. Three things don't fit together on their own:
- Phase 2 local profiles (Alex the owner, Marie an employee on the shared phone) have ids made on the device, and every event recorded so far carries one of them as its `author`.
- The server only accepts a pushed event if its author is the person whose token pushes it, and judges it with that person's membership at `occurred_at` (ADR 0009). A local profile id is nobody's account.
- Events are immutable, so past events can't be re-attributed by editing them.

## Decision
**Connecting is a choice, per farm.** Setup offers "Start a farm on this device" (no account, as before) and "Join a farm on a server" (sign in, pick a farm, download it). A farm started on the device stays local until its owner chooses "Put this farm on a server" in the settings (since [ADR 0013](0013-online-save-at-farm-creation.md), the app also offers it right after setup, with a one-tap skip). The server URL defaults to the server the web app was loaded from when that server answers `/v1/info` (self-hosted image), else to the build's `VITE_SERVER_URL` (the SaaS), else the person types it.

**Accounts live on the device, beside the farms.** A small device record (the `device` key of the device storage) holds the device id and the accounts signed in on it: server URL, user, and the device token. A shared phone has one account per person who signed in on it (ADR 0009). Tokens are kept in the app's own storage (IndexedDB, the WebView's on Android/iOS), never in backups or logs. The native apps should move them to the platform's secure storage (Keystore/Keychain) before the store releases (roadmap). The server address must be https, except on this computer or a private network (a self-hosted server at home), where the app warns.

**Files on the device are kept per farm** (`attachment:<farm id>:<id>`), so one farm's backup or wipe can never touch another farm's files.

**Each farm has its own local database** (`db:<farm id>`), so a vet or advisor can switch between farms (a farm picker); the database of a farm set up before Phase 6 stays under its old key. A farm database records which server it syncs with and its pull cursor (`sync_state`).

**Profiles and accounts.** A profile can be linked to an account (`local_users.account_id`). From then on its events carry the account's user id as `author`, and are pushed with that account's token. A profile made by joining a farm has the account's user id as its own id. Its access (role, custom scopes, validity) is refreshed from the server at each sync, so the app hides what the server would refuse.

**Authors: the old ids stay, a directory names them.** Events recorded by a profile before it had an account keep its profile id as `author`. The server keeps a per-farm **author directory** (`farm_authors`: profile id, name, optional linked account), written by members who manage members and recorded in the audit log (with the previous name on a rename), so every device shows the right name and an inspector can see that profile X became account Y on a given day. A profile id can't be a user id, can be linked only to a member of the farm, and **a link is permanent** (`409 already_linked`).

**An import never speaks for another member.** The server refuses an imported event whose author is the account of a member of the farm other than the importer (`author_is_account`): profile ids are the only other authors an owner may vouch for. Imported events record the importer's device.

**Pushing, in recording order.** The device walks its unsent events in the order they were recorded and sends consecutive runs:
- events whose author is an account (a linked profile's events since the link): `POST /events` with that person's token;
- events whose author is a profile id (recorded before that person had an account, which includes everything recorded before the farm went on the server, or by a profile that never got one): the `import.ndjson` endpoint with the token of a **full owner signed in on this device** (the owner vouches for them, as for any import; ADR 0009). The profile is named in the author directory first;
- the first event no token on this device can send stops the push, so a correction never reaches the server before what it corrects. The settings say who has to sign in.

**Pulling** pages through `GET /events?since=` and adds the events this device doesn't have, then re-projects.

**Rejected events stay on the device, out of the register.** An event the server rejects keeps its row (the log is append-only) with `sync_status = 'rejected'` and the reason, and is **left out of the projection**, so the device shows the same register as the server and every other device. A "needs review" inbox lists them with the reason (no permission, invalid, conflict) and two actions: record it again (as someone allowed to, prefilled) or dismiss it. Nothing is dropped silently. Events that depended on a rejected one are rejected in turn by the server (`target_not_found`).

**When.** At start, when the connection comes back, when the app returns to the foreground, a few seconds after something is recorded, and every few minutes while open. Recording never waits for it (invariant 3).

**Attachments** are uploaded after the event that refers to them is accepted, with that event's author's token, and downloaded when someone opens one the device doesn't have.

**Losing access.** `farm_access_revoked` (removed member or blocked device): the device deletes that farm's database and files, and says so. Farms that aren't open are checked too (every 30 minutes). On a shared phone where only one person was removed, the farm stays, and that person's unsent entries go to the review list instead of blocking everyone's sync. Unsent events are lost; the docs say that data already on a device that stays offline can't be recalled. `farm_access_expired`: the farm becomes read-only on the device until access is given again. `unauthenticated` (an unknown token): that account is signed out on the device; its profile keeps recording, and its events wait. `device_signed_out` (401, added 2026-11-28): the person signed this device out from another of their devices (Settings, "Devices signed in to this account", a lost or sold phone). That needs a code just emailed to them, so a stolen phone can't sign out its owner's other devices, and they are emailed that it happened. The device deletes every farm on that server that the account linked and that no other account on the device reaches, says so (naming every farm), and forgets the account. A pending mark in the device record keeps the deletion going across restarts and farms that couldn't be opened; it runs one farm's lock at a time, never inside another farm's sync. Only this remote sign-out deletes: a device's own logout, or an administrator revoking sessions, gives `unauthenticated` (data kept). Known limits: entries not sent yet are lost with the farm, including those of people on a shared phone who have no account there; local-only farms and a phone that stays offline keep everything.

**Removing the online version** (a full owner, typing the farm's name; `DELETE /v1/farms/{id}`): the farm is out of everyone's reach at once, kept `FARM_REMOVED_FARM_DAYS` (30 by default) so the operator can restore it after a mistake, then the server erases everything it holds for it (log, files, members, invitations, modules, author directory, audit log; `docs/operations/removed-farms.md`). The owner putting it online again within that time starts afresh (the kept copy is erased). The owner's device fetches everything first and keeps the register as a farm on that device only, every entry marked unsent so it can go online again in full. Other devices learn it at their next connection (the farm is not found): an owner's device keeps its copy the same way, a member's device deletes it, with a notice.

**Farm settings** that every device needs (country, holding number, address and holder for the register cover) go to the server with the farm (`settings` on the farm, `farm.settings` scope); enabled modules go through `/modules` (ADR 0009).

**Testing.** `server/cmd/farm-register-e2e` runs the real API on a fresh database with emails kept in memory (`GET /e2e/mail`) and a clock tests can move (`POST /e2e/clock`). It listens on localhost only and is not in the Docker image. `pnpm test:sync` starts it with a throwaway PostgreSQL in Docker and runs the sync engine's tests (`app/src/data/sync.server.test.ts`) and the three-browser Playwright test (`app/e2e-sync/`).

## Options considered
- **Require an account from the start:** simplest sync, but no free local trial, a server cost for every curious visitor, and no use without a network at first launch. Rejected by the maintainer.
- **Re-key past events to the new account ids:** breaks immutability and every reference (`author`, corrections) in a legal register.
- **Server-side aliases accepted on push** (a profile id pushed with its linked account's token): would work for pushes, but the owner's import already covers events from before the link, and an alias on push means an author field that two ids can claim forever. The directory gives names and the audit trail without widening what push accepts.
- **Keep rejected events in the projection, marked:** the device would show a register different from the server's and from every other device; convergence matters more.
- **One database for all farms:** fewer files, but a removed member's data would have to be deleted row by row from a shared file, and a bug in a farm query could mix farms.

## Consequences
- The import endpoint now also carries everyday events of profiles without accounts, so an owner must sign in on a shared phone before its employees' entries can be sent; until then they wait (shown in the settings).
- `local_users` gains `account_id` and `access`; events gain `sync_status` values `synced` and `rejected` (the column has been there since migration 1).
- The server gains `farm_authors` and farm `settings`; both are personal data (names, the holder's address) under the same rules as members.
- Tokens on a lost unlocked phone give access until the device is signed out from another device or blocked by the owner (ADR 0009). A device signed out by its own person (`DELETE /v1/me/devices/{id}`) forgets the account at its next connection but keeps the farm's copy: only an owner's block or a removal deletes it.
- Invitation links carry the token after `#` (`/join#token=…`), so it never reaches a server's or a proxy's logs.
