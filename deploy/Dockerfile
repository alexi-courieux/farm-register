# SPDX-FileCopyrightText: Farm Register contributors
# SPDX-License-Identifier: AGPL-3.0-only

# One image for the SaaS and for self-hosted farms: the Go server with the web app built in.
# Build from the repository root (multi-arch with buildx):
#   docker build -f deploy/Dockerfile -t farm-register .
#   docker buildx build -f deploy/Dockerfile --platform linux/amd64,linux/arm64 -t farm-register .

# --- The web app ---------------------------------------------------------------------
FROM --platform=$BUILDPLATFORM node:24-alpine AS web
WORKDIR /src
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY app/package.json app/
COPY packages/core/package.json packages/core/
COPY packages/module-sdk/package.json packages/module-sdk/
COPY packages/plugin-ui/package.json packages/plugin-ui/
COPY modules/cattle/package.json modules/cattle/
COPY modules/goat/package.json modules/goat/
COPY modules/fr/package.json modules/fr/
COPY modules/dairy/package.json modules/dairy/
COPY modules/stock/package.json modules/stock/
RUN pnpm install --frozen-lockfile --filter "@farm-register/app..."
COPY app app
COPY packages packages
COPY modules modules
COPY schema schema
RUN pnpm --filter @farm-register/app build

# --- The server --------------------------------------------------------------------
FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS server
ARG TARGETOS
ARG TARGETARCH
ARG VERSION=dev
WORKDIR /src/server
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server ./
COPY --from=web /src/app/dist ./internal/web/dist
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath \
      -ldflags "-s -w -X github.com/alexi-courieux/farm-register/server/internal/api.Version=$VERSION" \
      -o /out/farm-register ./cmd/farm-register

# --- Runtime: no shell, not root ----------------------------------------------------
FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=server /out/farm-register /farm-register
ENV FARM_LISTEN=:8080 \
    FARM_DATA_DIR=/data
VOLUME /data
EXPOSE 8080
USER nonroot:nonroot
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD ["/farm-register", "healthcheck"]
ENTRYPOINT ["/farm-register"]
