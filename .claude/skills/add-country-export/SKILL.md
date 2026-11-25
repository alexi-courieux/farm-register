---
name: add-country-export
description: Add or change a country's register export (PDF to print, CSV per table), its notification-deadline reminders, or a new column in the register tables. Use when someone wants a national register, a new column in the French registre d'élevage, another country's register (UK, Belgium...), or a reminder for a legal deadline (notify a birth, a movement, a death).
---

# Add or change a country export

Written from the `fr` *registre d'élevage* (roadmap Phase 3). The layering:
- **Core** (`packages/core/src/register.ts`, `registerRows()`) computes three generic tables from the log: `inventory` (animals present on the end date), `movements` (one row per animal per entry or exit, in date order) and `treatments` (treatments and vaccinations, in date order). Corrected rows carry the correction reason in `note`; struck-out entries stay, with `voided: 'yes'`. Registers are legal records: **never drop a row**, mark it.
- **The country module** declares what to print, as data: `exports` (sections, columns, labels, formats, cover notes, reprint period) and `reminders` (deadlines). No code in the module.
- **The app** (`app/src/features/exports/`) formats cells (`render.ts`), draws the PDF (`pdf.ts`, pdf-lib) and writes CSV (`app/src/features/import/csv.ts`, `;` + BOM for Excel in French).

## 0. Sources first
- Every column and deadline needs an official source in `docs/regulations/<cc>/` (Légifrance, EUR-Lex, ministry, Idele...), marked *legal requirement*, *official guidance*, *common practice* or *to verify*. Ask the `livestock-regulations-expert` agent. Never invent a rule.
- Note in the doc which columns have **no field yet**: those are schema gaps (step 4), not things to fake.

## 1. Declare the export in the module (`modules/<cc>/src/index.ts`)
```ts
exports: [{
  id: 'registre', title: 'export.registre', description: 'export.registre_help',
  species: ['cattle', 'goat'],           // rows of other species are left out
  reprintDays: 92,                       // "print and file" reminder after the last printout
  source: SOURCE_URL,
  pdf: { coverNotes: ['export.cover_paper'], signaturePage: true },
  sections: [{ id: 'movements', title: 'export.movements', rows: 'movements', columns: [
    { field: 'date', label: 'col.date', format: 'date' },
    { field: 'cause', label: 'col.cause', format: 'enum:register_cause' },
    { field: 'party_address', label: 'col.address', width: 1.8 },
  ] }],
}],
```
- `field`: a row field documented at the top of `packages/core/src/register.ts`.
- `format`: `date`, `number`, `species`, `breed`, or `enum:<field>` (translated with the app's `enum.<field>.<value>` strings; `register_cause` and `register_direction` exist for the journal).
- `width`: relative column width in the PDF (default 1). Landscape A4 fits about 12–13 columns.
- Labels (`title`, `label`, cover notes) are keys in the module's own `i18n` (`en` and the country's language at least).
- The registry validates ids, scopes and row sources (`packages/core/src/registry.ts`).

## 2. A column the core doesn't compute yet
- Add the field to the matching row in `registerRows()` and to the field list in the file's header comment. Keep it generic (any country could use it), never country-specific logic in the core.
- Add a given-events → expected-rows case to `packages/core/src/register.test.ts`, including corrected and voided events.
- A new enum value needs labels in `app/src/i18n/locales/{en,fr}.json` (`enum.<field>`).

## 3. Deadline reminders
```ts
reads: ['core.movement', 'core.exit'],   // every event type a rule reads
reminders: [{
  id: 'cattle_exit', title: 'reminder.notify_exit',     // title may use {{animal}} and {{date}}
  from: { event: 'core.movement', when: { field: 'direction', in: ['out'] } },
  offsetDays: 7, window: { before: 7, after: 14 },
  species: ['cattle'], scope: 'register.write', source: SOURCE_URL,
}],
```
- `from` can also be `{ animal: '<path in the animal state>' }` (e.g. `birth_date`, with `where` conditions) or `{ record: '<kind>', field }` for module records.
- Event rules are about the event's first matching animal, even if it has left (an exit still has to be notified).
- Deadlines change (goat notifications went to 48 hours for a month in 2026): keep them as data with a source and a comment, never hard-coded in the app.
- Tests: add a case to `packages/core/src/reminders.test.ts` (`fr notification deadlines` shows the pattern).

## 4. Fields the register needs but no event has
Don't add columns that are always empty and don't fake them. Follow `/add-event-type` (optional field on an existing event, or a module event), and have `schema-steward` review it; `security-privacy-reviewer` if it holds personal data.

## 5. Check it
- `pnpm check`, then `pnpm e2e`. `app/e2e/phase3-exports.spec.ts` downloads a CSV and the PDF; `PDF_OUT=<dir> pnpm e2e` saves the PDFs so you can look at them.
- Have a farmer or vet look at a printout before calling it done (roadmap: "a farmer or vet accepts the PDF register"). Record the outcome in `docs/regulations/<cc>/`.
