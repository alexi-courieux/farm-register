# 0003. Module contract v1: what the dairy module needed, and running plugin code

- Status: Accepted (contract stays at `apiVersion` 0 until Phase 7b or the end of Phase 7, then frozen as 1)
- Date: 2026-11-27

## Context
Phase 7 builds `dairy`, the first production module, to stress-test the module contract of ADR 0002 before third-party plugins (Phase 8). The roadmap asks two things of it: it must need no changes to `packages/core` beyond those recorded here, and it must run real plugin code in a sandbox (the lactation curve), through the RPC API and with `packages/plugin-ui`, before installing plugins exists.

## Decision
**What the contract gained (all in `packages/module-sdk`, MIT):**
- **`stateChecks`**: a module flags an entry from the current state of its animals, e.g. milk sent to the tank while `withdrawal.milk_until` hasn't passed (a core treatment field). Declarative: an event type, a date path in the animal's state, a severity, a message, an optional payload condition. For an entry about a group, every animal of the group on the farm is checked. The same rule (`stateCheckIssues`) warns in the form before saving. A module may only put rules (requirements, state checks) on its own event types or those it `reads`, and only warnings on others': it can never stop the farmer recording the register.
- **Form hints** in `EventUiSchema`: `clearOnNext`, `prefillFromLast`, `forSex`, a `toggle` widget and `subjectKind` on a field; `enum` format for record fields.
- **`contributions.codeTabs`**: a navigation tab drawn by the module's own code (`entry`), run sandboxed.
- **Icons** (added with the app's visual refresh, 2026-11): `icon` on an event type's `EventUiSchema`, a `navTabs` or a `codeTabs` entry, named from `ICON_NAMES` (a fixed list; the app draws them in its own style, beside the label, never instead of it). A name, not an image: nothing is loaded, every module looks at home, and an unknown name shows a generic icon.
- **Module value labels**: `enum.<field>.<value>` is looked up in the module's own strings first (the app's `labels.enumValue` takes the event type).
- **`@farm-register/module-sdk/rpc-client`**: `connectToApp()`, the plugin side of the bridge. A separate entry point because it needs the browser; the core never imports it.
- **`@farm-register/plugin-ui`** (MIT): the app's tokens (light, dark), `el()`, `select()`, `lineChart()`. No framework, so a plugin page stays a few kilobytes.

**What the core gained:** the `stateChecks` evaluation in the validator, warnings that carry parameters (`params`: the date, the module), and `sum` rounded to 9 decimals (2.5 + 3.1 + 2.8 is 8.4). Nothing dairy-specific.

**How plugin code runs:**
- The code is bundled into one script (built-in modules: at build time by `app/plugin-scripts.ts`; installed plugins: their `code.js`, Phase 8) and put **inline** in an iframe's `srcdoc`.
- The iframe has `sandbox="allow-scripts"` only: an **opaque origin**, so no access to the app's IndexedDB, storage or cookies, no forms, no pop-ups, no top navigation.
- Its page policy is `default-src 'none'` with inline scripts and styles only (plus `base-uri 'none'`, `form-action 'none'`): no fetch, image or socket. A sandboxed frame may still **navigate itself**, which the frame's own policy doesn't govern: the **app's** policy (`frame-src 'none'` in `index.html`, and from the Go server with `frame-ancestors 'none'`) blocks it, so a plugin can't carry data away in a URL; an e2e test checks that no request reaches a server. `net.fetch` (declared hosts) will go through the host when it exists.
- The app hands it **one `MessagePort`** at start (`farm-register:connect`). Every request is answered by `app/src/shell/plugins/host.ts`:
  - the method's capability must be in the manifest's `permissions` (`not_permitted` otherwise);
  - the person using the app must have `register.read` for any read;
  - events are read only from the module's own namespace or the types it declares in `reads`, as the register shows them (struck-out events left out, corrections applied), **without author or device**; core types holding personal data (`core.party_*`, `core.prescription`, `core.note`) never, whatever `reads` says;
  - only animals and groups can be read, and an animal as an allowlist of identity and herd facts: no health history, no buyers or sellers, no event ids, only the module's own attributes; contacts can't be read;
  - at most 4 calls in flight per frame, 100 events per append, and a key-only method lookup;
  - records only of the module's own;
  - events are appended only in the module's own namespace and through `appendEvents`, so the person's scopes and every validator apply (a viewer can't record milk through a plugin);
  - `ui.navigate` only to app paths, without a query (no prefilled forms);
  - warnings of appended events are shown to the person, not only returned to the plugin.
- The frame restarts when the farm or the person changes, so it never keeps another farm's data.
- `scan.request`, `files.export`, `net.fetch` and `jobs.schedule` answer `not_available` for now.

## Options considered
- **Load plugin code from a URL** (`<script src>`): module scripts need CORS from an opaque origin, and the dev server and the Go server would have to allow it; inline code needs no network permission at all.
- **A Web Worker instead of an iframe:** no DOM, so every plugin would need a rendering protocol; an iframe gives a page with the same security boundary.
- **React in `plugin-ui`:** familiar, but ~45 KB per plugin and ties plugins to the app's React version, which ADR 0002 wanted to avoid.
- **A `lactation_ended` event:** drying off already exists as `core.drying_off` (it changes treatment rules); the module reads it instead of duplicating it.

## Consequences
- Plugin code can only see what the host gives it; a new capability means a new host method with its own checks and a test in `host.test.ts`.
- The theme and language are given at start; a plugin page doesn't follow a change made while it is open (it reloads with the tab).
- Known leftover risks, before third-party code (Phase 8): WebRTC (`RTCPeerConnection`) isn't governed by CSP and may reach a STUN/TURN server; a Worker-based runner, or a curated, reviewed plugin catalogue, must address it. Events a plugin appends carry the person as author with nothing saying a plugin wrote them (a schema change, and a question for the French register rules).
- Gaps left for Phase 7b/8: `net.fetch`, `files.export`, `scan.request`, `jobs.schedule`; a resize protocol (the frame has a fixed height); plugin-declared scopes beyond core ones are untested; projections can't reset per lactation (totals are since recording began).
