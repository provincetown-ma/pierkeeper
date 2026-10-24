# Harbor Master

Multi-tenant SaaS platform for municipal harbor management. Each tenant is a
municipality, served on its own domain with fully isolated data and branding. The
first module is moorings; tenancy, users, billing, and admin are reusable platform
infrastructure.

This repository currently contains the **project scaffold and the multi-tenancy
spine**, proven by a cross-tenant isolation test. See `docs/superpowers/` for the
design spec and implementation plan, and [CLAUDE.md](CLAUDE.md) for architecture and
conventions.

## Stack

- **Backend:** Go 1.23+ · chi · pgx · sqlc · golang-migrate
- **Database:** PostgreSQL 16 + PostGIS (SRID 4326)
- **Contract:** OpenAPI (spec-first) → Go types (oapi-codegen) + TS client (openapi-typescript/openapi-fetch)
- **Frontend:** React + Vite + TypeScript + React Router + Tailwind
- **Monorepo:** pnpm workspaces (`web` + `packages/core`)
- **Deploy:** Railway

## Prerequisites

- Go ≥ 1.22
- Docker (for the local database and hermetic integration tests)
- Node ≥ 20 and pnpm ≥ 8
- `sqlc` and `oapi-codegen` (for regenerating from SQL / the OpenAPI spec):
  ```bash
  brew install sqlc
  go install github.com/oapi-codegen/oapi-codegen/v2/cmd/oapi-codegen@latest
  ```

## Quick start

One command brings up the whole stack (database → migrate → seed → API + web):

```bash
./harbor start        # Ctrl-C stops the API + web; the DB keeps running
```

Optionally put it on your `PATH` so you can run `harbor start` from anywhere:

```bash
ln -sf "$PWD/harbor" /opt/homebrew/bin/harbor   # macOS/Homebrew
```

`harbor` subcommands:

| Command | Does |
|---------|------|
| `harbor start` | DB (Docker) → migrate → seed → API (:8080) + web (:5173) |
| `harbor stop` | Stop API + web (leaves the DB up for a fast restart) |
| `harbor down` | Stop API + web **and** the database container |
| `harbor reset` | Destroy the DB volume, recreate from scratch, then start |
| `harbor logs` | Tail the API + web logs |
| `harbor status` | Show what's running |

### Manual steps (equivalent to `harbor start`)

```bash
# 1. Database (PostGIS) + schema + demo tenants
make db-up
export DATABASE_URL='postgres://postgres:postgres@localhost:5544/harbor?sslmode=disable'
make migrate
make seed        # seeds provincetown.localhost and gloucester.localhost

# 2. Backend API (connects as the non-superuser app role)
export APP_DATABASE_URL='postgres://harbor_app:harbor_app_dev_pw@localhost:5544/harbor?sslmode=disable'
export PLATFORM_HOST='harbor.app'
export ALLOWED_ORIGINS='http://provincetown.localhost:5173,http://gloucester.localhost:5173'
make dev-api     # http://localhost:8080

# 3. Web app
pnpm install
make dev-web      # http://localhost:5173
```

Then open the two demo tenants — same code, different data and branding:

- http://provincetown.localhost:5173 (blue)
- http://gloucester.localhost:5173 (green)

`*.localhost` hostnames resolve to 127.0.0.1 automatically in modern browsers — no
`/etc/hosts` edits needed.

## Accounts & auth

- **One global identity per email.** A person signs in once with a single credential that
  works at any host; at the apex they get a **municipality chooser** (a sole destination is
  seamless), and their profile/vessels/insurance are visible to each municipality they use.
  `users` is a per-municipality **membership** linking a global `identities` row to a tenant
  with a role (`admin`/`user`). Cross-host sign-in uses a one-time handoff token.
- **Insurance certificate reading** in the policy form needs `ANTHROPIC_API_KEY` (a service account key from the Claude Console). Without it the form has no picker.
- **Email** (verification, claim, password reset) is sent via **Postmark** when
  `POSTMARK_API_TOKEN` is set; otherwise links are printed to the server log
  (`harbor logs`) so dev works without a provider. Applicant notices carry **open/click
  tracking** so the harbormaster can audit delivery (a dispute trail); Postmark posts events
  to `POST /api/v1/webhooks/postmark`, guarded by `POSTMARK_WEBHOOK_SECRET` (prod only).
