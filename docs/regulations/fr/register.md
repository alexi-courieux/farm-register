# France: the *registre d'élevage*

Used by the `fr` module's field requirements and, from Phase 3, its register exports.

**Status:** not yet researched in detail. The rules below are **placeholders, marked "to verify"**, and the module only raises **warnings** for them, never errors, until they're confirmed with a source and a farmer or vet.

| Rule in the `fr` module | Severity | Status |
|---|---|---|
| A movement (`core.movement`) records the origin or destination (`party_id`). | Warning | To verify: which fields the register needs for movements in and out (holding number, name, address, date). |
| A sale or slaughter (`core.exit`) records the buyer or slaughterhouse (`party_id`). | Warning | To verify, as above. |

## To research before Phase 3 (register export)

- The legal basis of the *registre d'élevage* and what it must contain for cattle and for goats (Légifrance: the arrêté on the *registre d'élevage*; check its current version).
- How long it must be kept, and who may ask to see it.
- The treatment register: which fields are required for each treatment (product, batch, dose, who administered it, prescription reference, withdrawal periods).
- Notification deadlines to the EdE/BDNI for births, movements and deaths, per species.

Use the `livestock-regulations-expert` agent and the `/farmer-interview` skill for this.
