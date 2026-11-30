# Releasing the server image

`.github/workflows/release.yml` publishes the server image (the Go server with the web app built in) to `ghcr.io/alexi-courieux/farm-register`, for amd64 and arm64. The SaaS and self-hosted farms run this same image.

## A release

1. On `master`, with everything committed and `pnpm check` and `pnpm e2e` passing locally.
2. Tag and push the tag:

   ```sh
   git tag -a v0.2.0 -m "v0.2.0"
   git push origin v0.2.0
   ```

3. The workflow runs every job of `ci.yml` (lint, typecheck, tests, build, codegen drift, the Go server with PostgreSQL, Playwright, dependency scan). If they pass, it builds the image, starts it with `deploy/docker-compose.yml` and checks `/healthz` and the web app, then builds both platforms and pushes:

   | Tag pushed | Image tags |
   |---|---|
   | `v0.2.0` | `0.2.0`, `0.2`, `latest` |
   | `v1.4.2` | `1.4.2`, `1.4`, `1`, `latest` |
   | `v0.3.0-rc.1` | `0.3.0-rc.1` only |

   The server reports the version from the tag (`0.2.0`).

A tag that fails the checks publishes nothing: fix it on `master`, delete the tag (`git push origin :v0.2.0 && git tag -d v0.2.0`) and tag again. Once an image is published, don't move its tag: use the next patch version.

## A test image (`edge`)

Actions → **Release image** → **Run workflow**, on any branch: the same checks, then `:edge` and `:sha-<commit>`. For trying a build on a server before tagging, never for a farm's records.

## Once, after the first publish

GitHub creates the package **private**. On GitHub: your profile → **Packages** → `farm-register` → **Package settings** → **Change visibility** → Public, so self-hosters can pull it without signing in. The image carries the repository's address (`org.opencontainers.image.source`), so the package shows on the repository's page.

## What's attached to each image

A provenance record (which commit, which workflow built it) and an SBOM (the list of packages inside) are stored with the image in the registry. Look at them with:

```sh
docker buildx imagetools inspect ghcr.io/alexi-courieux/farm-register:0.2.0 --format '{{ json .Provenance }}'
docker buildx imagetools inspect ghcr.io/alexi-courieux/farm-register:0.2.0 --format '{{ json .SBOM }}'
```

## Action versions

Actions are pinned to a commit (the version in a comment), so a moved tag upstream can't change what runs. To update one: `git ls-remote https://github.com/<owner>/<action> 'refs/tags/v*'`, pick the new tag's commit (the `^{}` line for an annotated tag) and replace both the commit and the comment.
