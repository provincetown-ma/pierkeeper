# Harbor Master — Mooring Applications + Lifecycle (Design)

**Date:** 2026-06-02
**Status:** Approved (design); implementation pending
**Builds on:** scaffold + tenancy spine, auth + roles, geospatial domain + map.

The boater apply-for-a-mooring flow and the application lifecycle state machine —
lighting up the public map's stubbed "Get a mooring" CTA — plus the admin review
queue. Flows will be refined as each is implemented.

---

## 0. Scope

**In scope**
- `mooring_applications` + `mooring_application_events` (history/audit), tenant-scoped, RLS.
- Explicit, server-enforced lifecycle state machine.
- Three apply paths: **point-pick** a new location, **claim an existing available
  mooring**, **apply within a claim box** — all server-validated.
- **Seamless apply:** a visitor applies by email; `GetOrCreateUser` mints an unclaimed
  account they can claim later. Authenticated users skip the email step.
- Admin **review queue** + explicit transition actions.
- **Email notifications** (Postmark via the existing `Mailer`) on submit + each admin
  transition; the submit email to a new unclaimed account includes a claim link.
- Web: the map "Get a mooring" apply flow, a "My applications" view, the admin queue.

**Out of scope (later deliverables)**
- Billing on assignment (assignment assigns only; invoicing comes with billing).
- Real-time status push (applicant sees status on reload / via email).
- A general platform audit log beyond application events.

---

## 1. Data model

Both tables: `tenant_id uuid NOT NULL REFERENCES tenants(id)`, RLS `ENABLE`+`FORCE`
with the standard `tenant_isolation` policy. Geometry follows the project convention
(stored `geometry(...,4326)`, crosses sqlc only as GeoJSON text).

- **`mooring_applications`**
  - `id`, `tenant_id`, `user_id uuid NOT NULL REFERENCES users(id)` (applicant)
  - `kind text CHECK (kind IN ('point','claim_existing','claim_box'))`
  - `status text NOT NULL DEFAULT 'submitted' CHECK (status IN
    ('submitted','under_review','approved','assigned','rejected','withdrawn'))`
  - `requested_point geometry(Point,4326)` — set for `point` and `claim_box`
  - `claim_box_id uuid REFERENCES claim_boxes(id)` — set for `claim_box`
  - `mooring_id uuid REFERENCES moorings(id)` — the target for `claim_existing`; the
    resulting mooring once `assigned`
  - `note text`, `created_at`, `updated_at`; GiST index on `requested_point`,
    indexes on `(tenant_id,status)`.
- **`mooring_application_events`** (status history + admin audit)
  - `id`, `tenant_id`, `application_id uuid NOT NULL REFERENCES mooring_applications(id)
    ON DELETE CASCADE`, `from_status text`, `to_status text NOT NULL`,
    `actor_user_id uuid` (null for applicant/system), `actor_kind text CHECK
    (actor_kind IN ('applicant','admin','system'))`, `note text`, `created_at`.

## 2. Lifecycle state machine (explicit, server-enforced)

```
submitted ─▶ under_review ─▶ approved ─▶ assigned
   │             │              │
   └─────────────┴──────────────┴─▶ rejected         (admin)
   └──────── withdrawn (applicant, before approved)
```

- Allowed transitions are a single Go table; an illegal transition is a 409. Every
  transition writes a `mooring_application_events` row.
- Transitions:
  - **Applicant:** create → `submitted`; `withdraw` from `submitted`/`under_review` → `withdrawn`.
  - **Admin:** `start_review` (`submitted`→`under_review`), `approve`
    (`submitted`/`under_review`→`approved`), `reject` (`submitted`/`under_review`/`approved`→`rejected`),
    `assign` (`approved`→`assigned`). Approve and assign are deliberately distinct
    states; the UI may present them back-to-back.

### Mooring-status interplay
- `claim_existing` **submit**: target mooring `available → applied_for` (blocks
  concurrent claims; a second submit against it → 409).
- **reject / withdraw**: a `claim_existing` target returns `applied_for → available`.
  `point`/`claim_box` applications reserve **no** mooring at submit, so reject/withdraw
  has no mooring side effect — the only mooring change for those kinds happens at
  **assign** (a new mooring is created). `mooring_id` is therefore null for
  `point`/`claim_box` until assigned, and is the (claimable) target for
  `claim_existing` from submit onward.
- **assign**:
  - `point` / `claim_box`: create a **new mooring** at `requested_point` (`assigned`,
    `owner_user_id` = applicant, default reserved radius); set `application.mooring_id`.
  - `claim_existing`: the target mooring → `assigned`, `owner_user_id` = applicant
    (guard: still claimable).

## 3. Apply flow

