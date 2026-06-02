# Harbor Master — Auth + Roles (Design)

**Date:** 2026-06-01
**Status:** Approved (design); implementation pending
**Builds on:** the scaffold + tenancy spine (`2026-06-01-scaffold-tenancy-spine-design.md`).

Authentication, the role model, and server-side authorization for Harbor Master.
Self-hosted sessions (no external identity provider). Email via Postmark.

---

## 0. Scope

**In scope**
- Schema: auth columns on `users`; `platform_admins`; `sessions` (scs); tenant
  `auth_tokens` (RLS) + `platform_auth_tokens`.
- Password hashing (argon2id), server-side sessions (scs + Postgres), CSRF.
- `Mailer` interface with a Postmark implementation + a dev log fallback.
- Flows: register, login, logout, `me`, email verification, **claim / set-password**
  (covers both unclaimed accounts and forgot-password), resend-verification,
  request-password-reset.
- `GetOrCreateUser(email)` service so future features (e.g. mooring rental) can mint
  **unclaimed** accounts.
- Super-admin bootstrap via raw SQL + claim; super-admin creates a tenant's first
  admin; tenant admin manages admins within their own municipality.
- Authorization middleware enforced server-side on every endpoint.
- Web UI: login, register, claim/set-password, reset, verify-email, logout, auth
  context + route guards, a minimal admin-management page.

**Out of scope (later deliverables)**
- Municipality (tenant) CRUD + branding management by super-admins → platform-console
  deliverable.
- The action *trigger* that auto-creates unclaimed accounts (mooring rental) →
  moorings deliverable; it will call `GetOrCreateUser`.
- API keys for programmatic access → public-API deliverable.
- MFA, SSO.

### Locked stack decisions

| Concern | Decision |
|---|---|
| Sessions | `alexedwards/scs/v2`, Postgres-backed store, opaque host-scoped cookie |
| Password hashing | argon2id (`alexedwards/argon2id`) |
| Email | Postmark (HTTP API) behind a `Mailer` interface; dev `LogMailer` fallback |
| CSRF | token required on unsafe methods (double-submit via session) |
| Identity realms | tenant `users` (RLS) + `platform_admins` (no RLS) |

---

## 1. Identity model

Two realms that never reference each other:

- **Tenant users** — `users` table, per-tenant, RLS. Roles: **`admin`** (harbor
  master) and **`user`** (renamed from `boater`; universal). Authenticate **only at
  their tenant host**.
- **Platform super-admins** — `platform_admins` table, **no `tenant_id`**, outside
  RLS. The only cross-tenant role. Authenticate **only at the apex** (`PLATFORM_HOST`).

Consequences:
- **Email is unique per municipality, not globally** — enforced by the existing
  `UNIQUE (tenant_id, email)`. The same email may hold independent accounts at
  different municipalities; a second account at the *same* municipality is rejected
  and the UI prompts the person to log in instead.
- A super-admin may separately register an ordinary `user` at a tenant with the same
  email; the app treats it as an unrelated tenant user. The realms share no data.

## 2. Accounts may exist without a password (claimable)

`users.password_hash` is **nullable**. A tenant `user` is created two ways:

1. **Self-registration** (form): sets a password immediately → verification email.
2. **Implicitly by an action** (e.g. mooring rental — trigger lands in the moorings
   deliverable): creates an **unclaimed** account (no password). The person may never
   set one, or **claim** it later.

This deliverable builds:
- A reusable **`GetOrCreateUser(ctx, email, displayName)`** service returning an
  existing or newly-created (unclaimed) tenant user. Future features call it.
- A **claim / set-password** flow (emailed link → set password; also sets
  `email_verified_at`). The **same token mechanism serves both claim** (no prior
  password) **and forgot-password** (replace an existing password).

## 3. Schema changes (migrations 0006–0010)

- **0006 — `users` auth columns:** add `password_hash text` (nullable),
  `email_verified_at timestamptz`, `status text not null default 'active'`
  (`active`/`deactivated`), `display_name text`. Add
  `CHECK (role in ('admin','user'))`. (Update the isolation-test fixture that
  inserts `role='boater'` → `'user'`.)
- **0007 — `platform_admins`:** `id uuid pk`, `email text not null unique`,
  `password_hash text` (nullable for claim), `display_name text`,
  `email_verified_at timestamptz`, `status text not null default 'active'
  check (status in ('active','deactivated'))`, `created_at`. **No `tenant_id`, no
  RLS** (infrastructure-like, akin to `tenants`/`tenant_domains`).
