---
name: farmer-interview
description: Prepare a farmer or vet interview guide from the project's open questions, and afterwards turn raw interview notes into structured findings in docs/research/. Use before talking to a farmer, smallholder or vet, or when the user pastes notes from such a conversation.
---

# Farmer / vet interview

The project's biggest unknowns are not technical. They're the open questions in the vision doc (`docs/vision.md`): how farmers track animals today, whether they'd pay and for what, and pricing.

Already decided in `docs/roadmap.md`, so don't re-ask: goats and cattle, France first. Interviews should instead check what the roadmap assumes:
- the French register rules (`docs/regulations/fr/`): mandatory fields, deadlines, and whether a farmer or vet would accept the PDF register;
- how farmers find an animal (work number, RFID stick reader model, visual tags);
- the herd inventory export they can get from BDNI/EDE, for the import;
- who records what on the farm (employees, vet), and whether they share one phone.

## Mode A: prepare a guide
1. Read the open questions in the vision doc, the roadmap and any existing `docs/research/*.md`, so you don't ask what's already answered.
2. Write `docs/research/YYYY-MM-DD-guide-<who>.md`, aiming for about 30 minutes:
   - **Context (2 min):** farm size, species, number of animals, who records things.
   - **Current practice:** "Show me how you recorded the last birth / treatment / sale." Paper, spreadsheet, other app? Where is the register kept? When do they fill it in (in the field or in the evening)?
   - **Pain:** last inspection, last thing forgotten, withdrawal periods, movement notifications, double entry into national databases.
   - **Phones in the field:** signal, gloves, tags readable or not, RFID reader?
   - **Value and price:** what would save them the most time? What do they pay for today (software, vet, co-op)? Would they pay for sync, backup, national database integration?
   - Ask about past behaviour, not hypotheses. Avoid leading questions ("Would you use an app that...?").
3. Keep the guide in the language of the interview (often French).

## Mode B: synthesise notes
Given raw notes, write `docs/research/YYYY-MM-DD-<who>.md` with:
- Profile (anonymised: no names, no holding numbers, no exact location).
- Current workflow, as observed.
- Pains, ranked, with quotes.
- Answers to each open question, plus new questions raised.
- **Implications:** MVP scope changes, event fields, export needs, pricing signal. Mark each one as strong or weak evidence.
Then suggest edits to the open questions in the vision doc, to `docs/regulations/fr/` and to `docs/roadmap.md`, but don't apply them without asking. A regulatory point from an interview is a lead to check against an official source, never a source itself.
