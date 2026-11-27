# Removed farms: retention, restore and erasure

For whoever runs a Farm Register server (the hosted service's support, or a self-hoster). Background: [ADR 0010](../adr/0010-client-sync.md), "Removing the online version".

## What happens when an owner removes a farm

1. A full owner (Settings → Online sharing and copy → Remove the online version) types the farm's name and confirms.
2. Their device fetches everything first and keeps the whole register, as a farm on that device only.
3. On the server the farm is **out of everyone's reach at once**: the API answers "not found" to its members, their devices delete their copy at their next connection (the owner's other devices keep theirs, on the device only), its invitations stop working.
4. The server **keeps it** for `FARM_REMOVED_FARM_DAYS` days (30 by default): its log, files, members and audit trail, untouched. The audit log gets a `farm.removed` entry, the server log a line `farm removed by its owner` with the farm and user ids.
5. Once that time has passed, the server **erases it** (an hourly check): everything it held for the farm, files included. The server log says `removed farm purged`. It can't be undone.

If the owner puts the same farm online again within those days, the kept copy is erased and the farm starts afresh on the server with what their device sends.

## Commands

Run them where the server runs. With Docker Compose:

```sh
docker compose -f deploy/docker-compose.yml exec server /farm-register farms removed
docker compose -f deploy/docker-compose.yml exec server /farm-register farms restore <farm id>
docker compose -f deploy/docker-compose.yml exec server /farm-register farms purge <farm id>
```

In Git Bash on Windows, prefix the command with `MSYS_NO_PATHCONV=1`, or Git Bash rewrites `/farm-register` into a Windows path.

- `farms removed` lists the farms kept: id, name, who removed it (email), when, when it will be erased, and how many entries it holds.
- `farms restore <id>` puts a farm back exactly as it was: members, access periods, invitations still valid, log and files. The audit log gets `farm.restored`.
- `farms purge <id>` erases a kept farm now, files included.

## Procedure: "I removed my farm by mistake"

1. **Check who is asking.** Only an owner of that farm can ask for it back. Ask them to write from the email address of their account. Find the farm in `farms removed`: the "removed by" address should be theirs (or another owner of the farm's: check with them).
2. **Check it is still kept.** "Erased after" must be in the future. After that, nothing can be done on the server: the owner's own device still holds the whole register (it can be put online again from there).
3. **Restore it:** `farms restore <farm id>`.
4. **Tell the owner what to do next:**
   - On the device they removed it from, the farm is still there, on the device only. Remove that copy only if it holds nothing newer (Settings → Remove from this device, which warns about unsent entries), then **Join a farm → I already belong to a farm on a server**, sign in, and open the farm: it comes back from the server.
     If they recorded things on the device after removing the farm online, don't remove the copy: write to us before anything else (the two copies need to be merged by hand from a backup).
   - Members (employees, vets) lost their copy: they open the app, **Join a farm → I already belong to a farm on a server**, and the farm is there again with their access as before.
5. **Note it** in the support log: date, farm id, who asked, what was done.

## Procedure: "Erase my farm now" (an erasure request)

1. Check who is asking, as above. An erasure is final; ask them to confirm in writing.
2. If the farm is still online, ask the owner to remove it from the app first (it shows them what their devices keep), or do both steps yourself only on a written request.
3. `farms purge <farm id>`.
4. Remind them that **server backups** taken before still contain the farm until they expire (say how long your backups are kept), and that their own devices keep their copy until they remove it.
5. Note it in the support log.

The register is a legal record the farmer must keep (in France, at least 5 years after the year of its last entry: arrêté of 5 June 2000, art. 11, see [docs/regulations/fr/register.md](../regulations/fr/register.md)). Erasing it from the server doesn't erase it from their devices; say so if they seem to expect otherwise.

## Settings

| Variable | Default | |
|---|---|---|
| `FARM_REMOVED_FARM_DAYS` | `30` | Days a removed farm is kept. `0` erases at once (no restore possible). The app tells the owner this number before they confirm. |

The privacy policy should state this retention (roadmap Phase 9, GDPR documents).