- **0008 — `sessions`** (scs `postgresstore` schema): `token text primary key`,
  `data bytea not null`, `expiry timestamptz not null`, plus an index on `expiry`.
  Infrastructure table; not RLS'd (a session must be looked up before any tenant
  context exists).
- **0009 — `auth_tokens`** (tenant realm, **RLS**): `id`, `tenant_id`, `user_id`,
  `kind text` (`email_verification` | `set_password`), `token_hash text` (we store a
  hash, never the raw token), `expires_at`, `consumed_at`, `created_at`. RLS policy
  identical to `users` (scoped by `app.current_tenant_id`). Tenant flows run inside
  `WithTenantTx` (host resolves the tenant), so RLS applies.
- **0010 — `platform_auth_tokens`** (platform realm, no RLS): `id`,
  `platform_admin_id`, `kind`, `token_hash`, `expires_at`, `consumed_at`,
  `created_at`.

`harbor_app` grants are inherited automatically (migration 0005's
`ALTER DEFAULT PRIVILEGES`). RLS tables explicitly `ENABLE`+`FORCE` + policy in their
migration.

> **Convention note:** `sessions`, `platform_admins`, and `platform_auth_tokens` are
> intentionally **not** tenant-RLS'd — they are platform/infrastructure tables that
> are accessed before or outside tenant context. Their security comes from token
> secrecy, host-scoped cookies, and explicit realm checks, not RLS. This is the same
> posture as `tenants`/`tenant_domains` in the spine. Tenant-owned `auth_tokens`
> *are* RLS'd.

## 4. Auth flows (HTTP, all under `/api/v1`)

Realm is determined by host (tenant host vs apex) — exactly like login, never from
client input.

- `POST /auth/register` *(tenant host)* — create a `user` with password (active,
  unverified), send verification email, start a session. On
  `UNIQUE (tenant_id,email)` conflict → **409** with a "log in instead" signal.
- `POST /auth/login` — tenant host authenticates `users`; apex authenticates
  `platform_admins`. Rejects deactivated accounts and null-password (unclaimed)
  accounts (with a "claim your account" hint).
- `POST /auth/logout` — destroy the session.
- `GET /auth/me` — current identity (`{ id, email, role|"super_admin", displayName,
  emailVerified }`) or 401.
- `POST /auth/verify-email` — consume an `email_verification` token, set
  `email_verified_at`.
- `POST /auth/resend-verification` — issue a fresh verification token/email.
- `POST /auth/request-password-reset` — always **200** (no account enumeration);
  if the account exists, email a `set_password` link. **Realm is host-determined**
  (exactly like login): a tenant host looks up `users` + writes `auth_tokens` for
  that tenant; the apex looks up `platform_admins` + writes `platform_auth_tokens`.
  A lookup never crosses realms.
- `POST /auth/set-password` — consume a `set_password` token, set the new hash, set
  `email_verified_at`, and **invalidate all of that user's other sessions**. Serves
  both first-time **claim** and **reset**. A token is single-use (`consumed_at`) and
  expiring, and is consumed **only in its own realm's flow** (a tenant token cannot
  be redeemed at the apex, and vice-versa).

### Account status & verification rules

- **`deactivated` accounts:** no `set_password`/verification/reset token is *issued*
  for a deactivated account, and any presented token for one is *rejected on consume*
  — closing a reactivation bypass. Login already rejects deactivated accounts.
- **Unverified email is not gated in this deliverable.** `register` starts a session
  immediately; an unverified-but-logged-in user is fully usable here. The
  verification link and the session are independent (verification is a separate
  nudge, not a login gate). Gating specific actions on `email_verified_at` arrives
  with the features that need it (e.g. applying for a mooring). `RequireAuth`/
  `RequireUser` therefore check session validity + `status`, **not** verification.

### Provisioning (no CLI)

