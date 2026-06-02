# Build context is the repo root (Railway default). Builds the SPA, embeds it into the
# Go server, and produces a distroless image with the server + migrate binaries.

# 1. Build the SPA
FROM node:22-alpine AS web
# Install pnpm via npm (NOT corepack — corepack's signature verification is broken on
# some Node builds: "Cannot find matching keyid"). Pin to match the lockfile writer.
RUN npm install -g pnpm@11
WORKDIR /app
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml ./
COPY packages/core/package.json packages/core/
COPY web/package.json web/
RUN pnpm install --frozen-lockfile
COPY openapi/ openapi/
COPY packages/ packages/
COPY web/ web/
RUN pnpm --filter @harbor/core build && pnpm --filter web build

# 2. Build the Go binaries with the SPA embedded (match go.mod's `go 1.25.0`)
FROM golang:1.25-alpine AS build
WORKDIR /src
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
# Place the built SPA where go:embed expects it (overwrites the committed placeholder).
COPY --from=web /app/web/dist/ ./internal/webui/public/
RUN CGO_ENABLED=0 go build -o /out/server  ./cmd/server
RUN CGO_ENABLED=0 go build -o /out/migrate ./cmd/migrate

# 3. Minimal runtime with both binaries
FROM gcr.io/distroless/static-debian12
COPY --from=build /out/server  /server
COPY --from=build /out/migrate /migrate
EXPOSE 8080
ENTRYPOINT ["/server"]
