# Self-hosting Farm Register

The server is one program with the web app built in, plus PostgreSQL. The hosted service runs the same image; nothing is held back from self-hosted farms. It runs on a small VPS or a Raspberry Pi class machine (amd64 or arm64). The image is about 30 MB.

> **Status: pre-release (roadmap Phase 5).** The server works and is tested, but the apps don't sync with it yet (Phase 6). Try it, but don't rely on it for a farm's records yet.

## Install with Docker Compose

You need Docker with Compose, and an SMTP account to send sign-in codes (your email provider, or a transactional mail service).

```sh
git clone <this repository> farm-register && cd farm-register
cp deploy/.env.example deploy/.env
# edit deploy/.env: POSTGRES_PASSWORD (openssl rand -hex 32: letters and digits only, it goes
# into a URL), FARM_PUBLIC_URL, FARM_SMTP_URL, FARM_MAIL_FROM
docker compose -f deploy/docker-compose.yml up -d --build
```

**Without building it:** released images for amd64 and arm64 are at `ghcr.io/alexi-courieux/farm-register`. Set `FARM_IMAGE=ghcr.io/alexi-courieux/farm-register:0.2` in `deploy/.env` (a version, `:0.2` for its fixes too, or `:latest`), then `docker compose -f deploy/docker-compose.yml up -d --no-build`. Building takes more than 2 GB of memory, so on a small VPS use the published image. `:edge` is a test build from the development branch: not for a farm's records.

Open `http://<server>:8080`. Check it's up: `curl http://localhost:8080/healthz`.

**The first account** to sign in becomes the server's first user (with `FARM_SIGNUP=invite`, the default, only the first account and invited people can sign up). Set `FARM_ADMIN_EMAIL` to your address so nobody else can take that first account before you. In the app, open **Settings → Server and sharing → Put this farm on a server**: the server address is filled in when you use the web app this server serves (in the Android app, type it). Sign in with the code you receive, and everything recorded so far is sent. Then invite the others from **People and access**: by email, or with a link you send yourself. They open it, sign in, and the farm downloads to their phone. Farms that stay on a device without a server keep working as before ([ADR 0010](../adr/0010-client-sync.md)). The web app served by your server always uses your server. The Android and iOS apps built from this repository suggest `https://farmregister.alexicourieux.com` by default (`VITE_SERVER_URL` in `app/.env`): people using them with your server paste the whole invitation link, which carries your server's address, or change the server under "Advanced". To build apps that suggest your server, put `VITE_SERVER_URL=https://your.server` in `app/.env.local`.

**Trying it without a mail server:** set `FARM_DEV_MAIL_LOG=true` in `deploy/.env` (it overrides `FARM_SMTP_URL`, with a warning in the log); sign-in codes then appear in `docker compose -f deploy/docker-compose.yml logs server`. Never leave it on for a real server: anyone who can read the logs can sign in as anyone.

## Settings

All settings are environment variables (in `deploy/.env` with Compose).

