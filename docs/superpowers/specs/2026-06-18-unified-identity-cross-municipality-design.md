# Unified cross-municipality identity — design

**Date:** 2026-06-18
**Status:** Design (approved in brainstorming; pending spec review)

## Problem

Today each municipality account is fully independent: the same email at Provincetown
and at Gloucester are two separate `users` rows, each with its **own** password, profile,
vessels, and insurance. There is no shared identity. Super-admins live in a separate
`platform_admins` table and authenticate only at the apex.

We want:

1. A non-super-admin who logs in **at the apex** (`harbormaster.boats`) but only has a
   tenant account is taken to their proper account — seamlessly when there's exactly one
   destination, or via a chooser when there are several.
2. A super-admin who logs in at the apex gets the **super-admin dashboard as an option**
   in that chooser, alongside any municipality memberships the same person has.
3. When an existing person becomes active at a **new** municipality, all their existing
   information (profile, vessels, insurance) is **already available** there without
   re-entry — and **without being copied**: it remains one record, made *visible* to the
   new municipality through use.

## Decisions (from brainstorming)

- **Unified global identity.** One global account record owns the credential; per-tenant
  `users` rows become memberships linking to it.
- **Globally shared (live), single record, never copied.** Profile / vessels / insurance
  are owned by the identity and exist as one row each. Using a vessel/policy in an
  application at a municipality creates a *usage link* that makes it **visible** to that
  HM — it is not duplicated. Editing the one record is seen by every municipality where
  it's visible.
- **HM visibility = "only what's used at their municipality."** An HM sees a person's
  vessel/policy/profile only once it's been used (referenced by an application/permit) at
  *their* tenant. The global set is otherwise private to the person.
- **Super-admin folded into the identity** as an `is_platform_admin` capability flag;
  `platform_admins` migrates onto `identities` and is dropped.
- **Membership is implicit.** No standalone "join" action: the first time a person applies
  / acts at a new municipality, the membership is created. A tenant-host login therefore
  authenticates the **global** credential and succeeds even with no membership yet (a
  known, role-less visitor who can browse/apply).
- **Migration collapses by email; most-recent password wins.** No forced reset (current
  real data is effectively one municipality; conflicts are rare).
- **One combined spec** for identity + login routing + globally-shared data.

## Architecture (Approach A)

A new non-RLS `identities` table holds the credential, the super-admin flag, and the
global profile. `users` is repurposed into a pure membership. `vessels` and
`insurance_policies` become global (identity-owned, no `tenant_id`, no RLS); HM visibility
is derived from usage rather than a `tenant_id` column. Sessions carry `identity_id`; the
principal is "identity + the membership resolved for the current host." Cookies remain
strictly host-scoped; cross-host movement is an explicit, single-use token handoff.

### 1. Data model

**New `identities`** (global, no RLS — like the former `platform_admins`):

