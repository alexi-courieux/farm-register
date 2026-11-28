# 0013. Offer the online save at farm creation

- Status: Accepted
- Date: 2026-11-28

## Context
ADR 0010 keeps connecting optional: a farm starts on the device, free and offline, and goes on a server only when its owner chooses "Put the farm online" in the settings. That button is hard to find, so few farms reach the SaaS. The maintainer wants new farms online quickly and easily, without breaking what ADR 0010 promised. A farm must still be able to live only on the phone, and recording must never wait on the network (invariant 3). Self-hosting must not get a weaker version (invariant 5). Pricing is not decided yet (roadmap Phase 9).

## Decision
**Right after a farm is set up on the device, the app offers to save it online. Online is the main action, and "Keep it on this phone only" is one plain tap.** This amends ADR 0010's setup decision. The farm is created on the device first, as before, so nothing waits on the server.

- **When it is offered:** a server is known (the one the web app came from, else `VITE_SERVER_URL`, else the last one used on the device), the device is online, and the server's `/v1/info` says `signup: "open"`, or the person already has an account there. The question is asked while the form is being filled in, with a 3-second limit, so pressing "Start" never waits for it. A server with `FARM_SIGNUP=invite` (the self-host default) never shows a sign-up that can't be finished. The SaaS runs `open`, so no new flag is needed.
- **Only for a farm set up on this device by its owner.** Joining a farm or restoring a backup never shows it.
- **The screen** gives three benefits, all true: the register is safe if the phone is lost, several phones and the vet can share it, and it still works offline. It makes no price promise (the self-hosted server is free; SaaS pricing comes in Phase 9). The sign-in is the same emailed code as in the settings. A successful sign-in runs the same `connectFarm` as the settings.
- **One reminder, at most.** After "keep it on this phone" (or when going online wasn't possible at setup), a card on the home page says "Your register is only on this phone". It appears once the farm has 10 animals or is 14 days old, if going online is possible then. "Don't remind me", or a second "keep it on this phone", ends it for that farm. The card's "Save online" opens the same screen again. Settings always keeps "Put the farm online".
- **Then the farm's home page.** After the step (or straight after setup when there is no step), a farm just set up, joined or restored opens on its home page, not on Settings where "Add a farm" was chosen.
- **Where it is kept:** `online_offer` on the farm's entry in the device record (`pending | skipped | dismissed | done`, the setup date). It is a preference of this device, not a register fact, so it is never an event and never in a backup.

## Options considered
- **Ask for the account before creating the farm (a sign-up wall):** more accounts on paper, but people would leave before seeing any value. The farm would also need the network to start, which ADR 0010 rejected.
- **Pre-tick "save online" in the form and go online on submit:** setup would wait on the network. A silent opt-out also comes close to an EU dark pattern (UCPD), which is risky for a product whose customers must trust it with a legal record.
- **Repeated nags until they accept:** this costs trust. One reminder, timed for when the register is worth losing, is enough.
- **A SaaS-only flag for the screen:** not needed. The server's own sign-up setting already tells the app whether an account can be made.

## Consequences
- New farms meet the online option at the moment it matters most, and offline-first and self-hosting keep working as before.
- The device record gains `online_offer` per farm. Older records without it show neither the step nor the reminder.
- Each setup sends one more request to the default server (`/v1/info`). That server is the SaaS by default, or the one the app came from. The request carries no personal data (no token, no farm id). For a farm kept on the phone it is sent again only once the reminder is due.
- When pricing arrives (Phase 9), the screen's wording must be reviewed together with the terms.