| Variable | Default | |
|---|---|---|
| `FARM_DATABASE_URL` | (required) | PostgreSQL URL. Set by the compose file. Add `pool_max_conns=20` (or more) to it on a busy server; the default is 4 on a small machine. |
| `FARM_PUBLIC_URL` | | The address people open, used in invitation emails. With `https://`, it also turns on [passkeys](#passkeys) for this address. |
| `FARM_ANDROID_CERT_SHA256` | | Signing-key fingerprints (`AB:CD:...`, comma-separated) of the Android app allowed to use this server's passkeys, served in `/.well-known/assetlinks.json`. Never put a debug key's fingerprint on a production server. |
| `FARM_WEBAUTHN_ORIGINS` | | Development only: more web addresses allowed to use passkeys, such as the app's dev server `http://localhost:5173` when `FARM_PUBLIC_URL` is `http://localhost:8080`. Only `https://` or `http://localhost` addresses. |
| `FARM_ADMIN_EMAIL` | | The only address that may create the first account (recommended). |
| `FARM_OPERATOR_NAME`, `FARM_CONTACT_EMAIL` | | Who runs the server and where to write, shown on the public `/privacy` (privacy policy) and `/delete-account` pages, in English and French. Required for an app in a store (Google Play asks for both addresses). `FARM_CONTACT_EMAIL` defaults to `FARM_ADMIN_EMAIL`; without either, both pages answer 404. Deletion is by email request: you answer it (`users` row, devices and memberships; farms only on the owner's request), within 30 days. Review the texts for your own hosting, backups and logs: they state 90 days of logs and the backup rotation of `deploy/backup.sh`. |
| `FARM_SIGNUP` | `invite` | `invite`: the first account and invited people only. `open`: anyone. |
| `FARM_SMTP_URL` | | `smtp://user:password@host:587` (STARTTLS, required unless the mail server is on the same machine) or `smtps://...:465`. Without it, nobody can sign in. |
| `FARM_MAIL_FROM` | | Sender address, required with `FARM_SMTP_URL`. |
| `FARM_DEV_MAIL_LOG` | `false` | Print emails to the log instead of sending them. Development only; overrides `FARM_SMTP_URL`. |
| `FARM_DEV_SMTP_NO_TLS` | `false` | Let `smtp://` send without encryption to a mail server on another machine (a mail catcher such as Mailpit in another container). Development only: it lets sign-in codes cross the network in clear. |
| `FARM_TRUST_PROXY` | `false` | Take the client address from `X-Forwarded-For` (behind a reverse proxy). |
| `FARM_RATE_LIMIT_SCALE` | `1` | Multiplies every [rate limit](#rate-limits): `2` allows twice as many requests, `0` turns them off. |
| `FARM_LOG_LEVEL` | `info` | Least important log line written: `debug`, `info`, `warn` or `error` ([logs](#logs)). |
| `FARM_LOG_FORMAT` | `json` | `json` (one object per line, for a log collector) or `text` (easier to read by eye). |
| `FARM_MAX_ATTACHMENT_MB` | `20` | Largest photo or PDF one upload may be. |
| `FARM_REMOVED_FARM_DAYS` | `30` | Days a farm removed by its owner is kept for support before it is erased ([removed farms](../operations/removed-farms.md)). `0` erases at once. |
| `FARM_LISTEN` | `:8080` | Address the server listens on, inside the container. |
| `FARM_DATA_DIR` | `/data` | Where attachments are stored (a volume in the compose file), unless they go to S3. |
| `FARM_S3_BUCKET` | | Store attachments in this S3-compatible bucket (AWS, Scaleway, OVH, MinIO, Garage...) instead of `FARM_DATA_DIR`. The server checks it can reach the bucket at start. |
| `FARM_S3_ENDPOINT` | | The service's address, e.g. `https://s3.fr-par.scw.cloud`. Required with `FARM_S3_BUCKET`. |
| `FARM_S3_REGION` | `us-east-1` | The bucket's region (`fr-par` at Scaleway, `gra` at OVH...). |
| `FARM_S3_ACCESS_KEY`, `FARM_S3_SECRET_KEY` | | The bucket's credentials. Give them read and write on that bucket only. |
| `FARM_S3_PATH_STYLE` | `false` | `true` for MinIO and most self-hosted services (the bucket goes in the path, not the host name). |

## HTTPS

Put a reverse proxy in front for HTTPS: sign-in codes and farm data must not cross the internet in clear, passkeys need it, and Android blocks plain HTTP by default.

**On a server on the internet (a VPS), use `deploy/docker-compose.prod.yml`.** It adds [Caddy](https://caddyserver.com/), which gets and renews a Let's Encrypt certificate by itself, redirects HTTP to HTTPS and passes requests to the server. It also removes the server's and the database's ports from the host, so only Caddy can reach them.

1. Point your domain's DNS (an `A` record, and `AAAA` for IPv6) at the server.
2. In `deploy/.env`, set `FARM_DOMAIN=farm.example.org`. It sets `FARM_PUBLIC_URL=https://farm.example.org` and `FARM_TRUST_PROXY=true` for you.
3. Open only ports 22, 80 and 443 in the firewall (and in your provider's firewall, if it has one).
4. Start it with both files:

```sh
docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.prod.yml up -d
```

Use both files in every later command too (`logs`, `pull`, `up`...). Check it: `curl https://farm.example.org/healthz`.

> **Docker and the firewall.** A port Docker publishes is open to the internet **even if ufw or firewalld blocks it**: Docker writes its own firewall rules. That is why the prod file publishes nothing but Caddy's 80 and 443. Don't add a `ports:` line to the server or the database on a public machine.

**Your own reverse proxy instead** (nginx, Traefik, an existing Caddy): proxy to `localhost:8080`, set `FARM_TRUST_PROXY=true` and `FARM_PUBLIC_URL=https://...`, and keep port 8080 closed to the outside (`FARM_PORT=127.0.0.1:8080` in `deploy/.env`).

## Rate limits

The server limits how fast one client can send requests, so a script guessing sign-in codes or tokens, or a flood of requests, can't wear it down. Each limit lets a burst through at once, then a steady rate; past it, the answer is `429 rate_limited` with a `Retry-After` header (seconds), and the app waits that long before syncing again on its own.

| What | Counted per | Burst, then |
|---|---|---|
| Every API request (`/v1/`) | client address | 300, then 10 a second |
| Requests with a token that matches no device | client address | 30, then 6 a minute (valid tokens from the same address are not held up) |
| Every signed-in request | account | 600, then 10 a second |
| Sign-in codes asked for | client address | 30, then 2 a minute |
| Sign-in codes asked for | email address and client address | 5, then 1 every 3 minutes |
| Sign-in codes asked for | email address | 20, then 10 an hour (however many addresses ask) |
| Sign-in codes tried (and signing out another device) | client address | 30, then 2 a minute |
| Whole-register exports and imports | account | 10, then 1 every 2 minutes |
| Photo and PDF uploads | account | 200, then 1 every 3 seconds |

These are far above what a farm does, even a whole team behind one internet box syncing a large register for the first time. An IPv6 client counts by its `/64` (the block one home or phone gets). The client address is the connection's, or with `FARM_TRUST_PROXY=true` the last `X-Forwarded-For` entry (the one your proxy added; a port after it is ignored). The counts are kept in memory: they start again when the server restarts.

**Behind a reverse proxy, set `FARM_TRUST_PROXY=true`.** Otherwise every request seems to come from the proxy, and all your users share one address's limits. Each `rate_limited` answer is logged as a warning with the `limit` that was reached and the client's `ip`. If your users hit limits in normal use, raise them all with `FARM_RATE_LIMIT_SCALE` (and please open an issue).

## Logs

The server logs to standard output (`docker compose -f deploy/docker-compose.yml logs server`), one JSON object per line. Each API request gets one `request` line:

| Field | |
|---|---|
| `request_id` | Given by the server, sent back in the `X-Request-Id` header, and carried by error lines about the same request. |
| `upstream_request_id` | With `FARM_TRUST_PROXY=true`, the `X-Request-Id` your proxy sent, to match its own log. Only meaningful if the proxy sets it (Caddy: `header_up X-Request-Id {http.request.uuid}`; nginx: `proxy_set_header X-Request-Id $request_id;`): otherwise it is whatever the client sent. |
| `method`, `route`, `status`, `duration_ms` | `route` is the endpoint's pattern (`GET /v1/farms/{farmId}`), without IDs. |
| `code` | The error code answered, if any (`forbidden`, `rate_limited`...). |
| `user_id`, `device_id`, `platform`, `farm_id` | Who asked, from which device (`android`, `ios`, `web` or `other`), about which farm they belong to: IDs only. A farm the person doesn't belong to is logged as `requested_farm_id`. |
| `accepted`, `duplicate`, `rejected`, `reasons` | On event pushes and imports: how many events went in, and why some were refused. |
| `ip` | Only on security warnings (below). |

Levels: `ERROR` for a server fault (also logged on its own with the cause, and with a stack trace for a crash), `WARN` for security events (rate limits, wrong sign-in codes, refused or ended farm access, missing permissions, asking for a farm one doesn't belong to) and for pushes with refused events, `INFO` for the rest. A signed-out device still syncing is `INFO`: it is usually a farmer's own phone. Searching the `WARN` lines shows someone guessing codes or farm IDs, or an old app version out of step with the server. Past 100 warnings from one address in 10 minutes, one line says the rest are left out, so a flood of requests can't push the earlier ones out of the log.

The log never holds request bodies, email addresses, tokens, codes or event contents (except with `FARM_DEV_MAIL_LOG`, for development). It does hold user, device and farm IDs, and client addresses on warnings, which are personal data: keep them for a limited time. The compose file caps each container's log at 5 files of 20 MB; with a log collector, set its retention (30 to 90 days is usual).

## Backups

Two things hold a farm's data: the database and the attachments (the `files` volume, or your bucket with `FARM_S3_BUCKET`). A volume on the server's disk is not a backup: losing the disk, the machine or the provider account loses it too. Keep backups **off the machine**, ideally at another provider, **encrypted** (they hold people's names and addresses and the farms' health records), and **try a restore** now and then.

### Automatic backups with `deploy/backup.sh`

The script uses [restic](https://restic.net/) (0.17 or later): encrypted on the server before it leaves, deduplicated (a nightly dump that barely changed takes almost no space), and stored in any S3-compatible bucket. Each run backs up the database (`pg_dump`) and the `files` volume, keeps 7 daily, 4 weekly and 6 monthly snapshots, and once a week checks a tenth of the stored data. With `FARM_S3_BUCKET`, attachments are already in a bucket and aren't copied: turn on versioning (or replication) for that bucket at its provider instead.

Set it up once, as root:

```sh
apt install restic          # or a release from github.com/restic/restic; then: restic version (0.17+)
mkdir -p /etc/farm-register
openssl rand -base64 32 > /etc/farm-register/restic-password && chmod 600 /etc/farm-register/restic-password
cp deploy/backup.env.example deploy/backup.env && chmod 600 deploy/backup.env
# edit deploy/backup.env: RESTIC_REPOSITORY, the bucket's keys, optionally BACKUP_PING_URL
set -a; . deploy/backup.env; set +a; restic init    # creates the encrypted repository in the bucket
deploy/backup.sh                                    # a first run by hand
```

**Copy the restic password and the bucket keys somewhere other than this server** (a password manager). Without the password nobody can read the backups, you included, and a backup whose key was on the lost server is lost with it.

Then run it every night from root's crontab (`crontab -e`):

```
15 3 * * * /opt/farm-register/deploy/backup.sh >> /var/log/farm-register-backup.log 2>&1
```

Set `BACKUP_PING_URL` to a [Healthchecks](https://healthchecks.io/) check (hosted, or self-hosted) or an Uptime Kuma push monitor: you are alerted when a night's backup fails or doesn't run, instead of finding out the day you need it.

### Restoring

On the same server, or a new one set up as in [Install](#install-with-docker-compose) with the same `deploy/.env` (`POSTGRES_PASSWORD` included) and `deploy/backup.env`, as root:

```sh
set -a; . deploy/backup.env; set +a
restic snapshots                       # what's there; "latest" below can be a snapshot ID
C="docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.prod.yml"

$C up -d                               # on a new server: creates the database, its roles and the volumes
$C stop server caddy
restic dump --tag db latest /farm_register.dump | $C exec -T db pg_restore -U farm_register -d farm_register --clean --if-exists
restic restore --tag files latest --target /   # puts the attachments back in the files volume
$C start server caddy
```

Snapshots carry the host name `farm-register`, not the machine's, so on a new server the nightly backups carry on in the same series. To try a restore without touching the live server, restore the dump into a throwaway `postgres:18-alpine` container (create the role `farm_register_app` first) and count a table's rows.

### By hand

```sh
docker compose -f deploy/docker-compose.yml exec -T db pg_dump -U farm_register -Fc farm_register > farm-register-$(date +%F).dump
docker run --rm -v farm-register_files:/data -v "$PWD":/backup alpine tar czf /backup/files-$(date +%F).tgz -C /data .
```

To restore: start the stack on an empty database, stop the server, `pg_restore -U farm_register -d farm_register --clean --if-exists` the dump, untar the files into the volume, and start the server again.

Each farm can also export its own event log (`GET /v1/farms/{id}/export.ndjson`), and the app makes full backups with attachments. Those are a farm's own copy, not a server backup.

## Upgrades

With a published image (`FARM_IMAGE` in `deploy/.env`): set it to the new version, then

```sh
docker compose -f deploy/docker-compose.yml pull server
docker compose -f deploy/docker-compose.yml up -d
```

Built from the source instead:

```sh
git pull
docker compose -f deploy/docker-compose.yml up -d --build
```

With the prod file, add `-f deploy/docker-compose.prod.yml` (and `docker compose ... pull caddy` now and then for Caddy's updates). The server migrates the database when it starts. Migrations only add tables and columns; take a backup before upgrading anyway. To run them on their own: `docker compose ... run --rm server migrate`.

## Using your own PostgreSQL

PostgreSQL 16 or later. Point `FARM_DATABASE_URL` at an empty database. The first migration creates a role, `farm_register_app`, that every farm's queries run as, so row-level security keeps each farm's data apart ([ADR 0009](../adr/0009-sync-server.md)). The database user therefore needs the `CREATEROLE` privilege, or an administrator creates that role first:

```sql
CREATE ROLE farm_register_app NOLOGIN;
GRANT farm_register_app TO <your database user>;
```

## Removing a farm from the server

A farm's owner can remove its online version (Settings → Online sharing and copy → Remove the online version, typing the farm's name). Nobody can open it online any more; the owner's devices keep the whole register, on the device only, and members' devices delete it at their next connection. The server keeps it for `FARM_REMOVED_FARM_DAYS` (30 by default), so you can restore it if the owner made a mistake, then erases everything it holds for it: the register, photos and documents, members, invitations and its audit trail. How to list, restore or erase removed farms: [docs/operations/removed-farms.md](../operations/removed-farms.md). Server backups taken before still contain it until they expire.

## What removing someone's access does, and doesn't

When a farm owner removes a member, or shuts out a device:
- the server refuses that person's (or device's) requests for the farm at once, including events they recorded offline and haven't synced yet;
- their app deletes its copy of the farm the next time it connects.

**A lost phone:** shutting the device out stops that phone's sign-in, but if the person's email is also on the phone, whoever has it could sign in again as a new device. For a lost or stolen phone, also remove the person (and invite them again on their new phone), or have them change their email password.

And **data already on a phone that never connects again can't be taken back.** Someone who keeps their phone offline keeps what was on it. That is true of any offline app, and the reason access should be given carefully, with an expiry for short visits (a vet's visit, a season's helper).

Members who lose access because their membership **expired** (rather than being removed) can still send events they recorded while they had access, for 30 days after it ended, so a vet's notes from the visit aren't lost. They can't read the farm any more.

## Personal data

The server keeps people's email addresses and names, the farm's records (which may include buyers' and sellers' names and addresses), and an audit log of access changes. The event log is a legal register and is never edited; how a person's erasure request is handled alongside it is still to be written down (roadmap Phase 9, with a legal review). Until then, an operator answers such requests by hand.

## Passkeys

People can add a passkey (fingerprint, face or PIN of their phone or computer) in the app's settings, then sign in with it instead of an emailed code. The emailed code always still works. Passkeys belong to one address: they turn on when `FARM_PUBLIC_URL` is `https://...` (or `http://localhost` for testing), and work in the web app opened at that address. Changing the address later makes existing passkeys stop working (people sign in with a code and add a new one). Adding a passkey is confirmed with an emailed code (or another passkey), and people are emailed when one is added or removed. The server keeps each passkey's public key, the name given to it and when it was last used; the person's email is stored in the passkey on their device and in their passkey manager. For the Android app, set `FARM_ANDROID_CERT_SHA256` to its signing-key fingerprint; the iOS app offers passkeys only on the hosted service. See [ADR 0015](../adr/0015-passkeys-and-oidc-sign-in.md).

## What's still to come

Single sign-on (OIDC) and a ready-made image on GitHub's registry are planned for the rest of Phase 5. See [`docs/roadmap.md`](../roadmap.md).