- **First super-admin:** raw SQL `INSERT INTO platform_admins (email, status) VALUES
  (…, 'active')` (no password). Operator visits `apex/login → "set password"`,
  receives the emailed link (printed to the server log by `LogMailer` when Postmark
  isn't configured), and sets the password.
- **Super-admin creates a municipality's first admin:** `POST /admin/users`
  (super-admin, may target any tenant) creates a `users` row `role='admin'` (no
  password) and emails a claim link.
- **Tenant admin manages admins in their municipality:** `GET/POST /admin/users` and
  `POST /admin/users/{id}/deactivate` scoped to the caller's tenant (admin role).
  Same create-then-claim mechanism.

## 5. Email — Postmark behind an interface

```go
type Mailer interface {
    Send(ctx context.Context, msg Email) error // To, Subject, HTMLBody, TextBody
}
```
- **`PostmarkMailer`** — POST `https://api.postmarkapp.com/email` with header
  `X-Postmark-Server-Token`; `From` is a configured verified sender.
- **`LogMailer`** — dev fallback used when `POSTMARK_SERVER_TOKEN` is empty; logs the
  message (including verification/claim/reset links) to stdout.
- Config: `POSTMARK_SERVER_TOKEN`, `EMAIL_FROM`. Selected at startup.
- Emails: verify-email, claim/set-password, password-reset. Link hosts are built
  from the request's resolved host (tenant host or apex) so links land in the right
  realm.

## 6. Sessions, middleware & enforcement

- **scs** session manager, Postgres store, cookie: `HttpOnly`, `SameSite=Lax`,
  `Secure` in production, **no `Domain` attribute** (host-scoped → a Provincetown
  cookie is physically never sent to Gloucester).
- Session data: `realm` (`tenant`|`platform`), `subject_id`, `tenant_id` (tenant
  realm only).
- **Session/tenant binding check** (belt-and-suspenders over cookie scoping):
  middleware rejects a session whose `tenant_id` ≠ the host-resolved tenant, and
  rejects a `platform` session anywhere but the apex.
- **CSRF:** a per-session token, required via header (e.g. `X-CSRF-Token`) on unsafe
  methods (`POST/PUT/PATCH/DELETE`); exposed to the SPA (e.g. `GET /auth/csrf` or an
  embedded value). Safe methods exempt. **Applies to both realms** — super-admin
  (platform) sessions are CSRF-protected identically.
- **Authorization middleware**, applied server-side per route:
  - `RequireAuth` — a valid, non-deactivated session.
  - `RequireUser` — any authenticated tenant user (admin or user).
  - `RequireAdmin` — tenant `admin` (or super-admin acting on a tenant).
  - `RequireSuperAdmin` — platform realm only (apex).
  Authorization is never inferred from the client; the UI hiding controls is not a
  substitute.

## 7. API contract & codegen

Spec-first as always: add the `/auth/*` and `/admin/users*` paths and schemas to
`openapi/openapi.yaml`, then regenerate Go (`oapi-codegen`) and TS
(`openapi-typescript`) with no drift. New shared types flow through `packages/core`.

## 8. Web UI (themed, data-driven)

- Pages: **login**, **register**, **claim/set-password**, **request-reset**,
  **verify-email** (handles `?token=`), and **logout**.
- **`AuthProvider`** (React context) backed by `GET /auth/me`; **route guards**
  (`RequireAuth`, `RequireAdmin`) redirect unauthenticated/unauthorized users.
- Authed home shows "signed in as … (role)".
- **Minimal admin-management page** (list / add / deactivate admins) shown to admins
  and super-admins. Polished console is the later deliverable.
- All pages render under the tenant theme (branding is data).

## 9. Testing

- **Unit:** argon2id hash/verify; token issue → hash-store → consume (single-use,
  expiry); per-tenant email-uniqueness behavior.
- **Integration (real PostGIS, via the existing dual-mode harness):**
  - register → verify-email → login → `me` → logout.
  - claim an **unclaimed** account (`GetOrCreateUser` → set-password) → login.
  - password reset sets a new hash and **invalidates other sessions**.
  - **cross-tenant session rejection** (a Provincetown session presented on
    Gloucester's host is refused).
  - realm separation: super-admin only authenticates at the apex; tenant user only at
    a tenant host.
  - role enforcement: a `user` is blocked from `admin`-only routes; a deactivated
    account is blocked.
  - register conflict at the same municipality → 409.
  - **cross-realm token rejection:** a tenant `set_password` token cannot be consumed
    at the apex, and a platform token cannot be consumed at a tenant host.
  - a `set_password`/reset token is **not issued for a deactivated account** and is
    rejected on consume.

## 10. Risks / notes

- **Bootstrap email:** setting the first super-admin's password needs the emailed
  link; in dev `LogMailer` prints it. In production, Postmark must be configured
  before bootstrapping (acceptable).
- **scs store + pgx:** scs `postgresstore` uses `database/sql`; we already register
  the pgx stdlib driver for migrations, so the session store opens a `database/sql`
  handle alongside the pgx pool.
- **Role string vs enum:** keep `users.role` as text with a `CHECK`; cheap and
  legible, consistent with the project's explicit-over-clever stance.
