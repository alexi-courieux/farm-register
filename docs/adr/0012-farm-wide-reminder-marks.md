# 0012. Reminders marked done for the whole farm, as entries in the log

- Status: Accepted
- Date: 2026-11-27

## Context
Reminders (withdrawal ends, vaccine boosters, expected births, module rules such as the French notification deadlines, register reprints) are computed from the state, never stored. In Phase 3, "Done" was kept as a setting on the device: it isn't a register fact, so it wasn't an event. On a farm with several people that falls short. A booster the owner gave and marked done still shows on the employee's phone, and on the vet's.

Constraints:
- Offline first: marking done must never wait on the network.
- Multi-device: marks from different phones must merge.
- An undo must be possible.
- Only someone allowed to act on a reminder should hide it from everyone.
- The server must keep the same rules as the app (ADR 0009) without new endpoints for each kind of data.

## Decision
A new core event, **`core.reminder_done`**. It is about the reminders' animals (0 or more), and its payload is `{ reminders: [{ key, due }], scope }`.
- **Projection:** effective `reminder_done` events give `ProjectionState.reminders_done`, a map from each key to the scope its mark declared. A reminder is hidden only when its key is there with the scope it really needs (`isReminderDone`). A mark claiming another scope is ignored on every device, including after a correction that changes the scope. Keys already include the due date, so the next booster gets a new key and shows again.
- **Undo:** striking the entry out with `core.void` brings the reminders back. A correction can change the keys.
- **Permission:** the payload names the scope needed (`reminderDoneScope`).
  - It is the reminder's own write scope: a vet can mark a booster (`health.write`).
  - Any other reminder needs `register.write`: reminders anyone can see (withdrawal ends, expected births), reprints (`exports.run`) and module scopes. Read-only roles never write to the log.
  - The schema's enum and the `when` rules are tested to stay in step. Adding a scope later widens the enum, which is compatible. Removing one would need a new `schema_version`.
  - `schema/permissions.json` maps the field with `when` rules. App and server check it the same way.
- **One entry per scope.** "Remove all from list" on a group is one entry, chunked at 500 keys.
- **Not a register fact.** Register exports build their rows from specific event types, so these entries never appear there, struck out or not. They do appear in the animal's history and in the farm's History ("Removed from To do · 24 items removed from To do"), which tells everyone who did it and when.
- **Old per-device marks** are still honoured (read only). New marks are always entries.
- It may be about an animal that has left: an exit still has to be notified.
- **Grouping in the list** (`groupReminders`, display only): a reminder groups when its rule says how (`group`, a `ReminderGrouping` in the module contract, additive at `apiVersion` 0). The same reminder (rule, `what` ignoring case, scope) for several animals within 7 days of the earliest due date is one row.
  - The group has its own title with `{{count}}` and no date.
  - `record`: the event type "Record for all" opens for those animals.
  - `deadline`: legal deadlines lead with the first one.
  - `sameDay`: groups only reminders due the same day.
  - Core: boosters (record a vaccination, vaccine filled in), expected births, and withdrawal ends on the same day only. One batch treatment ends together, and the date stays exact.
  - Modules: goat weaning (records a weaning for all the kids), and the `fr` notification deadlines (cattle births, entries and exits; goat movements).
- **Older than two weeks:** reminders more than 14 days overdue fold into a closed "Older than 2 weeks (n)" section at the bottom, so the list stays about this week.
  - The row offers "Record for all" (for a booster: the vaccination for those animals, with the vaccine filled in), "Remove all from list" (after a confirmation that it is for everyone), and the animals one by one.
  - The action is called "Remove from list", not "Done", so it is never read as "vaccinated". A booster row also offers "Record".
  - The entry is labelled "Removed from To do". French avoids "rappel", which also means a vaccine booster.
  - Phone notifications follow the groups: one per group.

## Options considered
- **Sync the marks as a farm setting:** the server's farm settings have a closed shape, and merging a growing set of keys between phones needs its own conflict rules. Events already sync offline, merge and undo.
- **A server-side "reminder state" endpoint:** new server code and storage for something the log already does, and it wouldn't work offline.
- **Keep marks per device:** the problem this solves.

## Consequences
- The log grows by one small entry per removal from the list. It is cheap next to the records themselves.
- A mark declaring the wrong scope is valid for the server, which doesn't evaluate reminders, but the app ignores it. It stays in the history with its author.
- Reminder keys are now stored in the log. Their format (`module/rule/animal-or-event/what/due`) must stay stable, or marks stop matching: a test pins it. Module rule ids and their `what` are part of that contract. A key longer than the schema allows (300 characters, for a very long disease name) can't be removed from the list.
- Correcting a vaccination's disease gives its booster a new key, so the reminder shows again. That is intended: it is another reminder now.
- Old per-device marks are honoured but never synced or converted. Converting them would record entries in someone's name without their action. They fade as their reminders pass.
