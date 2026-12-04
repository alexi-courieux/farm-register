# France: the *registre d'élevage* (cattle, goats)

Used by the `fr` module's field requirements, its reminders and its register exports (Phase 3).

**Status:** researched on **2026-11-25** from official texts and government guidance. Not yet checked with a farmer or vet. Each point is marked:
- **Legal requirement:** in a law, decree, arrêté or EU regulation we have read (article given).
- **Official guidance:** from the ministry, a prefecture, Idele, a chamber of agriculture or a GDS, without the underlying article in front of us.
- **Common practice:** what farm software and paper registers usually do. Nice to have, not required.
- **To verify:** we found no source, or sources disagree. These points are also in the open questions at the end.

Many official documents are PDFs that we could only read through search excerpts. Those points say so and stay "to verify" until someone reads the whole document.

## Rules in the `fr` module today

| Rule in the `fr` module | Severity | Status |
|---|---|---|
| A movement (`core.movement`) records the origin or destination (`party_id`). | Warning | Supported: the register records the supplier's name and address for an entry, and the recipient's name for an exit, plus the origin or destination holding's name, number and address "if known" (arrêté of 5 June 2000, art. 6). Keep it a warning: the holding number is only required "if known". |
| A sale or slaughter (`core.exit`) records the buyer or slaughterhouse (`party_id`). | Warning | Supported, same article. |
| *Proposed:* a death (`core.exit`, cause `death` or `euthanasia`) records the rendering voucher (*bon d'enlèvement*). | Warning (proposed) | Legal requirement (art. 6), but the `exit` event has no field for the voucher number yet (see Gaps). |

## 1. Legal basis, retention, inspection

| Point | Status | Source |
|---|---|---|
| Anyone who owns or holds animals whose meat or products may be sold for food must keep a *registre d'élevage*. Animals kept only for the household's own consumption are excluded. The holder (*détenteur*) is whoever has custody of the animals, even temporarily. | Legal requirement (Code rural L. 234-1; arrêté of 5 June 2000, art. 1–2) | [Arrêté du 5 juin 2000, consolidated, in force on 2026-11-25](https://www.legifrance.gouv.fr/loda/id/LEGITEXT000005629556) |
| The register has five parts: a farm summary sheet (art. 4), a health and supervision summary sheet per species (art. 5), animal movements (art. 6), care and treatments (art. 7), and vet visits (art. 9). | Legal requirement (art. 3) | Same |
| **Retention: at least 5 years after the year of the last entry**, on the farm. A part kept under another regulation follows that regulation's period. | Legal requirement (art. 11) | Same |
| For goats, the identification register (which is the movement part of the *registre d'élevage*) is kept **at least 5 years**. | Legal requirement (arrêté of 19 December 2005, art. 23) | [Arrêté du 19 décembre 2005, consolidated](https://legifrance.gouv.fr/loda/id/JORFTEXT000000633936/) |
| For cattle, the cattle register (*registre des bovins*) is quoted as kept **at least 3 years** in older cattle rules. Since the arrêté of 2000 asks 5 years for the whole register, **keep 5 years**. | To verify (the 3-year figure comes from search excerpts of old texts; the current arrêté of 6 August 2013 was not read) | [FAOLEX copy of an older cattle arrêté](https://faolex.fao.org/docs/pdf/Fra10131.pdf) |
| Treatment records of food-producing animals are kept **at least 5 years**. | Legal requirement (EU 2019/6, art. 108(5)) | [Regulation (EU) 2019/6](https://eur-lex.europa.eu/eli/reg/2019/6/oj/eng) |
| **The register must be on paper**, with numbered pages at least where vets and inspectors write. The movement part (art. 6) and the medicine and medicated feed entries (art. 7, points 4–5) may be kept on a computer **if the paper copy is updated at least once a quarter, after each vet visit, and whenever an inspector asks**. Each kind of data is kept in chronological order. | Legal requirement (art. 10) | [Arrêté du 5 juin 2000](https://www.legifrance.gouv.fr/loda/id/LEGITEXT000005629556) |
| Vets who visit the farm sign the register (date, name) and write their observations, diagnosis, any euthanasia, lab tests, the treatments they prescribe or give with the animals concerned **and the withdrawal periods**, and the references of any prescription or report. | Legal requirement (art. 9) | Same |
| Official inspectors who check the register sign it (*visa*) and may add remarks. The exact list of agents is in the Code rural articles cited by art. 13. | Legal requirement (art. 13); the list of agents is **to verify** | Same |
| Since 1 January 2026, the term "EdE" (*établissement de l'élevage*) is said to be replaced by "service des chambres" in official texts. | To verify (seen only in a search excerpt of a DGAL instruction) | [DGAL instruction 2025-690](https://info.agriculture.gouv.fr/boagri/instruction-2025-690) |

What this means for the app: the app can be the "computer" part of the register, but **the farmer still needs a printed copy, updated every quarter and after each vet visit.** The PDF export is not a nice-to-have, it is how the app meets art. 10. Whether inspectors accept a register kept only on a device is **to verify** with a farmer or a DDecPP.

## 2. What the register contains

### 2a. Farm and health summary sheets (art. 4 and 5)

| Point | Status | Source |
|---|---|---|
| Farm sheet: holding number (EDE), farm name and address, holder's name and address, the person who keeps the register if delegated, the animals' owner if not the holder, the premises (for example a site plan), the species kept and their characteristics. | Legal requirement (art. 4) | [Arrêté du 5 juin 2000](https://www.legifrance.gouv.fr/loda/id/LEGITEXT000005629556) |
| Health sheet, per species: production type(s), usual housing periods and places, the usual vet and the *vétérinaire sanitaire*, any producer organisation, approved health programme or recognised health body (e.g. GDS). | Legal requirement (art. 5) | Same |

### 2b. Movements and identification (art. 6, species rules)

| Point | Status | Source |
|---|---|---|
| **Births:** date, type of animals, identification of each animal or lot. | Legal requirement (art. 6) | [Arrêté du 5 juin 2000](https://www.legifrance.gouv.fr/loda/id/LEGITEXT000005629556) |
| **Entries:** date, type of animals, identification of each animal or lot, the supplier's name and address, and the origin holding's name, number and address if known. | Legal requirement (art. 6) | Same |
| **Deaths:** date, type of animals, identification, and the rendering voucher (*bon d'enlèvement*) from the public rendering service. | Legal requirement (art. 6) | Same |
| **Exits of live animals** (sale, gift, loan, boarding, slaughter): date, type of animals, identification, **cause of exit**, recipient's name, and the destination holding's name, number and address if known. | Legal requirement (art. 6) | Same |
| Delivery notes, removal slips and health certificates may be filed as the movement record. | Legal requirement (art. 6, art. 20 of the goat arrêté) | Same; [goat arrêté](https://legifrance.gouv.fr/loda/id/JORFTEXT000000633936/) |
| **Cattle:** the movement part is met by the cattle register (*registre des bovins*) of the cattle identification rules. Every animal held must be in it, whatever the length of stay, with births, deaths and movements recorded as they happen. Today's rules: arrêté of 6 August 2013 on cattle identification and Code rural D. 212-19 and following. | Legal requirement in principle; current text of the 2013 arrêté **not read, to verify** | [Arrêté du 5 juin 2000, art. 12](https://www.legifrance.gouv.fr/loda/id/LEGITEXT000005629556); [ministry annex to the 2013 arrêté](https://agriculture.gouv.fr/telecharger/60181) |
| **Cattle:** each animal has a passport that travels with it. The exit date is written on the passport next to the entry date. | Official guidance | [Agriculture ministry guide (search excerpt)](https://agriculture.gouv.fr/telecharger/130364) |
| **Cattle exit codes** used on paper registers: E = breeding or sale, B = butcher (slaughter), M = death, C = home consumption, H = loan or boarding. Entry code A = purchase. | Official guidance (Cerfa 11240, cattle register sheet), **to verify** (read only in a search excerpt; full code list not seen) | [Cerfa 11240](https://www.formulaires.service-public.gouv.fr/gf/cerfa_11240.do) |
| **Goats:** the identification register is the identification and movement part of the *registre d'élevage*. It records the national number and the **date the tags were fitted**. Its full field list is in part 9 of the annex, published in the ministry's Bulletin officiel. | Legal requirement (arrêté of 19 Dec. 2005, art. 10, 23, 24); annex part 9 **not read, to verify** | [Goat arrêté](https://legifrance.gouv.fr/loda/id/JORFTEXT000000633936/) |
| **Goats:** every movement between two holdings travels with a **document de circulation** (official model). Since 1 July 2012 it lists each animal's national number (except "dérogataire" meat animals). The departure holder, transporter and arrival holder each keep a copy; the compiled copies can form the movement part of the register. | Legal requirement (art. 18, 18-1, 19, 20) | Same |
| **Goats:** EU rules allow recording the **year** of birth only, not the full date. | Legal requirement (EU 2019/2035, art. 23(2)) | [Delegated Regulation (EU) 2019/2035](https://eur-lex.europa.eu/eli/reg_del/2019/2035/oj/eng) |
| **Goats:** a yearly census (*recensement*) is sent to the identification coordinator within 30 days of its request; the holder keeps a copy. Content: annex part 6, **not read**. | Legal requirement (art. 25); content **to verify** | [Goat arrêté](https://legifrance.gouv.fr/loda/id/JORFTEXT000000633936/) |
| **Goats:** the register keeps the link between the electronic number and the visual number, and a tag replacement table (*tableau de rebouclage*). | Official guidance | [Chambers of agriculture, identification](https://chambres-agriculture.fr/sinformer/nos-ressources/elevage/identification); [identification.md](identification.md) |
| **All species (EU):** the register records each animal's birth date, its date of death, slaughter or loss, the type and position of any electronic identifier, and any change of identification code with the reason. | Legal requirement (EU 2019/2035, art. 23(1)) | [Delegated Regulation (EU) 2019/2035](https://eur-lex.europa.eu/eli/reg_del/2019/2035/oj/eng) |
| An animal away temporarily (e.g. summer pasture) has a stay record that is filed in its home farm's register. | Legal requirement (art. 12) | [Arrêté du 5 juin 2000](https://www.legifrance.gouv.fr/loda/id/LEGITEXT000005629556) |

### 2c. Care and treatments (art. 7, EU 2019/6 art. 108)

| Point | Status | Source |
|---|---|---|
| File lab results, vet visit reports and **prescriptions** (*ordonnances*), including those for medicated feed. | Legal requirement (art. 7, points 1–3) | [Arrêté du 5 juin 2000](https://www.legifrance.gouv.fr/loda/id/LEGITEXT000005629556) |
| For each medicine given: name (trade name or active substance), the animals treated, **route**, daily dose per animal (or a reference to the prescription), **start and end dates**. | Legal requirement (art. 7, point 4) | Same |
| The **person who administered** it must be recorded when the medicine contains certain restricted substances (Code rural, old art. 254 II), and, if that person isn't a vet, the vet under whose responsibility it was given. Recording it every time is safer. | Legal requirement for those substances; otherwise common practice. The substance list is **to verify**. | Same |
| EU record for food-producing animals: date of first administration, product name, **quantity administered**, supplier's name and address, **proof of purchase**, identification of the animal or group, prescribing vet's name and contact details (if any), **withdrawal period even if it is zero**, treatment duration. Data already on a filed copy of the prescription or another farm record need not be written again. | Legal requirement (EU 2019/6, art. 108(2)–(3)) | [Regulation (EU) 2019/6](https://eur-lex.europa.eu/eli/reg/2019/6/oj/eng) |
| Vaccines are veterinary medicines, so vaccinations go in the treatment register too. | Legal requirement in our reading of 2019/6 (immunological products are veterinary medicinal products); **to verify** with a vet | Same |
| Batch (lot) number of the medicine. | Common practice. **Not** in the keeper's list in art. 108 or art. 7. | Same |
| Withdrawal for off-label (cascade) use when the label gives none: meat = longest label period × 1.5, or 28 days if not authorised for food animals; milk = longest label period × 1.5, or 7 days if not authorised for milk animals; at least 1 day when the label says zero. The vet sets it; the app only stores the end date. | Legal requirement (EU 2019/6, art. 115(1)) | Same |
| Medicated or supplemented feed: feed name, animals fed, start and end dates. Feed labels and delivery notes for non-prescription medicines are filed. | Legal requirement (art. 7, points 5–7) | [Arrêté du 5 juin 2000](https://www.legifrance.gouv.fr/loda/id/LEGITEXT000005629556) |

## 3. Notification and tagging deadlines

| Point | Status | Source |
|---|---|---|
| EU: births, movements and deaths of cattle, sheep, goats and pigs are sent to the database **within 7 days of the event at most**. A member state may count births from tagging if there's no risk of confusion. | Legal requirement (EU 2021/520, art. 3(1)–(2)) | [Implementing Regulation (EU) 2021/520](https://eur-lex.europa.eu/eli/reg_impl/2021/520/oj/eng) |
| EU: cattle are tagged on the holding of birth **within 20 days of birth at most** (a bolus as second means: up to 60 days). | Legal requirement (EU 2021/520, art. 13; EU 2019/2035, art. 38) | Same; [2019/2035](https://eur-lex.europa.eu/eli/reg_del/2019/2035/oj/eng) |
| **Cattle, France:** two tags within **20 days of birth**, then the birth is notified within **7 days of tagging**, so **27 days after birth at most**. The 20-day allowance doesn't apply to herds in cattle parentage certification. | Official guidance | [PAC conditionality sheet 2021, identification](https://www1.telepac.agriculture.gouv.fr/telepac/pdf/conditionnalite/2021/technique/Conditionnalite-2021_fiche-technique_sante-animaux-4_identification.pdf) (read via search excerpt) |
| A 2024 DGAL control instruction is quoted as "birth not notified within 21 days". This contradicts the 27 days above. | **To verify** | [DGAL instruction 2024-125](https://info.agriculture.gouv.fr/boagri/instruction-2024-125/telechargement) (search excerpt) |
| **Cattle:** stillborn calves are notified too. | Official guidance, **to verify** (search excerpt) | Same |
| **Cattle:** every entry and exit (breeding, slaughter, home consumption, boarding, **death**) is notified to the EdE **within 7 days**. For a death, the date is the date of death, not the collection date. | Official guidance (cites Code rural D. 212-19) | [Yonne DDT, cattle sheet](https://www.yonne.gouv.fr/contenu/telechargement/38008/278906/file/Bovins.pdf) (search excerpt); [chambers of agriculture](https://chambres-agriculture.fr/sinformer/nos-ressources/elevage/identification) |
| **Cattle:** for a death, the passport is handed to the rendering driver at collection. | Official guidance | Yonne DDT sheet (search excerpt) |
| **Goats:** tagged within **6 months of birth**, and in any case **before leaving the holding of birth**. Births are not notified to the database; they go in the register. | Legal requirement (arrêté of 19 Dec. 2005, art. 9, 10, 19-1) | [Goat arrêté](https://legifrance.gouv.fr/loda/id/JORFTEXT000000633936/) |
| **Goats:** the holder notifies every **entry and exit within 7 days** (EDE number, number of animals, national numbers, vehicle registration, origin or destination EDE/SIREN, date), by a copy of the *document de circulation* or electronically. | Legal requirement (art. 19-1, 19-2) | Same |
| **Goats:** from 28 April to 28 May 2026 the 7 days were cut to **48 hours** because of disease risk. Back to 7 days since 28 May 2026. **The deadline can change at short notice**, so reminder rules must be data, with a source. | Legal requirement (arrêté of 30 March 2026, NOR AGRG2609001A) | [AIDA (INERIS) copy of the arrêté of 30 March 2026](https://aida.ineris.fr/reglementation/arrete-300326-modifiant-larrete-19-decembre-2005-relatif-a-lidentification-animaux) |
| **Goats:** a death is notified by the **rendering company** within 7 days of collection. The holder gives it the national numbers when asking for collection, or at collection at the latest. | Legal requirement (art. 19-1 point 6, art. 22) | [Goat arrêté](https://legifrance.gouv.fr/loda/id/JORFTEXT000000633936/) |
| **Goats:** a lost tag is replaced; a red temporary tag may be used, with the permanent replacement at the latest within the following year. | Official guidance | [Chambers of agriculture](https://chambres-agriculture.fr/sinformer/nos-ressources/elevage/identification) |

## Deadlines used by reminders

One line per rule. `days` count from the event's `occurred_at` (date only). `trigger` is what starts the clock; `done when` is what clears the reminder in the app. The app can't see the EdE or BDNI, so notification reminders are cleared by the farmer ticking "notified" (see Gaps).

| id | event type | species | trigger | days | what must be done | done when | status | source |
|---|---|---|---|---|---|---|---|---|
| `fr.cattle.tag_after_birth` | `core.birth` (live offspring) | cattle | birth date | 20 | Fit both ear tags. | `core.identification` scheme `national_id` on the calf | Legal requirement (EU) + official guidance (FR) | [EU 2021/520 art. 13](https://eur-lex.europa.eu/eli/reg_impl/2021/520/oj/eng) |
| `fr.cattle.notify_birth` | `core.birth` (incl. stillborn, to verify) | cattle | tag date (if tagged), else birth date + 20 | 7 (27 from birth at most) | Notify the birth to the EdE. | Marked as notified | Official guidance; 21 vs 27 days **to verify** | [PAC conditionality sheet 2021](https://www1.telepac.agriculture.gouv.fr/telepac/pdf/conditionnalite/2021/technique/Conditionnalite-2021_fiche-technique_sante-animaux-4_identification.pdf) |
| `fr.cattle.notify_entry` | `core.movement` direction `in` | cattle | movement date | 7 | Notify the entry to the EdE. | Marked as notified | Legal requirement (EU) + official guidance (FR) | [EU 2021/520 art. 3](https://eur-lex.europa.eu/eli/reg_impl/2021/520/oj/eng); [Yonne DDT](https://www.yonne.gouv.fr/contenu/telechargement/38008/278906/file/Bovins.pdf) |
| `fr.cattle.notify_exit` | `core.movement` direction `out`; `core.exit` (all causes) | cattle | movement or exit date | 7 | Notify the exit to the EdE. For a death, use the date of death. Movements to registered mountain pasture may get up to 14 days (local rule). | Marked as notified | Same | Same |
| `fr.goat.tag_after_birth` | `core.birth` (live offspring) | goat | birth date | 183 (6 months; compute as birth date + 6 calendar months) | Fit the official tags. Earlier if the kid leaves the farm. | `core.identification` scheme `national_id` on the kid | Legal requirement | [Goat arrêté art. 9](https://legifrance.gouv.fr/loda/id/JORFTEXT000000633936/) |
| `fr.goat.tag_before_exit` | `core.movement` out / `core.exit` (sale, slaughter) | goat | movement date | 0 (blocking warning, not a reminder) | An untagged kid must not leave the holding of birth. | Kid has a `national_id` | Legal requirement | Same |
| `fr.goat.notify_entry` | `core.movement` direction `in` | goat | movement date | 7 | Notify the entry (copy of the *document de circulation* or online). | Marked as notified | Legal requirement (was 48 h from 28 April to 28 May 2026) | [Goat arrêté art. 19-1](https://legifrance.gouv.fr/loda/id/JORFTEXT000000633936/) |
| `fr.goat.notify_exit` | `core.movement` out; `core.exit` sale or slaughter | goat | movement date | 7 | Notify the exit. | Marked as notified | Legal requirement | Same |
| `fr.goat.death_rendering` | `core.exit` cause `death` / `euthanasia` | goat | exit date | none (no deadline for the holder found) | Ask the rendering service to collect; give the national numbers; file the *bon d'enlèvement*. | Voucher number recorded | Legal requirement (art. 22; arrêté 2000 art. 6); deadline **not found, to verify** | Same; [Arrêté du 5 juin 2000](https://www.legifrance.gouv.fr/loda/id/LEGITEXT000005629556) |
| `fr.register.print_quarterly` | none (calendar) | cattle, goat | last register print | 92 (once per quarter) and after each vet visit | Print the register (PDF export) and file it with the paper register. | A register export is generated | Legal requirement | [Arrêté du 5 juin 2000 art. 10](https://www.legifrance.gouv.fr/loda/id/LEGITEXT000005629556) |
| `core.withdrawal_end` | `core.treatment` | all | `meat_withdrawal_until`, `milk_withdrawal_until` | end date stored on the event | Meat or milk may go to the food chain again from the day after the end date (to verify how the end date is counted). | Date passed | Legal requirement to respect withdrawal; reminder is common practice | [EU 2019/6](https://eur-lex.europa.eu/eli/reg/2019/6/oj/eng) |

**Exit during meat withdrawal (built in the `fr` module):** recording a `core.exit` with cause `slaughter` (firm wording) or `sale` ("tell the buyer") on or before the animal's `withdrawal.meat_until` gives a **warning**, never a block. The end date is typed by the farmer and its counting is still to verify (see open questions), so the check also fires on the end date itself. Dairy has the equivalent for milk going to the tank.

## 4. Printable register: columns and schema mapping

Art. 10 asks for **chronological order per kind of data**, so the export has three tables plus a cover page, not one row per animal only. An animal that leaves and comes back simply gets several movement rows.

Notation: `reg.` = the animal's `core.subject_registered`, `id(national_id)` = latest `core.identification` with that scheme, `party.` = the `core.party_registered` (latest `party_updated`) of the linked `party_id`, `env.` = the event envelope.

### A. Cover page (farm and health sheets, art. 4–5)

| Column | Status | Our field |
|---|---|---|
| Holding number (EDE) | Legal | `Farm.holding_number` (app settings, not an event) |
| Farm name | Legal | `Farm.name` |
| Farm address | Legal | **No field** |
| Holder's name and address | Legal | Owner's local profile name; **no address** |
| Owner if not the holder; person delegated to keep the register | Legal | **No field** |
| Species kept | Legal | Enabled species modules |
| Usual vet and *vétérinaire sanitaire* | Legal | Parties with role `vet`; **no way to mark the *vétérinaire sanitaire*** |
| Production type, housing, health body (GDS), health programmes | Legal | **No field** (free text on the cover page would do) |
| Period covered, print date, page numbers | Legal (pages numbered, art. 10) / common practice | Export parameters |

### B. Inventory (animals present at the end of the period) and C. movement journal

**B. Inventory**, one row per animal present on the chosen date:

| Column | Status | Our field |
|---|---|---|
| National ID | Legal | `id(national_id).value` |
| Electronic ID | Legal (EU 2019/2035 art. 23: type and position of the electronic identifier) | `id(eid).value`, `id(eid).carrier` (ear tag, bolus...) |
| Tag fitting date (goats) | Legal (goat art. 10) | `env.occurred_at` of the first `core.identification` with scheme `national_id` |
| Tag replacements (old number, new number, date) | Official guidance (*tableau de rebouclage*) / EU art. 23: reason for change | `identification.replaces`, `identification.reason`, `env.occurred_at` |
| Work number | Common practice | Derived (`workNumberDigits` of the `fr` module) |
| Name | Common practice | `reg.name` or `birth.offspring[].name` |
| Species | Legal | `reg.species` (born on farm: dam's species) |
| Sex | Common practice (cattle passport) | `reg.sex` / `birth.offspring[].sex` |
| Breed | Common practice (cattle passport, to verify) | `reg.breed` / `birth.offspring[].breed` |
| Birth date (goats: year is enough) | Legal | `reg.birth_date`, or `birth` event date for animals born on the farm |
| Dam's national ID | Common practice (cattle passport) | `reg.dam_id` / `birth.dam_id` → dam's `national_id` |
| First entry date and cause | Legal | See journal below |

**C. Movement journal**, one row per entry or exit, in date order:

| Column | Status | Our field |
|---|---|---|
| Date | Legal | `env.occurred_at` (date part) |
| In / out | Legal | Derived: `birth` and `movement` in = in; `exit` and `movement` out = out; `subject_registered` with `origin = purchased` = in |
| Cause | Legal (exit cause); cattle codes to verify | `birth` → birth (stillborn flagged from `offspring[].stillborn`); `movement.reason` (purchase, return, found, pasture, quarantine, show, loan, other); `exit.cause` (sale, slaughter, death, euthanasia, lost, other); `reg.origin` (`initial_inventory` rows go in a "herd at start" block, not as entries) |
| Animal(s): national ID, species, sex | Legal | Subjects of the event → inventory columns |
| Number of animals (for lots) | Legal ("animal or lot") | Count of subjects |
| Supplier or recipient: name, address | Legal (name; address for the supplier) | `party.name`, `party.address` via `movement.party_id` / `exit.party_id` |
| Origin or destination holding number | Legal "if known" | `movement.holding_number` / `exit.holding_number`, else `party.holding_number` |
| Transporter | Common practice (on the goat *document de circulation*, to verify) | `party.name` of `transporter_party_id` |
| Vehicle registration | Legal in the goat notification (art. 19-1) | **No field** |
| Document number (*document de circulation*, delivery note, health certificate) | Legal to keep the document; number is common practice | `movement.document_number`; **no field on `exit`** |
| Rendering voucher (*bon d'enlèvement*) for deaths | Legal (art. 6) | Rendering company: `exit.carcass_party_id`; **voucher number: no field** |
| Notified to EdE on | Common practice (proves the deadline was met) | **No field / event** |
| Correction marker | Our invariant (traceable corrections) | `core.correction` (show "corrected on ..., reason ...") and `core.void` (row struck through, never removed) |

### D. Treatment register, one row per treatment or vaccination, in date order

| Column | Status | Our field |
|---|---|---|
| Date of first administration (start) | Legal | `env.occurred_at` |
| End date | Legal (art. 7) | Derived: start + `duration_days` − 1 (to verify the counting with a vet) |
| Duration | Legal (EU art. 108) | `treatment.duration_days`; **no field on `vaccination`** |
| Animal(s) or group | Legal | Subjects → national IDs (or group name) |
| Product name | Legal | `treatment.product_name` / `vaccination.product_name` |
| Route | Legal (art. 7) | `treatment.route` / `vaccination.route` |
| Dose per animal (daily) | Legal (or reference to the prescription) | `dose` + `dose_unit` |
| Quantity administered (total) | Legal (EU art. 108) | `product_ref.quantity` + the shares in `product_ref.more` (when a bottle ran out) + `product_ref.unit`, else derived from dose × animals × days |
| Batch number | Common practice | `product_ref.lot_number`, and the lot of each share in `product_ref.more` (the register shows each lot with its share, "A1 (10 ml), B2 (5 ml)") |
| Supplier name and address, proof of purchase | Legal (EU art. 108), unless on a filed record | **No field** (later the `stock` module, Phase 7b; until then a filed invoice) |
| Reason / diagnosis | Common practice (diagnosis is written by the vet, art. 9) | `treatment.reason`; `vaccination.disease` |
| Administered by | Legal for some substances, common practice otherwise | `treatment.administered_by` / `vaccination.administered_by` (free text); author of the event as fallback |
| Prescribing vet: name and contact details | Legal (EU art. 108) | `prescription.prescriber_name`, contact via `prescriber_party_id` → `party.phone`, `party.address` |
| Prescription reference and date | Legal (prescriptions filed, art. 7) | `treatment.prescription_id` / `vaccination.prescription_id` → `prescription.prescription_number`, `prescription.issued_on`; photo in `attachments` |
| Meat withdrawal: end date (and days) | Legal (even if zero) | `treatment.meat_withdrawal_until` / `vaccination.meat_withdrawal_until` |
| Milk withdrawal: end date (and days) | Legal (even if zero) | `treatment.milk_withdrawal_until` / `vaccination.milk_withdrawal_until` |
| Correction marker | Our invariant | `core.correction` / `core.void` as above |

The export should also list the filed prescriptions (number, date, vet, products) as an appendix, and leave a numbered blank "vet visits and inspector visas" page for signatures (art. 9 and 13).

## Gaps (for `schema-steward`)

1. **Farm details:** farm address, holder name and address, owner if different, *vétérinaire sanitaire* (a flag or role on a vet party), production type and health body. These are settings, not events, but they must be versioned (the register shows them for a period).
2. ~~**`core.exit`:** no `document_number`~~ **Done:** `core.exit.document_number` holds the rendering voucher or delivery note, and the `fr` module warns when a death or euthanasia has none (art. 6).
3. **Vehicle registration** for goat movements (art. 19-1): no field on `movement` or `exit`.
4. **Notification to the EdE/BDNI:** no way to record "notified on ... (reference)". Needed to clear reminders and to show the deadline was met. Probably a new `fr.notification_sent` event, or a core event; to decide.
5. **`core.vaccination`:** `route`, `prescription_id` and the meat/milk withdrawal end dates **now exist** (they feed the same animal withdrawal state as a treatment, so the exit and milk warnings apply). Still no `duration_days`. The EU record asks for the withdrawal period even when it is zero, and "zero" can't be told from "not filled in" (see 6).
6. **`core.treatment`:** "withdrawal zero" cannot be told apart from "not filled in". Suggest storing the end date equal to the treatment date for zero, or an explicit flag; and make the `fr` module warn when both are missing.
7. **Supplier and proof of purchase** of medicines: no field (acceptable if invoices are filed; the `stock` module covers it later).
8. **Vet visits (art. 9):** no event type for a vet visit with observations and diagnosis. `core.note` could carry it for now; a dedicated event is a proposal for later.
9. **Late newborn birth date:** a newborn added later gets the birth entry's date (Phase 2 open question). The register records each animal's birth date, so this may matter for cattle (to verify with a farmer).
10. **Goat lots ("dérogataire" meat kids with one tag carrying only the marking code):** the app is per animal. To verify whether small farms use this.

## Open questions for a farmer or vet

- Does the DDecPP accept a register kept in an app with a quarterly printout, as art. 10 allows? Do inspectors expect a particular layout (for example the Cerfa 11240 for cattle)?
- Cattle birth notification: 27 days after birth (20 + 7) or 21 days? Are stillborn calves notified?
- What are the official cattle entry and exit codes (full list), and the goat cause codes on the *document de circulation*?
- Cattle register retention: 3 years (cattle rules) or 5 years (arrêté of 2000)? We keep everything anyway, but the printed register should say.
- Read in full: the current arrêté of 6 August 2013 on cattle identification and its annex; parts 6, 8, 9 and 10 of the annex to the goat arrêté (Bulletin officiel of 11 December 2014); Code rural D. 212-19 and following.
- Which Code rural articles list the agents who may inspect the register (art. 13 of the arrêté of 2000)?
- Which substances make "who administered" mandatory (old art. 254 II of the Code rural)?
- How is a withdrawal end date counted: is the end date the last day of withdrawal, or the first day the milk can be sold?
- Is the EdE now officially called "service des chambres" (DGAL 2025-690)? Which name should the app use?
- When a sold animal comes back (re-entry), does it appear as a new purchase in the cattle register, and does BDNI need anything special?
- Grouped To do rows (2026-11-27): when several cattle leave the same day, do farmers think of it as one *sortie* or as N? The rows count notifications (one per movement or calving) for now. Is *caprins* or *chèvres* more natural on a goat farmer's list?

## Roadmap notes (not for Phase 3)

- Sheep share the goat arrêté; a `sheep` module would reuse most of this page. Not planned.
- Sending notifications to the EdE/BDNI directly is a Phase 9 server feature.
- Medicated feed (art. 7 point 5) and feed labels (point 6) are not covered by core events; record them as a later idea, maybe in the `stock` module.
