# Build context is the repo root (Railway default). Builds the SPA, embeds it into the
# Go server, and produces a distroless image with the server + migrate binaries.

# 1. Build the SPA
FROM node:26-alpine AS web
# Install pnpm via npm (NOT corepack — corepack's signature verification is broken on
# some Node builds: "Cannot find matching keyid"). Pin to match the lockfile writer.
RUN npm install -g pnpm@11
WORKDIR /app
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/core/package.json packages/core/
COPY web/package.json web/
# Every workspace package must be present for a frozen install (the smoke tests are not built).
COPY e2e/package.json e2e/
COPY tools/codegen/package.json tools/codegen/
# Railway keeps cache mounts between builds of this service (id = s/<service id>-<path>;
# https://docs.railway.com/builds/dockerfiles#cache-mounts). The id is the `web` service, which is
# the same in every environment. Outside Railway the id is only a name, so a local build works too.
RUN --mount=type=cache,id=s/625b52e1-de12-48fd-9ce0-ef5060dab2c3-/pnpm/store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir /pnpm/store
COPY openapi/ openapi/
COPY packages/ packages/
COPY web/ web/
# Railway passes the commit as a build argument; the browser error reports carry it as
# their release (web/src/lib/errorReporter.ts). Empty outside Railway → "dev".
ARG RAILWAY_GIT_COMMIT_SHA=""
ENV VITE_RELEASE=$RAILWAY_GIT_COMMIT_SHA
# Only the bundle: CI already type-checked this commit (`tsc` in the web job, and `pnpm --filter
# web build`), and Railway deploys a commit only after CI passes. @harbor/core's "build" is a type
# check only (noEmit); the web app imports its source.
RUN pnpm --filter web exec vite build

# 2. Build the Go binaries with the SPA embedded
# Go 1.27 (the go.mod toolchain is go1.27.3; keep this tag on the same minor version).
FROM golang:1.27-alpine AS build
WORKDIR /src
ENV CGO_ENABLED=0
COPY backend/go.mod backend/go.sum ./
RUN --mount=type=cache,id=s/625b52e1-de12-48fd-9ce0-ef5060dab2c3-/go/pkg/mod,target=/go/pkg/mod \
    go mod download
COPY backend/ ./
# Compile everything once BEFORE the SPA arrives. This step does not need the web stage, so
# BuildKit runs it at the same time as the SPA build. The Go build cache is a cache mount, so a
# build after a small change recompiles only the changed packages (a cold compile took 3 min).
RUN --mount=type=cache,id=s/625b52e1-de12-48fd-9ce0-ef5060dab2c3-/go/pkg/mod,target=/go/pkg/mod \
    --mount=type=cache,id=s/625b52e1-de12-48fd-9ce0-ef5060dab2c3-/root/.cache/go-build,target=/root/.cache/go-build \
    go build ./cmd/server ./cmd/migrate
# Place the built SPA where go:embed expects it (overwrites the committed placeholder).
COPY --from=web /app/web/dist/ ./internal/webui/public/
# Now only internal/webui (the embedded files) and the two main packages change: seconds.
RUN --mount=type=cache,id=s/625b52e1-de12-48fd-9ce0-ef5060dab2c3-/go/pkg/mod,target=/go/pkg/mod \
    --mount=type=cache,id=s/625b52e1-de12-48fd-9ce0-ef5060dab2c3-/root/.cache/go-build,target=/root/.cache/go-build \
    go build -o /out/server ./cmd/server && go build -o /out/migrate ./cmd/migrate

# 3. Runtime with both binaries + the GDAL CLI.
# NOTE: this is debian:12-slim, NOT distroless-static. The async sonar-ingest worker shells out
# to the GDAL CLI (gdalinfo / gdal_translate) to read the large mosaic in constant-memory windows,
# so the runtime image needs the GDAL binaries on PATH. ca-certificates replaces the CA bundle
# distroless used to provide (for the Postmark / S3 HTTPS calls). The Go binaries are static
# (CGO_ENABLED=0), so nothing else is required.
# postgresql-client-16 (pg_dump + psql) comes from the PGDG repository: /migrate copies
# staging's database into a Railway PR environment (internal/previewdb), and staging runs
# PostgreSQL 16. Debian 13's own client is 17; pg_dump 17 can dump a 16 server, but the 16
# client matches the server exactly.
# gdal-bin is installed BEFORE the PGDG repository is added: PGDG carries a newer GDAL, and the
# raster ingest is tested against Debian's.
FROM debian:13-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends gdal-bin ca-certificates curl gnupg \
    && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc | gpg --dearmor -o /usr/share/keyrings/pgdg.gpg \
    && echo "deb [signed-by=/usr/share/keyrings/pgdg.gpg] http://apt.postgresql.org/pub/repos/apt trixie-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
    && apt-get update \
    && apt-get install -y --no-install-recommends postgresql-client-16 \
    && apt-get purge -y --auto-remove curl gnupg \
    && rm -rf /var/lib/apt/lists/*
# Call the version 16 programs directly, not through Debian's pg_wrapper.
ENV PATH="/usr/lib/postgresql/16/bin:${PATH}"
COPY --from=build /out/server  /server
COPY --from=build /out/migrate /migrate
EXPOSE 8080
ENTRYPOINT ["/server"]
