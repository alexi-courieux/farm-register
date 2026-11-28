# Running the project locally

Two ways to run Farm Register on your own computer:

- **The web app on its own** (`pnpm dev`): no server is needed. Farms live in the browser, as they do on a phone that never connects.
- **The full stack in Docker**: PostgreSQL and the Go server, which also serves the web app, plus [Mailpit](https://mailpit.axllent.org), which catches the emails, and [pgweb](https://github.com/sosedoff/pgweb) to browse the database. Use it to try sign-in, putting a farm on a server, invitations and sync.

You can run both together: the Docker stack provides the server, and `pnpm dev` gives you the app with hot reload.

Setup (Node, pnpm, tests) is covered in [CONTRIBUTING.md](../CONTRIBUTING.md#development-setup). Installing on a real server is covered in [docs/self-hosting](self-hosting/README.md).

## The full stack in Docker

You need Docker with Compose. Go is not needed: the image builds the server and the web app itself.

### 1. Settings (first time only)

```sh
cp deploy/.env.example deploy/.env
```

Edit `deploy/.env`:

- `POSTGRES_PASSWORD`: any value will do locally.
- `FARM_ADMIN_EMAIL`: set it to the address you will sign in with, or leave it empty. Only this address can create the first account.

You can leave the mail settings as they are: the development tools below replace them.

`deploy/.env` is git-ignored. Never commit it.

### 2. Build and start

```sh
docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.dev.yml up -d --build
```

`deploy/docker-compose.yml` is the stack self-hosters run. `deploy/docker-compose.dev.yml` adds the development tools on top: Mailpit, pgweb, and the server settings that send every email to it (`FARM_SMTP_URL=smtp://mailpit:1025`, `FARM_DEV_SMTP_NO_TLS=true`, links in emails pointing at `http://localhost:8080`). Leave it out and you get the self-hosted stack as it is, with the mail settings from `deploy/.env`.

The commands below all name both files. To type less, set them once per terminal: `export COMPOSE_FILE=deploy/docker-compose.yml:deploy/docker-compose.dev.yml` in Git Bash or macOS/Linux, or `$env:COMPOSE_FILE="deploy/docker-compose.yml;deploy/docker-compose.dev.yml"` in PowerShell. Then `docker compose up -d --build` is enough.

The server migrates the database when it starts.

### 3. Open it

- Web app: <http://localhost:8080>
- Emails (Mailpit): <http://localhost:8025>. Every email the server sends lands here, whatever the address, and nothing leaves your computer. It shows the HTML and plain-text versions, and an HTML check of how mail clients will render it.
- Health check: `curl http://localhost:8080/healthz`
- Server log:

  ```sh
  docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.dev.yml logs -f server
  ```

To sign in, create a farm in the app, then open **Settings → Server and sharing → Put this farm on a server**. Enter any email address, and copy the code from Mailpit.

Mailpit keeps the last 500 emails, and forgets them when its container is recreated.

- Database (pgweb): <http://localhost:8081>. Tables, rows and SQL queries, **read-only**: the event log is a legal record that is never edited (corrections are new events), so pgweb refuses `INSERT`, `UPDATE`, `DELETE` and schema changes. Change data through the app or the API. For anything else, connect a database client to port 5433 (below).

### Day-to-day commands

```sh
docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.dev.yml ps              # what is running
docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.dev.yml up -d --build   # rebuild after changing the code
docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.dev.yml down            # stop (data is kept)
docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.dev.yml down -v         # stop and ERASE the database and attachments
```

The image includes the server and the web app, so after you change either one, run `up -d --build` again.

### Ports

| What | Address | Setting in `deploy/.env` |
|---|---|---|
| Server and web app | `http://localhost:8080` | `FARM_PORT` |
| PostgreSQL | `127.0.0.1:5433` (this computer only) | `FARM_DB_PORT` |
| Mailpit | `http://localhost:8025` (this computer only) | `FARM_MAILPIT_PORT` |
| pgweb | `http://localhost:8081` (this computer only) | `FARM_PGWEB_PORT` |

To connect a database client, use user and database `farm_register`, with the password from `POSTGRES_PASSWORD`. The default port is 5433 rather than 5432, because a local PostgreSQL often holds 5432.

### Troubleshooting

- **`failed to connect to the docker API at npipe:////./pipe/dockerDesktopLinuxEngine`** (Windows): Docker Desktop isn't running. Start it and wait until `docker info` answers, then run the command again.
- **The server still runs the old code after `up -d --build`**: `docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.dev.yml ps` shows a `sha256:...` image instead of `farm-register:local`. Restart the server container on the new image with `docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.dev.yml up -d --force-recreate server`.

## The app with hot reload against the Docker server

Start the Docker stack as above, then:

```sh
pnpm dev    # http://localhost:5173
```

In the app, go to **Settings → Server and sharing** and use `http://localhost:8080` as the server address. Under "Advanced", the app suggests `VITE_SERVER_URL`. To have it suggest your local server, put `VITE_SERVER_URL=http://localhost:8080` in `app/.env.development.local`, which is git-ignored and read only by `pnpm dev`. Don't use `app/.env.local` for this: `vite build`, and so the APK, reads it too, and a phone's `localhost` is the phone itself. Don't change `app/.env`.

The server answers `/v1/` requests from any origin, so no proxy is needed.

## Automated tests against the real server

```sh
pnpm test:sync
```

This runs the app's sync engine against a real server and PostgreSQL. It needs Go and Docker. `pnpm server:check` runs the server's own tests; its database tests also need Docker.
