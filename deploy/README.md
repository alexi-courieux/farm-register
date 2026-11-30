# deploy/

Self-hosting files: the image (`Dockerfile`: the Go server with the web app built in), `docker-compose.yml` (server + PostgreSQL) and `.env.example` (settings). The hosted service runs the same image.

On a server on the internet, add `docker-compose.prod.yml` on top: Caddy in front for HTTPS (`Caddyfile`), and no port open except 80 and 443. `backup.sh` (run by the host's cron, settings in `backup.env`, from `backup.env.example`) sends encrypted backups to an S3-compatible bucket with restic.

`docker-compose.dev.yml` adds tools for local development on top (Mailpit, which catches every email, and pgweb, a read-only database browser): see [`docs/development.md`](../docs/development.md). Never use it on a real server.

Released images (amd64, arm64) are published to `ghcr.io/alexi-courieux/farm-register` by `.github/workflows/release.yml` ([`docs/releasing.md`](../docs/releasing.md)).

How to install, back up and upgrade: [`docs/self-hosting/`](../docs/self-hosting/README.md).
