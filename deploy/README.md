# deploy/

Self-hosting files: the image (`Dockerfile`: the Go server with the web app built in), `docker-compose.yml` (server + PostgreSQL) and `.env.example` (settings). The hosted service runs the same image.

`docker-compose.dev.yml` adds tools for local development on top (Mailpit, which catches every email, and pgweb, a read-only database browser): see [`docs/development.md`](../docs/development.md). Never use it on a real server.

How to install, back up and upgrade: [`docs/self-hosting/`](../docs/self-hosting/README.md).