`POST /api/v1/applications` (public on the tenant host — guarded by
`tenancy.RequireTenant`, no auth required):
`{ kind, point?, claimBoxId?, mooringId?, note?, applicant?: { email, displayName } }`.

- **Applicant resolution:** if the request is authenticated as a tenant user, that
  user; else require `applicant.email` and `GetOrCreateUser(tenant, email, name)`
  (unclaimed if new).
- **Validation (server is the source of truth):**
  - `point` / `claim_box`: the authoritative placement check (inside boundary,
    outside restricted areas, clear of existing reserved radii). `claim_box` also must
    fall inside the named box.
  - `claim_existing`: the target mooring must currently be `available`.
  - Invalid → **422** with reason codes; the client may preview but never decides.
- **Email verification is NOT a gate on applying.** Seamless apply intentionally
  works before any account is claimed/verified (the applicant may have no account
  yet). Verification gating, if ever wanted, applies to later actions, not submit.
- On success: insert the application (`submitted`), write the `submitted` event, set
  `claim_existing` target → `applied_for`, and email the applicant a confirmation. For
  a newly-created unclaimed account, that email embeds a **claim-account link**
  (reuses the `set_password` token flow).
- `POST /api/v1/applications/{id}/withdraw` — applicant only, must own it.
- `GET /api/v1/applications/mine` — the authenticated user's applications.

## 4. Admin review queue

`auth.RequireAdmin`, tenant-scoped:
- `GET /api/v1/admin/applications?status=` — the queue (applicant email/name, kind,
  requested location or target mooring, status, submitted-at).
- `POST /api/v1/admin/applications/{id}/start-review|approve|reject|assign` — each
  takes optional `{ note }`, validates the transition, applies the mooring-status
  effect, writes an event, and emails the applicant the outcome.

## 5. Email (Postmark via the existing `Mailer`)
Applicant emails on: submitted (with claim link if unclaimed), approved, rejected,
assigned. Dev `LogMailer` logs them when Postmark is unconfigured. Best-effort: a send
failure is logged and does not roll back the transition (the in-app status is
authoritative).

## 6. Web
- The map's **"Get a mooring"** CTA enters an apply mode: click open water to
  drop/validate a point (live preview via `/moorings/validate`), click an `available`
  mooring to claim it, or click inside a claim box. A panel collects email/name (if
  not signed in) + an optional note and submits; clear inline validity feedback.
- **"My applications"** (signed-in) lists each application's status.
- **Admin review queue** (`/admin/applications`) lists pending applications and exposes
  start-review / approve / reject / assign with a note field.

## 7. Testing
- **State-machine unit tests:** every legal transition allowed, every illegal one
  rejected.
- **Integration (real PostGIS):** submit each kind (validated); `claim_existing` flips
  the mooring to `applied_for` and a second claim is rejected; reject/withdraw releases
  it; **assign** creates a new mooring (point/claim_box) or assigns the target
  (claim_existing) with the owner set; events are written per transition.
- **Seamless apply:** an anonymous submit creates an unclaimed user + application and
  sends a claim email; a subsequent claim + login surfaces it under `applications/mine`.
- **RLS isolation:** applications/events are tenant-scoped (no cross-tenant read/write).
- **API e2e:** anonymous apply → admin queue → approve → assign → mooring shows
  `assigned` on `/map`; invalid point → 422; cross-tenant/role enforcement.

## 8. Risks / notes
- **Submit must be ONE transaction (atomicity).** Resolve/create the applicant,
  validate placement, insert the application + event, and flip the `claim_existing`
  target — all inside a single `WithTenantTx`. The existing `spatial.Service.Validate`
  and `auth.Service.GetOrCreateUser` each open their *own* transaction, so the plan
  must reuse the underlying **validation query** and a **get-or-create that operate on
  the submit's `*gen.Queries`** (tx-bound helpers), not the standalone service methods.
  The conditional flip (`UPDATE moorings SET status='applied_for' WHERE id=$1 AND
  status='available'`, 0 rows → 409) is the concurrency guard; doing it in the same tx
  closes the TOCTOU window.
- **Validation reuse:** still one authoritative placement implementation (the spatial
  validation SQL) — reused inside the submit tx, never re-derived.
- **Seamless-apply abuse is bounded:** an applicant supplying someone else's email
  never receives credentials — confirmation/claim mail goes to that address, so the
  worst case is unsolicited mail to the real owner, not account takeover. Worth noting
  in code comments.
- **Package shape:** a new `internal/applications` service (state machine + flows)
  depends on `db.Store`, the `spatial` validation query, a tx-bound get-or-create, and
  the `Mailer`; wired in the API layer. The admin queue joins `users` for applicant
  email/name (RLS-scoped).