| column | type | notes |
|---|---|---|
| `id` | uuid PK | |
| `email` | text NOT NULL UNIQUE | lowercased; the one global credential key |
| `password_hash` | text | nullable → "unclaimed" (argon2id, convention #16) |
| `email_verified_at` | timestamptz | |
| `display_name` | text | |
| `status` | text | `active` / `deactivated` |
| `is_platform_admin` | boolean NOT NULL DEFAULT false | folds super-admin |
| `profile_values` | jsonb NOT NULL DEFAULT '{}' | global applicant-profile answers, keyed by `field_key` |
| `created_at` | timestamptz | |

**`users` → membership** (stays tenant-scoped + RLS forced):

- keeps `id, tenant_id, role, status, created_at`
- **adds** `identity_id uuid NOT NULL REFERENCES identities(id)`
- **drops** `password_hash, email_verified_at, display_name, profile_values` (now on the identity)
- keeps `email`, **denormalized** + synced from the identity (the natural key the
  apply/owner flows already use; avoids a cross-table join under RLS everywhere)
- `UNIQUE(tenant_id, identity_id)` (one membership per person per municipality);
  existing `UNIQUE(tenant_id, email)` stays as a backstop

**`vessels` → global** (no RLS):

- **adds** `identity_id` (owner), `vessel_type_name` + `vessel_type_slug` (denormalized so
  any HM can display the type without a cross-tenant catalog read)
- keeps `vessel_type_id` (origin type, used for the person's edit/smart-form schema rendering)
- **drops** `tenant_id`; replaces `user_id` with `identity_id`
- field_values remain keyed by `field_key`, validated against the origin type's schema

**Editing a vessel across hosts (origin-type schema read).** `vessel_type_fields` stays
tenant-scoped + RLS, but a global vessel can be edited by its owner from *any* host. So the
owner's edit/validate path must read the **origin type's** schema regardless of the current
host: the vessel knows its `vessel_type_id` → origin tenant, and the read runs under
`WithTenantTx(originTenant)` authorized by "the caller owns this vessel." Display elsewhere
needs no catalog read (the denormalized `vessel_type_name`/`vessel_type_slug` cover it); only
the owner's own edit/validate resolves the origin schema. The plan must specify this
origin-tenant schema read so "global vessel, tenant-scoped schema" doesn't trip
implementation.

**`insurance_policies` → global** (no RLS): **drops** `tenant_id`, replaces `user_id`
with `identity_id`.

**`platform_admins`**: rows migrate onto `identities`; table dropped after backfill.

**Profile nuance:** the *schema* (which fields exist) stays per-tenant and HM-configurable;
the *values* are global on the identity keyed by `field_key`. Built-in fields
(name/address/phone) are shared across all; a tenant's custom field the person hasn't
answered renders empty until filled.

**Snapshots preserved:** applications already snapshot a few vessel facts
(`vessel_loa_ft`, name, draft) at submit for placement math + audit. Those frozen
snapshots stay (point-in-time "what was applied for") while the **live vessel record** is
the single shared source the person edits. An HM sees both.

### 2. Auth & principal model

**Session contents:** always carries `identity_id`. Capabilities depend on context:

- **Tenant host:** principal = `identity + the membership for (identity_id, this tenant)`.
  The membership supplies `role` (`admin`/`user`). **No membership** = authenticated but
  role-less (can browse/apply; member/admin routes 403; applying creates the membership).
- **Apex:** principal = `identity`, plus platform-super-admin powers iff `is_platform_admin`.

**`LoadIdentity` / `resolvePrincipal` rework:**

- Resolve host → tenant (unchanged).
- Load `identity_id` from the session.
- **Tenant host:** look up the membership for `(identity, tenant)`. Found → tenant
  principal with that role; not found → identity-only (role-less). The old check
  "session.tenant_id == resolved tenant" is **replaced** by "resolve the membership for
  *this* host." The same session is valid on any host but only grants the role held there;
  RLS + per-host membership lookup prevent any data leak.
- **Apex:** identity principal; `RequireSuperAdmin` checks `is_platform_admin`.

**Guards keep names/signatures; internals change:** `RequireAuth` = valid identity session;
`RequireAdmin` = tenant membership `role=admin` (or super-admin); `RequireSuperAdmin` =
`is_platform_admin`.

**Cookies unchanged** — still host-scoped `harbor_session`; each host mints its own. We do
**not** widen cookie scope. Cross-host movement is only via the §3 handoff.

**Consequence:** a valid credential authenticates at *any* host, so logging in at a
municipality where you have no membership **succeeds** (known visitor) rather than failing
"invalid login." This is what makes implicit-join-on-apply work.

### 3. Login, apex chooser & cross-host handoff

**Login (`POST /auth/login`, any host):** always authenticates the **global identity**
(look up `identities` by email, verify `password_hash`). No host-branch on which table.
On success, establishes a host-scoped session carrying `identity_id`.

**After login, by host:**

- **Tenant host:** session set; land in that municipality's app (role from membership or none).
- **Apex:** frontend calls **`GET /auth/memberships`** →
  `{ identity: {displayName,email}, municipalities: [{tenantId,name,slug,host,role}], isSuperAdmin }`.

**Chooser logic = count total destinations** (`memberships + 1 if super-admin`):

- **0** → friendly empty state listing known municipalities, each linking to its host to
  visit & apply (applying creates the membership). The list source is the public
  `tenants`/`tenant_domains` directory (non-RLS, read at the apex) — exposed via a small
  public "known municipalities" read; only name + primary host, no tenant-internal data.
- **exactly 1** → **seamless auto-handoff**: the apex immediately mints a token and 302s to
  that destination (subdomain, or the dashboard if the one destination is super-admin).
  The user never sees a chooser — looks like a plain login.
- **2+** → a card per municipality ("Go to {name}") + a **Super-admin dashboard** card
  when super-admin.

**Choosing a municipality → cross-host handoff** (cookies are host-scoped; the apex cannot
set a subdomain cookie):

1. Web calls **`POST /auth/handoff {tenantId}`** at the apex. Server verifies the apex
   session's identity **has a membership** at that tenant, then mints a **one-time handoff
   token**: random opaque string, **stored server-side hashed** (convention #16), bound to
   `identity_id` + `tenant_id`, single-use, short TTL (~60s). Returns target `host` + token.
2. Browser navigates to **`GET /auth/accept?token=…`** on the *target* host. The handler
   looks the token up by hash, checks unexpired/unused/`tenant_id == this host's tenant`,
   marks it used, **mints a fresh host-scoped session** carrying `identity_id`, and 302s to
   that municipality's home.
3. Token is consumed (single-use) so it can't be replayed.

**Choosing the super-admin dashboard** (apex-local, no handoff): client navigates to
`/admin/municipalities`; `RequireSuperAdmin` authorizes via `is_platform_admin` on the apex
session. **No separate "upgrade" endpoint** (decision D).

**Handoff token storage:** a small non-RLS `auth_handoff_tokens` table (`token_hash`,
`identity_id`, `tenant_id`, `expires_at`, `used_at`) — cross-tenant by nature (created at
apex, consumed at a tenant host), living outside RLS like sessions/`platform_admins` did.

**Security:** token is single-use, short-TTL, hashed at rest, tenant-bound, and only mints
a session for an identity that already holds a membership there; it never carries the
password or a reusable credential. `/auth/accept` is a top-level GET consuming a one-time
token (no cookie/CSRF needed); `/auth/handoff` POST uses the apex session's CSRF.

### 4. Globally-shared data & HM usage-based visibility

**Ownership:** `vessels`, `insurance_policies`, and `identities.profile_values` are owned
by the identity — no `tenant_id`, no RLS. The person manages them once; the same records
appear regardless of which host they're on.

**HM visibility = usage links.** An HM at tenant T sees exactly what's been *used* at T:

- `permit_applications.vessel_id` (and a permit's vessel via its application) **is** the
  usage link for vessels; an insurance policy is reached *through* the vessel applied with.
- The applicant's **profile** is visible to T's HM because they're an applicant at T.

**Reworked HM read surfaces** (today: `WHERE tenant_id = T`):

- `GET /admin/vessels` → distinct vessels referenced by applications/permits at T (join
  through `permit_applications`/`permits`), not "all vessels with `tenant_id=T`."
- `GET /admin/users/{id}/vessels` + `/insurance` → scoped to "used at T" for that person.
- `GET /admin/users/{id}/profile` → the person's global `profile_values`, rendered against
  T's profile schema.
- Boater self reads (`/vessels/mine`, `/insurance-policies/mine`, `/me/profile`) → the
  person's full global set.

**Isolation invariant (replaces RLS for these tables):** "an HM only ever reaches a global
row via a usage link rooted at their tenant," enforced by RLS on the tenant-scoped
`permit_applications`/`permits` the joins start from. New tests assert a T-admin cannot read
a vessel/policy used only at another tenant. The cross-tenant isolation test stays green for
everything still tenant-scoped (memberships, applications, permits, moorings, …).

> **Load-bearing risk.** This moves a hard DB-enforced boundary (RLS, with a `WHERE
> tenant_id` backstop) to **application-query discipline** — there is no longer any
> `tenant_id` backstop on `vessels`/`insurance_policies`. Every HM-facing read of a global
> row MUST start from a usage join rooted at a tenant-scoped table; no query may select a
> global vessel/policy by id alone for an HM. The plan treats the §7 usage-link isolation
> tests as a **hard gate equal in weight to the existing cross-tenant isolation test**.

**Writes:** vessel/insurance/profile writes are always the owning identity on their own
data (self-service). The existing HM "edit a user's profile" write now writes the global
`profile_values`; HM vessel/insurance reads stay read-only (as today).

### 5. Migration (ordered series starting at 0044)

Each migration reversible in *shape*:

1. **Create `identities` + `auth_handoff_tokens`** (non-RLS).
2. **Backfill `identities`** by collapsing on lowercased email across `users` +
   `platform_admins`:
   - `password_hash`, `email_verified_at`, `display_name` ← most-recent source by
     `created_at` (credential + verification migrate as a unit).
   - `is_platform_admin` ← true if any `platform_admin` has the email.
   - `profile_values` ← merge across the person's `users` rows, most-recent wins per key.
   - `status` ← `active` if active anywhere (membership-level deactivation stays on `users`).
3. **`users` → membership:** add `identity_id` (backfill by email→identity, then NOT NULL),
   add `UNIQUE(tenant_id, identity_id)`, drop credential/profile columns, keep `email`
   denormalized.
4. **`vessels` global:** add `identity_id` (backfill via old `user_id`'s identity), add
   denormalized `vessel_type_name`/`vessel_type_slug` (backfill from `vessel_types`), keep
   `vessel_type_id`, drop `tenant_id`, `user_id`→`identity_id`, drop RLS.
5. **`insurance_policies` global:** add `identity_id` (backfill), drop `tenant_id`,
   `user_id`→`identity_id`, drop RLS.
6. **Drop `platform_admins`** after backfill.

**Accepted, documented limitations:**

- The email-collapse is **lossy** (cannot un-merge or re-split one person's two passwords),
  so **down migrations restore schema shape, not pre-merge data**; down-reversibility tests
  assert structural reversal on seeded data (matching 0026/0037/0042's lossy-narrowing
  pattern).
- Vessels/policies a person re-entered at two municipalities become **duplicate rows under
  one identity** — **no auto-dedup** (risky); the person deletes extras.

**Downstream (conventions #1/#2):** regenerate sqlc (`gen/`) + OpenAPI TS types; update
`backend/seed/*.sql` (demo tenants seed `identities` + memberships); update
`internal/db/isolation_test.go` (vessels/insurance leave the tenant-scoped set; add
usage-link visibility tests).

### 6. Web UI

- **New apex chooser** (`web/src/pages/ChooseMunicipality.tsx` or folded into apex `Root`):
  calls `GET /auth/memberships`; renders per the §3 rule (0 → empty state w/ municipalities,
  1 → auto-handoff redirect, 2+ → cards + super-admin card). `usePageTitle` (convention #13)
  + a `routeTable` entry in `internal/webui` (convention #13) + an integration test
  (convention #17).
- **`Login.tsx`:** same form; post-login branch differs by host (tenant host → app; apex →
  chooser). Login now succeeds for any valid global credential.
- **`AuthProvider` / `/auth/me`:** `me` reflects the *current host's* principal (identity +
  this host's role, or role-less). Memberships come from the chooser endpoint, not `me`.
- **Account pages unchanged in UX, global in effect:** `/account/{vessels,insurance,profile}`
  already act on "my data" — now the global identity's data; same boat shows up on any host.
- **HM read surfaces unchanged in UX:** `/admin/vessels`, `/admin/users/{id}/…` keep their
  pages; only the backing query changes (usage-scoped). HM sees the denormalized type name.
- **Apex root:** logged-out → marketing `Landing`; logged-in identity → chooser (super-admin
  no longer hard-redirects unless the dashboard is their only destination).

### 7. Testing & edge cases

**Backend (Go, real PostGIS via `internal/testutil`):**

- Migration reversibility per new migration (up→down→up structural, seeded data) — the gate.
- Cross-tenant isolation stays green for tenant-scoped tables; **new** isolation tests: a
  tenant-A admin cannot read a vessel/policy used only at tenant B; can read one used at A.
- Login/identity: one credential authenticates at any host; tenant-host login for a
  non-member succeeds role-less; `RequireAdmin` needs `role=admin` membership;
  `RequireSuperAdmin` needs `is_platform_admin`.
- Handoff: single-use (replay → 401), short-TTL (expired → 401), tenant-bound (wrong host
  → 401), only mints for an existing membership; the minted session is host-scoped (a
  Provincetown handoff session rejected on Gloucester — extends the cross-tenant-session test).
- Memberships endpoint: correct destinations + `isSuperAdmin`; chooser-count logic (0/1/2+).
- Migration collapse: an email across 2 tenants → one identity, most-recent password wins,
  profile merged, `is_platform_admin` set; vessels from both tenants land under one identity.

**Frontend (Vitest + RTL + MSW, integration per convention #17):**

- Chooser: 0 destinations (empty state w/ municipalities), 2+ (cards; super-admin card only
  when super-admin; clicking POSTs handoff). 1-destination seamless redirect asserted at the
  logic level.
- Account vessels/insurance/profile render against the (now global) "mine" endpoints.

**Edge cases:**

- **Deactivated identity** → login refused everywhere; **deactivated membership** at T → no
  role at T, identity still works elsewhere.
- **Unclaimed identity** (passwordless, minted by anonymous apply) → can't log in until
  claimed; the `set_password`/claim flow now targets `identities` (one claim covers all
  municipalities).
- **Password reset / claim tokens** move to the identity realm (single-use, expiring,
  hashed — convention #16); one reset changes the one global credential.
- **Email change** updates the identity + re-syncs denormalized `users.email`. Because
  `UNIQUE(tenant_id, email)` remains on `users`, a change colliding with another identity's
  membership email at the same tenant is rejected (surfaced as a validation error, not a
  raw constraint 500) — the identity's `email` UNIQUE is the primary guard; the per-tenant
  unique is the backstop.
- **Super-admin with zero memberships** → single destination → seamless to the dashboard.
- **Token race** (two clicks) → first consumes, second 401s gracefully (chooser reissues).
- **CSRF** unchanged: handoff POST uses the apex session CSRF; `/auth/accept` is a one-time-
  token GET (no cookie/CSRF).

## Out of scope

- Stripe/online payments (separate roadmap slice).
- Auto-dedup of vessels/insurance duplicated across municipalities pre-migration.
- A standalone "join a municipality" UI (membership is implicit via applying).
- Per-municipality opt-in/opt-out of which vessels/policies to share (visibility is
  usage-derived, not user-curated).

## Conventions touched

- **#1/#2** OpenAPI-first + sqlc: new `/auth/memberships`, `/auth/handoff`, `/auth/accept`
  operations and schema changes are spec'd then regenerated both ends.
- **#3/#4/#5** multi-tenancy: `users` stays tenant-scoped/RLS; `vessels`/`insurance` leave
  the tenant-scoped set (global, usage-visible); tenant still resolved from host only.
- **#11** audit admin mutations (membership/role changes, profile writes).
- **#16** secrets/tokens hashed: handoff + claim/reset tokens stored as hashes.
- **#17** all code ships with tests; migration down-reversibility tests.
- **CLAUDE.md** Auth + multi-tenancy sections updated in the same change.