- **Online payments (Stripe Connect)** use Accounts v2 for connected-account creation,
  capability state and requirements; embedded Account Sessions handle bank setup.
  Invoice payments use Checkout Sessions with the Payment Element (`ui_mode=elements`),
  so checkout and onboarding stay inside Harbor Master. Stripe authentication may use a popup.
  The SDK is stripe-go v86.4.2 / API `2026-08-26.dahlia`. They are enabled by
  `STRIPE_PUBLISHABLE_KEY` (the same platform and test/live mode as the secret key),
  `STRIPE_SECRET_KEY` (an `sk_` or restricted `rk_` key with Accounts v2 read/write,
  Account Sessions write, Checkout Sessions read/write, and Refunds write),
  `STRIPE_WEBHOOK_SECRET` (the connected-account v1 payment/refund destination at
  `POST /api/v1/webhooks/stripe`), and `STRIPE_V2_WEBHOOK_SECRET` (the Accounts v2 thin
  event destination at `POST /api/v1/webhooks/stripe-v2`). Leave either API key unset in dev
  and the Finances page reports payments as not configured — offline flows still work.
  For local payment-event testing use the sandbox key plus the Stripe CLI:
  `stripe listen --forward-connect-to localhost:8080/api/v1/webhooks/stripe --forward-to localhost:8080/api/v1/webhooks/stripe`
  (the CLI prints the v1 `whsec_…`). In Stripe, the v1 destination listens on
  **Connected accounts** for `checkout.session.completed`, `checkout.session.expired`,
  `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`,
  `refund.created`, `refund.updated`, `refund.failed`, and `charge.refunded`; the separate v2 destination uses
  **Your account**, thin payloads, and the account capability/requirements events listed
  in `docs/prod-launch-checklist.md`.
- **Invoices** are generated automatically whenever fees arise (grant, renewal, waitlist)
  and emailed with a "View invoice" link; the harbormaster can also create ad-hoc
  invoices, resend, void, or record offline payments from the console's Payments tab.
  On staging, invoice emails land in the service logs (LogMailer), not inboxes.
- **First super-admin** is a global identity flagged `is_platform_admin`, created directly
  in the DB, then claims a password at the apex:
  ```sql
  INSERT INTO identities (email, is_platform_admin, status)
  VALUES ('you@example.com', true, 'active');
  ```
  Then open `http://harbor.app/reset` (or your apex host), request a link, and set a
  password — grab the link from `harbor logs` in dev. A super-admin then creates each
  municipality's first admin, who manages their own admins from the "Manage admins" page.

## Harbor map

The tenant root (e.g. `http://provincetown.localhost:5173`) is a full-bleed
interactive map of the town's waters — boundary, restricted areas, moorings
(occupied/available per the tenant's ownership-visibility policy), and claim zones.
It's public, so visitors see the harbor before signing up.

Harbor masters define their harbor at `/admin/harbor` (admin only): draw the boundary,
restricted areas, claim boxes, and moorings on the map or by lat/long. Changes show up
on the public map on reload. The seeded demo towns (Provincetown, Gloucester) come with
real-ish geometry.

## Applying for a mooring

On the harbor map, **Get a mooring** starts an application: click open water to propose
a new spot (validated live against the harbor rules), click an available mooring to
claim it, or click a pre-approved zone. Visitors can apply with just an email — an
account is created on the fly and they get a link to set a password and track it.
Harbor masters review the queue at `/admin/applications` (approve → assign); an
assigned application puts a mooring on the map owned by the applicant.

## My vessels

Any logged-in tenant user manages their boats at **`/account/vessels`** (linked from the
harbor map overlay). Pick a vessel **type** (kayak, powerboat, sailboat, …) and a smart
form shows exactly the right fields, expanding further when you flag the vessel
**commercial** (e.g. requiring commercial-use details + insurance). Insurance policies are
reusable account records — enter a fleet's business policy once and link it from many
vessels. Each municipality gets its own seeded vessel types automatically.

## Testing

```bash
cd backend && go test ./... -timeout 300s
```

Integration tests run against real PostgreSQL+PostGIS via testcontainers (Docker
required). If Docker is unavailable, point them at an external server:

```bash
HARBOR_TEST_DATABASE_URL='postgres://user@localhost:5432/postgres?sslmode=disable' \
  go test ./... -timeout 300s
```

The cross-tenant isolation test (`backend/internal/db/isolation_test.go`) is the
gate: it proves Row-Level Security prevents any cross-tenant read or write even when
a query forgets to scope by tenant.

## Regenerating from the contract

The OpenAPI spec (`openapi/openapi.yaml`) is the source of truth. After editing it:

```bash
make generate    # regenerates Go server types + the TS client/types
```

## Project layout

See [CLAUDE.md](CLAUDE.md).
