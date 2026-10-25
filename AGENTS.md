# Harbor Master: start here

Harbor Master serves municipal harbor departments. Each municipality has its own domain and isolated data.
The app uses Go, PostgreSQL with PostGIS, React, TypeScript, and pnpm workspaces.

## Start each chat

1. Work from this repository root.
2. Check `git status --short --branch` and the current diff. Preserve existing work.
3. Read `dev.local/HANDOFF.md` when present. Verify its state against the checkout.
4. Read `dev.local/README.md` when using this Mac's local development setup.
5. Use a heading search to locate the relevant sections of `CLAUDE.md`.

`CLAUDE.md` is the detailed architecture and conventions reference. It is large.
Read its release workflow and non-negotiable conventions before code changes.
Read feature sections as the task requires. Avoid loading the entire file for each short task.
Specs and plans live under `docs/superpowers/`.
Read `docs/design-system/README.md` before you change UI. Update it in the same change when the look changes.

## Main code paths

- `web/src/`: React pages and features.
- `web/src/nav/`: shared navigation, including the admin bar.
- `web/src/ui/` and `web/src/lib/`: shared controls and helpers.
- `packages/core/`: generated API types and the shared client.
- `openapi/openapi.yaml`: API contract.
- `backend/internal/`: Go services and handlers.
- `backend/queries/` and `backend/migrations/`: SQL queries and schema changes.

Keep API contracts synchronized with generated Go and TypeScript code. Use sqlc for database queries.
Resolve municipalities from the domain. Keep tenant queries inside `WithTenantTx` and preserve row-level security.
Use shared controls and helpers. The server controls authorization, spatial validation, and money.
Write short, direct sentences, as specified in `CLAUDE.md`.

## Working environment

Use the internet-accessible staging instance at https://staging.harbormaster.boats for testing and review.
Do not start or use a local development environment unless the user explicitly asks.
Source files may be edited in this checkout. Validate application behavior on the staging deployment.
This is the user's standing project preference, saved October 24, 2026.

## Local setup reference (only when explicitly requested)

The optional `dev.local/` directory is ignored by Git. It contains this Mac's setup and local tools.

- Inspect services: `./dev.local/dev status`.
- Start services: `./dev.local/dev start`. Keep that terminal session open.
- Stop API and frontend: `./dev.local/dev stop`.
- Read logs: `./dev.local/dev logs`.
- Frontend tests: `./dev.local/dev test-web`.
- Backend tests: `./dev.local/dev test-api`.
- Frontend build: `./dev.local/dev build`.
- Apply migrations: `./dev.local/dev migrate`.
- Regenerate API and SQL code: `./dev.local/dev generate`.

Reuse healthy services. Do not start duplicate servers or reset the database to begin a new chat.
Open `http://gloucester.localhost:5173/admin/permits?tab=queue` for the local admin interface.
The local setup uses demo data. See `dev.local/README.md` for accounts and service details.

## Finish each short task

Run checks appropriate to the change. Inspect UI changes on live staging at relevant screen sizes.
Do not use the local application or database for validation unless the user explicitly asks.
Update `CLAUDE.md` when architecture, conventions, setup, or feature behavior changes.
Keep `dev.local/HANDOFF.md` short: current work, affected files, validation, and remaining work.
Treat the handoff as a current snapshot, not a growing transcript.
Keep changes local unless the user requests a commit, push, pull request, or deployment.
