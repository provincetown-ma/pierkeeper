# One account model: a person, many towns, and no town membership. Implementation Plan

> Issue #263. Worktree `town-map` (PR #270, branch `town-map`). Written 2026-11-09 from a read of the code at `3053dd5`.
> Write the commits in Simplified Technical English. Every commit ends `Refs #263` and the attribution line.

**Goal.** A person has one account with two states: signed in or signed out. A signed-in person can ask a town for a permit, buy, pay and message without any "membership" step. A town admin grant (`users.role = 'admin'`) and the platform super-user flag are the only two kinds of extra power. A super user has no admin power inside a town unless a town admin grant exists. At a town, a super user sees what any other signed-in person sees.

**Architecture.** Keep the table `users` as the internal per-town person record. It keeps `role`, `permissions`, `account_allowed`, `account_limit_cents`, `status` and its 33 foreign keys. Nothing refuses a signed-in person because the record is missing. The server creates the record on the first action that needs it, through one helper. The server then reads "town admin" only from `Identity.Role == "admin"`. `IsPlatformAdmin` keeps its meaning at the root only (console, compliance, super users).

**Tech stack.** Go (chi, oapi-codegen strict handlers, sqlc, pgx, PostGIS tests), React + Vitest + RTL + MSW, `openapi/openapi.yaml`, `make generate`, `scripts/check.sh`.

---

## 0. What the code does today (the facts the plan rests on)

| Area | Today | File |
|---|---|---|
| Admin test | `IsAdminHere() = Role=="admin" \|\| IsPlatformAdmin` | `backend/internal/auth/identity.go:47` |
| Permissions | `Can()` returns true for a super user | `backend/internal/auth/permissions.go:46` |
| Admin guard | `RequireAdmin` uses `IsAdminHere`. It guards the whole `/admin/*` group, and the platform group (`RequireSuperAdmin`) is nested inside it | `middleware.go:94`, `api/router.go:226-352` |
| Record lookup | `resolveIdentity` fills `TenantID`, `MembershipID`, `Role`, `Permissions` only when an ACTIVE `users` row exists. So `Identity.TenantID` is zero for a person with no record | `middleware.go:41-78` |
| Record refusals | 27 `IsTenantMember()` sites in `backend/internal/api` (list in section 3) | grep |
| Lazy create | `applications.Submit` (`service.go:~243`) and `CreatePurchase` (`shop_handlers.go:57-93`, via `GetOrCreateMembershipCreated`, a separate transaction). Vessels, insurance, vessel threads, the profile, and documents already key on the identity, not the record | |
| Grant today | `POST /admin/users {email, tenantSlug}` -> `CreateTenantAdmin`. It returns 409 `ErrEmailTaken` when ANY record exists for the identity, so it cannot promote a person who already applied. The role route `PUT /admin/users/{id}/role` works only for a town admin (`SetMemberRole`) | `auth/service.go:449`, `roles.go` |
| Console in a town | The console has NO link into `/<slug>/admin`. It links to `/<slug>` (the resident view) and invites an admin by email (`Municipality.tsx:100`, address link at :134). The "Platform" and "Compliance" groups also show inside a town menu, because `AdminSidebar` tests only `me.isPlatformAdmin` (`AdminNav.tsx:107`) | |
| Web admin tests | `me.role==="admin" \|\| me.isPlatformAdmin` is repeated in `guards.tsx:37`, `ResidentBar.tsx:35`, `AdminNav.tsx:52,71`, `PermitRecord.tsx:74`, `InvoicePage.tsx:42`, `Harbor.tsx:62`. `can()` has the same shortcut (`permissions.ts:10`) | |
| Chooser | `GET /auth/memberships` returns every active `users` row (also rows with no activity). Super user also sees every town as "Platform admin". Labels: "Harbormaster" / "Boater" | `ChooseMunicipality.tsx`, `auth/service.go:373` |
| Feed actor | `feed.Actor(role, isPlatformAdmin, ...)` marks a super user as `staff` in any town | `feed/feed.go:189`, 8 callers |
| Me | `realm` is "tenant" only with a record, else "platform". `AdminUsers.tsx:35` reads `realm==="platform"` to mean "I am at the root" | `auth_handlers.go:27` |

Findings that change the plan:

1. **Only two actions create a record, and both already do it lazily** (apply, buy). "Send a message", "pay" and "add a vessel" need no record: messages in an application need an existing application, an invoice needs a holder, and vessels and insurance are identity-owned. So the "one shared helper" has two callers today. It is still the right shape. It removes the `Submit` inline `CreateMembership` and the shop's separate transaction.
2. **`Identity.TenantID` is zero for a person with no record.** `CreateVessel` passes `id.TenantID` and `ListMyMessages` passes `id.TenantID`. Fix it in task 1 so that no code reads a zero tenant.
3. **A deactivated record is invisible to `resolveIdentity`** (status must be `active`) but still exists, so `CreateMembership` would hit the unique key on (`tenant_id`, `identity_id`). The helper must return `ErrRecordDeactivated` and the handler answers 403 with a plain message. A reader answers as for "nothing there".
4. **The platform group in the router is nested inside `RequireAdmin`.** Once `RequireAdmin` is strict, every console route breaks for a super user at the root. Task 4 moves the group out. This is the main structural change.
5. **No table rename.** `users` stays. The Go field `MembershipID` stays (about 60 uses); only `IsTenantMember` is renamed to `HasTownRecord`. The API names `/auth/memberships`, `Membership`, `MembershipList` stay in this issue (see open decision D3). User-visible text never says "member" or "membership".

## 1. File map

Backend (create `C`, modify `M`):
- M `backend/internal/auth/identity.go`: `IsAdminHere`, rename `IsTenantMember`, comments.
- M `backend/internal/auth/permissions.go`: `Can` (no super shortcut).
- M `backend/internal/auth/middleware.go`: `resolveIdentity` sets `TenantID` always; `RequireAdmin` strict; new `RequireStaffOrPlatform`.
- C `backend/internal/auth/town_record.go` (+ `town_record_test.go`): `Service.EnsureTownRecord`, `EnsureTownRecordTx`, `ErrRecordDeactivated`.
- M `backend/internal/auth/service.go`: `CreateTenantAdmin` promotes an existing record; `ListMemberships` filter; `GetOrCreateMembershipCreated` calls the helper.
- M `backend/internal/auth/roles.go`: label `Member` -> `Customer`; last-admin guard reused by deactivate.
- M `backend/internal/applications/service.go`: `Submit` uses `EnsureTownRecordTx`.
- M `backend/internal/feed/feed.go` and 8 callers: drop the `isPlatformAdmin` argument.
- M `backend/internal/api/`: `application_handlers.go`, `waitlist_handlers.go`, `invoice_handlers.go`, `billing_handlers.go`, `sales_handlers.go`, `checkout_handlers.go`, `action_item_handlers.go`, `shop_handlers.go`, `auth_handlers.go` (`meFrom`), `admin_handlers.go` (`targetTenant`, `CreateAdmin`, `DeactivateAdmin`), `admin_navigation.go`, `auth_chooser_handlers.go`, `test_login_handlers.go`, `router.go`, `feed_actor.go`, `feed_people.go`, `messaging/feed.go`.
- M `openapi/openapi.yaml` (descriptions only, see section 4), regenerate `backend/internal/api/gen.go`, `packages/core`.
- No migration. No `schema.sql` change.

Web:
- M `web/src/auth/permissions.ts` (`can`, new `isTownAdmin`), `guards.tsx`, `landing.ts`.
- M `web/src/nav/ResidentBar.tsx`, `AdminNav.tsx`, `navLinks.ts` (comment only), `AppLayout` if it reads the same flags.
- M `web/src/pages/ChooseMunicipality.tsx`, `Municipality.tsx`, `AdminUsers.tsx`, `Harbor.tsx`, `AdminFinances.tsx` (note stays, gated by town admin AND super user), `Login.tsx` / `Register.tsx` (task 7).
- M `web/src/record/PermitRecord.tsx`, `ApplicantCard.tsx`, `invoice/InvoicePage.tsx`, `people/PersonPage.tsx`, `vessels/VesselPeople.tsx`, `sales/AdminProducts.tsx`, `auth/TestLoginPicker.tsx`, `test/server.ts`.
- Tests: `permissions.test.ts`, `landing.test.ts`, `guards.test.tsx`, `ChooseMunicipality.test.tsx`, `Municipality.test.tsx`, `ResidentBar.test.tsx`, `AdminNav` tests, `AppLayout.test.tsx` and the compliance tests that build `defaultMe`.

Docs: `docs/architecture/{auth,people,overview,platform-console,conventions,applications,sales,activity}.md`, `docs/design-system/` (words), `docs/security/` (who can reach town data), `docs/prod-launch-checklist.md`, one line in `AGENTS.md`.

---

## 2. Build order and tasks

Each task is one commit (or two). After each, run `scripts/check.sh` on the clean tree.

### Task 1. Foundation: the record helper and a reliable tenant id

**Files:** `auth/identity.go`, `auth/middleware.go`, `auth/town_record.go` (new), `auth/service.go`, `applications/service.go`, `api/shop_handlers.go`, `api/` call sites of `IsTenantMember`.

**Tests first (Go, real PostGIS).**
- `auth/town_record_test.go`
  - `TestEnsureTownRecord_CreatesOnce`: identity with no record -> returns id and `created=true`; second call -> same id, `created=false`; exactly one `users` row, role `user`, `email` copied.
  - `TestEnsureTownRecord_Deactivated`: a `deactivated` row -> `ErrRecordDeactivated`, no second row.
  - `TestEnsureTownRecord_RollsBackWithCaller`: the Tx variant inside a failing transaction leaves no row.
  - `TestEnsureTownRecord_OtherTownUntouched`: the row of town B stays the only row for town B's tenant.
- `auth/service_test.go`: `TestResolveSetsTenantIDWithoutRecord`: `Resolve` in a town for a person with no row returns `TenantID == tenant.ID`, `MembershipID == uuid.Nil`, `Role == ""`.
- `api/cross_municipality_apply_e2e_test.go` stays green (proves apply still joins). Add `TestShopFirstPurchaseCreatesRecordOnce` in the shop e2e file if none exists.

**Implementation.**
```go
// town_record.go
var ErrRecordDeactivated = errors.New("the account is deactivated in this town")

// EnsureTownRecordTx returns the person's internal record in the town tid. It creates the
// record (role "user") when none exists. Call it inside the transaction of the action that
// needs the record. It never grants a role.
func EnsureTownRecordTx(ctx context.Context, q *gen.Queries, tid, identityID uuid.UUID) (id uuid.UUID, created bool, err error) {
	m, err := q.GetMembership(ctx, gen.GetMembershipParams{IdentityID: identityID, TenantID: tid})
	switch {
	case err == nil && m.Status != "active":
		return uuid.Nil, false, ErrRecordDeactivated
	case err == nil:
		return m.ID, false, nil
	case !errors.Is(err, pgx.ErrNoRows):
		return uuid.Nil, false, err
	}
	ident, err := q.GetIdentityByID(ctx, identityID)
	if err != nil { return uuid.Nil, false, err }
	cm, err := q.CreateMembership(ctx, gen.CreateMembershipParams{TenantID: tid, IdentityID: identityID, Email: ident.Email, Role: RoleUser})
	if err != nil { return uuid.Nil, false, err }
	return cm.ID, true, nil
}

// EnsureTownRecord opens its own tenant transaction.
func (s *Service) EnsureTownRecord(ctx context.Context, tid, identityID uuid.UUID) (uuid.UUID, bool, error)
```
- `resolveIdentity`: set `id.TenantID = tenant.ID` whenever the request has a tenant, before the record lookup. Keep `MembershipID/Role/Permissions` conditional on an active record.
- `identity.go`: rename `IsTenantMember` to `HasTownRecord` (comment: "an internal record exists here. Nothing may refuse a signed-in person for lacking it"). Update the remaining callers mechanically (they are replaced in task 2).
- `applications.Submit`: replace the inline `q.CreateMembership` (about line 243) with `auth.EnsureTownRecordTx`; map `ErrRecordDeactivated` to `ErrBadRequest`-free 403 at the handler (add `Apply403JSONResponse`? check the generated types first; if `apply` has no 403, return 409 with message "This account cannot apply here. Contact the harbor office." and declare it in the spec).
- `CreatePurchase` and `GetOrCreateMembershipCreated`: call the helper. Keep `recordShopAccount` on `created`.
- Server helper in `api`: `func (s *Server) ensureRecord(ctx, id) (uuid.UUID, error)` for later callers; it calls `EnsureTownRecord`, records the same feed row the shop uses on `created`, and returns `auth.ErrRecordDeactivated` unchanged.

**Commands.** `cd backend && go test ./internal/auth/... ./internal/applications/... ./internal/api/ -run 'TownRecord|Resolve|CrossMunicipality|Shop' -count=1`; `scripts/check.sh`.

**Docs.** `auth.md`: replace "Apply auto-joins" text in `people.md` with "the first application creates the internal record". Add the helper to the "Key mechanics" list.

**Commit.** `refactor(auth): one helper creates the town record, and the tenant id is always set` ... `Refs #263`.

---

### Task 2. Endpoints answer a signed-in person with no record (no more 401)

**Files:** the handlers in the table (section 4), `openapi/openapi.yaml` descriptions, `web` gates later (task 5).

**Rule.** 401 only when there is no session (`!okI`) or no tenant where one is required. A signed-in person with no record gets: an empty list or zero value for a read of their own data; the same answer as for an item they do not own for an item route (404, or 403 where the operation has no 404 and already answers 403 for a non-owner). The handler never creates a record on a read or on an item route.

**Tests first (`backend/internal/api/no_record_e2e_test.go`, new).** One table-driven test, `TestSignedInWithoutRecord`. Setup with `setupMapAPI(t)`: register an identity with `POST /auth/register` at the ROOT or create it with SQL in `e.superPool` (identity row, no `users` row), log in at a town, then assert for each row of the table in section 4:
- the status and the body (`[]`, the zero account, no `401`);
- `SELECT count(*) FROM users WHERE identity_id=$1` stays 0 after every read and item call (no hidden creation);
- the same person, after `POST /applications` (apply), has exactly one record and the lists then show the application.
- `TestDeactivatedRecordReadsEmptyAndApplyRefused`: a deactivated record reads empty and apply answers the refusal of task 1.
- Anonymous requests still answer 401 on each route (`TestNoSessionStill401`).
Delete or update the old assertions that expect 401 (grep the `_test.go` files for `IsTenantMember` and `401` on these paths).

**Implementation outline.** For a list: replace `if !okT || !okI || !id.IsTenantMember() { return ...401 }` with `if !okT || !okI { 401 }` then `if !id.HasTownRecord() { return List...200JSONResponse{}, nil }` (empty non-nil slice, `[]` in JSON). For an item route: after the 401 check, `if !id.HasTownRecord() { return <Op>404Response{}, nil }` (or 403 per the table). `GetMyAccount`: return the zero `MyAccount` (`allowed:false`, `dueCents:0`, `openInvoiceCount:0`). `invoiceHolder` returns `ok=false, forOther=true` for a signed-in person with no record so that its four callers answer 404 (they answer 401 on `!okH` today; the anonymous case keeps `ok=false, forOther=false` -> 401). `GetPermitView`: only an admin skips the record: `if !id.HasTownRecord() && !id.IsAdminHere() -> 404`. `Apply`: unchanged except the helper (task 1).

**Commands.** `go test ./internal/api/ -run 'WithoutRecord|NoSession' -count=1`; `make generate` (comments only; confirm `git diff --stat` shows only description changes); `scripts/check.sh`.

**Docs.** `applications.md` (the account pages answer empty for a person with nothing here), `overview.md` "tenancy mechanics" (a request never needs a record), `sales.md` (`/me/account`).

**Commit.** `fix(api): a signed-in person with no town record gets empty answers, not 401` ... `Refs #263`.

---

### Task 3. The explicit grant: a super user (or a town admin) makes a person a town admin

Build the grant BEFORE removing the implicit power, so staging and production can always grant.

**Files:** `auth/service.go` (`CreateTenantAdmin`), `api/admin_handlers.go` (`CreateAdmin`, `DeactivateAdmin`), `auth/roles.go`, `web/src/pages/Municipality.tsx`, `openapi/openapi.yaml`.

**Tests first.**
- `auth/service_test.go`: `TestCreateTenantAdminPromotesExistingRecord`: a `user` record -> admin, `created=false`, same `users.id`, no email sent when the identity has a password; an already-active admin -> `ErrEmailTaken`; a deactivated record -> reactivated as admin.
- `api/platform_e2e_test.go`: `TestSuperUserGrantsHimselfAndAnotherPerson`: super user posts `{email: own, tenantSlug}`; then `GET /admin/tenants/by-slug/{slug}` lists him in `admins`; he gets all permissions (`GrantAllPermissions` already runs for a super actor); a `platform_audit_log` row `platform.town_admin.grant` exists with `tenant_id`, actor and target email.
- `api/member_role_e2e_test.go`: extend `TestMemberRoleE2E`: deactivating the last active admin answers 409 `{message:"A town needs at least one admin.", field:"role"}`; deactivating one of two admins works.
- Web `Municipality.test.tsx`: the Admins section shows "Add me as admin" when the signed-in super user is not in `admins`, posts `{email: me.email, tenantSlug}`, and the list refreshes; when he is an admin the button is absent. The invite form text says "Give admin access".

**Implementation.**
- `CreateTenantAdmin`: if a record exists: when `role=="admin" && status=="active"` -> `ErrEmailTaken`; else `UPDATE users SET role='admin', status='active'` (new sqlc query `PromoteToAdmin :one`), then the same feed row (`member.role_changed` via `auditMember` if it fits, else `member.created`). Claim email only when the identity has no password (unchanged).
- `CreateAdmin` handler: after the grant, write `InsertPlatformAudit{Action:"platform.town_admin.grant", TenantID, ActorAdminID: id.IdentityID, Detail:{email, tenantSlug, self: bool}}` when the actor is a super user (convention 11). A town admin adding an admin keeps the existing admin-audit path.
- `DeactivateAdmin`: before `DeactivateUser`, if the target is an active admin and the count of active admins is 1 -> `ErrLastAdmin` -> 409. Do it in one transaction with `FOR UPDATE` on the admin rows (same lock pattern as `LockMemberForRole`). Add 409 to the operation in the spec if missing.
- Console `Municipality.tsx`: add the "Add me as admin" button next to "Invite admin (email)"; no new endpoint. Keep the success flash "Admin added."
- `targetTenant` (admin_handlers.go:21): in the slug branch require `id.IsPlatformAdmin` (today `RequireAdmin` guarantees it; task 4 removes that guarantee).

**Commands.** `sqlc generate`; `make generate`; `go test ./internal/auth/... ./internal/api/ -run 'TenantAdmin|SuperUserGrants|MemberRole|Platform' -count=1`; `cd web && npx vitest run src/pages/Municipality`; `scripts/check.sh`.

**Docs.** `platform-console.md` ("Admins": give admin access, Add me, audit action, last-admin rule), `auth.md` ("Bootstrapping": the first admin and every later grant).

**Commit.** `feat(console): grant town admin access to a person, also to yourself` ... `Refs #263`.

---

### Task 4. Backend: a super user has no town admin without a grant

**Files:** `auth/identity.go`, `auth/permissions.go`, `auth/middleware.go`, `api/router.go`, `api/admin_handlers.go`, `api/admin_navigation.go`, `api/auth_handlers.go`, `api/test_login_handlers.go`, `auth/feed.go`, `feed/feed.go` + callers, `api/map_handlers.go` (comment).

**Tests first.**
- `auth/identity_test.go` (new): table over (role, platform, tenant?) -> `IsAdminHere`: `{"admin",false}`->true, `{"",true}`->**false**, `{"user",true}`->false, `{"admin",true}`->true. `Can`: super without role -> false; admin with the permission -> true; admin and super with the permission missing -> **false** (no shortcut).
- `api/super_user_in_town_e2e_test.go` (new): `TestSuperUserSeesATownAsAnyUser`
  - as the super user at `/ptown`: `GET /admin/permits` 403, `GET /admin/users` 403, `PUT /admin/harbor/settings` 403, `POST /admin/sales` 403, `GET /me/action-items` 200 empty, `GET /auth/me` `{role:"", permissions:[], isPlatformAdmin:true, realm:"tenant"}`, `GET /map` has no owner details (`callerIsAdmin` false);
  - the same person at the ROOT: `GET /admin/tenants` 200, `GET /admin/compliance/overview` 200, `GET /admin/permits` 403, `PUT /admin/navigation` 204;
  - after Task 3's grant: `/ptown/admin/permits` 200, `/pmelb` (no grant) still 403;
  - `TestTownAdminIsNotSuperUser`: a town admin gets 403 on `/admin/tenants` (kept from today's tests).
  - `TestRootStaffRoutes`: `GET/POST /admin/users` at root with `tenantSlug`: super user 200; town admin without slug 200 in its own town; a plain person 403.
- Update `platform_e2e_test.go`, `admin_user_detail_e2e_test.go`, `towns_e2e_test.go` where they used the super user in a town: they must grant first (helper `e.grantTownAdmin(t, sa, slug)`).
- `feed/feed_test.go`: `Actor("", 0, ...)` is `resident`; `Actor("admin", ...)` is `staff`. A super user's action in a town where he has no grant records `resident`.
- `activity_feed_e2e_test.go`: root sign-in of a super user records into a town only when a record exists there (unchanged), kind `staff` only where he is an admin.

**Implementation.**
```go
// identity.go
// IsAdminHere reports an admin grant in the current town. A platform super user has none
// unless a grant exists: the role is the only source.
func (i *Identity) IsAdminHere() bool { return i.Role == RoleAdmin }
```
- `permissions.go` `Can`: `return i.Role == RoleAdmin && slices.Contains(i.Permissions, perm)`. Update the file comment.
- `middleware.go`: `RequireAdmin` stays textually the same but is now strict. Add
  ```go
  // RequireStaffOrPlatform lets in a town admin or a platform super user. Use it only on the
  // few routes the console shares with the town admin. The handler decides the town.
  func RequireStaffOrPlatform(next http.Handler) http.Handler // 401 anonymous, 403 unless Role==admin || IsPlatformAdmin
  ```
- `router.go`: move the whole `r.Group(... auth.RequireSuperAdmin ...)` block (tenants, towns, platform/people, compliance) OUT of the `RequireAdmin` group, as a sibling group using only `auth.RequireSuperAdmin`. Mount these four on `RequireStaffOrPlatform` in their own sibling group: `PUT /admin/navigation`, `GET /admin/roles`, `GET /admin/users`, `POST /admin/users`. Remove them from the strict group. Keep every other `/admin/*` route in the strict group. Check each handler of the moved routes for its own check (`GetAdminUser`, `DeactivateAdmin` already require `Role==RoleAdmin`).
- `admin_navigation.go:38`: `if !id.IsAdminHere() && !id.IsPlatformAdmin` (the root menu of a super user is saved here); `actorID` valid only for a record.
- `auth_handlers.go meFrom`: `realm = "tenant"` when the request has a tenant (pass a bool from the caller via `tenancy.FromContext`), else `"platform"`. Update the OpenAPI description of `realm` and `role` ("'' = no admin grant and no record here").
- `feed.Actor`: drop the `isPlatformAdmin` parameter; kind is `staff` only for `role=="admin"`. Update the 8 callers (`auth/feed.go`, `api/feed_actor.go`, `feed_people.go` x2, `admin_navigation.go`, `document_handlers.go`, `messaging/feed.go`). The feed name for a super user acting at the root remains his real name through `feed.CtxName`.
- `test_login_handlers.go:142` and `auth/test_login.go`: the picker lists records per town. Group names: `member` -> `person`, `platformAdmin` stays only at the root (a person who is both appears in both lists). `HasTownRecord` check stays for town hosts.
- `api/admin_handlers.go:93`: `if id.IsPlatformAdmin { GrantAllPermissions }` stays (the creator is a super user at the root).

**Commands.** `go test ./internal/auth/... ./internal/feed/... ./internal/api/ -count=1` (full API suite; many tests log in as a town admin and are unaffected); `scripts/check.sh`.

**Docs.** `auth.md` (Guards paragraph: `RequireAdmin` = admin grant in this town; `RequireStaffOrPlatform`; "Permissions" intro: the super user holds none), `platform-console.md` ("Super-admin only" section), `activity.md` (actor kinds), `docs/security/` statements on who reaches town data.

**Commit.** `feat(auth): a super user has no town admin access without a grant` ... `Refs #263`.

---

### Task 5. Web: the same rule in the screens

**Files:** `web/src/auth/permissions.ts`, `guards.tsx`, `nav/ResidentBar.tsx`, `nav/AdminNav.tsx`, `pages/AdminUsers.tsx`, `pages/Harbor.tsx`, `pages/AdminFinances.tsx`, `record/PermitRecord.tsx`, `invoice/InvoicePage.tsx`, `test/server.ts`.

**Tests first.**
- `auth/permissions.test.ts`: `can({isPlatformAdmin:true, role:""}, p)` false; `isTownAdmin` true only for `role==="admin"`.
- `auth/guards.test.tsx`: `RequireAdmin` sends a super user with `role:""` in a town to `/`; lets in `role:"admin"`; at the root `RequireAdmin` sends everyone to `/` (admin routes at the root are the console only). `RequireSuperAdmin` unchanged.
- `nav/ResidentBar.test.tsx`: super user with `role:""` in a town: no "Manage harbor", no "+ Sell a Product", bell disabled; with `role:"admin"`: both; at the root: "Platform admin" link stays.
- `nav/AdminNav` / `AppLayout.test.tsx`: the Platform and Compliance groups show only at the root (no tenant), never in a town menu, even for a super user who is also an admin there. The town admin menu shows only town groups.
- `AdminUsers`: the page reads the town context (`useTenant()`), not `me.realm`.

**Implementation.**
```ts
// permissions.ts
export const isTownAdmin = (me: Me | null | undefined) => !!me && me.role === "admin";
export function can(me, permission) { return !!me && me.role === "admin" && (me.permissions ?? []).includes(permission); }
```
- Replace each `(me.role === "admin" || me.isPlatformAdmin)` with `isTownAdmin(me)` (7 sites). `guards.tsx` `RequireAdmin`: `if (!isTownAdmin(me)) return <Navigate to="/" replace />;`.
- `AdminNav.tsx:107`: `...(!tenant && me?.isPlatformAdmin ? [PLATFORM_GROUP, COMPLIANCE_GROUP] : [])`.
- `ResidentBar.tsx`: delete the `member` constant. `useMyBalance(!!me && !!tenant)` and `useInboxCount("personal", !!me && !!tenant)`; the server answers empty now. Remove the comment about 401.
- `AdminFinances.tsx:459`: show the note when `isTownAdmin(me) && me.isPlatformAdmin`.
- `test/server.ts`: the default `Me` keeps `role: "admin"` in town tests; add `superUserInTown` fixture for the new tests.

**Commands.** `cd web && npx tsc -b && npx vitest run src/auth src/nav src/pages src/record src/invoice`; `scripts/check.sh`.

**Docs.** `docs/design-system/information-architecture.md` (the town admin menu never shows Platform or Compliance; "Manage harbor" needs a grant), `auth.md` (web guards line).

**Commit.** `feat(web): screens follow the grant, not the super user flag` ... `Refs #263`.

---

### Task 6. The chooser, the landing and the words

**Files:** `auth/service.go` (`ListMemberships`), `pages/ChooseMunicipality.tsx`, `auth/landing.ts`, `auth/roles.go`, `people/PersonPage.tsx`, `pages/AdminUsers.tsx`, `record/ApplicantCard.tsx`, `vessels/VesselPeople.tsx`, `sales/AdminProducts.tsx`, `auth/TestLoginPicker.tsx`, `test/server.ts`.

**Decisions (recommendations; see D1, D2).**
- `/towns` lists: the towns where the person has an admin grant, or holds a permit or an application (`role=="admin" || hasActivity`). Server side: filter in `ListMemberships` (no migration; `identity_memberships()` still returns every active row). Below the list, one link: "See all towns on the map" to `/`. A super user also sees the "Platform console" row. No "Platform admin" label on any town, no "Boater", no "member".
- Row label: "Admin" for a grant; nothing otherwise. The slug stays as the secondary line.
- Empty state (no town, not a super user): the public directory with "Pick a town to see its harbor." (not "not a member of any harbor yet").
- Landing (`landingFor`): super user with no admin grant -> `/admin/municipalities`; super user with at least one grant -> `/towns` (he has two kinds of work and the page offers both); a person with exactly one grant -> that town's queue; two or more grants -> `/towns`; exactly one town (a permit or an application) -> `/<slug>`; else `/`.
- Words: role label `Member` -> `Customer` (`auth/roles.go`, test expectations in `member_role_e2e_test.go` and `test/server.ts`), badge "Boater" -> "Customer" (`PersonPage`), filter "Members" -> "Customers" (`AdminUsers`), "Member since" -> "Customer since" (`ApplicantCard`), "The owner has no membership in this municipality." -> "The owner has not applied or bought here yet." (`VesselPeople`), "Signed-in members" -> "Signed-in customers" (`AdminProducts`; the stored value `members` does not change), test picker group "Members" -> "People". Keep `role` keys `user` and `admin`.

**Tests first.**
- `auth/landing.test.ts`: the five cases above, including super user + one grant -> `/towns`.
- `ChooseMunicipality.test.tsx`: rewrite. Super user with no grants sees only the console row and the map link, not every town; with one grant sees that town with "Admin"; a customer with a permit sees the town with no label; the strings "Boater", "Platform admin", "member" never appear (`queryByText(/boater|platform admin|member/i)` is null).
- `api/auth_e2e_test.go` `TestMembershipsListsAdminOrActivityOnly`: a record with no permit and no application is not in `GET /auth/memberships`; after apply it is; an admin grant lists it.
- A guard test over the web sources is not needed; instead add one Vitest `wording.test.ts` that renders the chooser, the user list, the person page and the product form with fixtures and asserts no visible "member" text.

**Commands.** `cd web && npx vitest run src/pages/ChooseMunicipality src/auth/landing`; `go test ./internal/api/ -run 'Memberships|MemberRole' -count=1`; `scripts/check.sh`.

**Docs.** `auth.md` (chooser paragraph and landing), `people.md`, `sales.md`, `docs/design-system/` (the role words "Admin" and "Customer"; "town", not "member").

**Commit.** `feat(towns): the chooser lists admin and activity towns, and the words drop "member"` ... `Refs #263`.

---

### Task 7. Sign-up creates no town record (separate PR if it grows)

**Built on 2026-11-09.** Sign-up creates only the account and starts no session for an existing email. The lock audit has a platform row. The test-login picker lists people with no record.

Today `POST /<slug>/api/v1/auth/register` makes a `users` row (`auth.Register`). The root `/register` posts to the town in `next` (commit `a52fee1`). Under the new model sign-up creates an identity only.

**Tests first.** `auth/service_test.go` `TestRegisterCreatesIdentityOnly` (no `users` row); `api/auth_e2e_test.go`: register at the ROOT answers 200 with the new person signed in and `role:""`; register in a town works the same; web `Register.test.tsx`: the root page shows its form without `next`, and still returns to `next`. Fix every existing test that registers and then reads a `users` row (`member_role_e2e_test.go:50` and others; grep `auth/register`): they create the record with a first application or `EnsureTownRecord`.
**Implementation.** `Service.Register` skips `CreateMembership` and the `member.created` feed row (the feed row now comes from `ensureRecord`). `Register` handler: allow no tenant (drop the 400). Web `Register.tsx`: remove the "pick a town first" state. `FormShell` and flash code unchanged.
**Docs.** `auth.md` ("An account belongs to a town" sentence is removed).
**Built on 2026-11-09** (issue #281): `Service.Register` makes the identity only (`tenantID` is nil at the root and only picks the email brand). `person.signed_up` is dropped: the Logbook is per town. Tests: `register_no_record_e2e_test.go`, `giveRecord` in `auth_e2e_test.go`.
**Built on 2026-11-09** (issue #263, audit findings 2 and 3): every lock writes a platform audit row `auth.account_locked` and `PlatformLocks` counts it (`lockout_audit_e2e_test.go`). The test sign-in picker lists people with no town record in the group `person` (the old group `member` is renamed).
**Commit.** `feat(auth): sign-up makes an account, not a town record` ... `Refs #263`.
Why last: it breaks the most existing tests and needs none of the earlier tasks. If review wants a smaller PR, ship tasks 1-6 first.

---

### Task 8. Docs, the guard test and the data runbook

**Built on 2026-11-09.** The guard test is `auth/no_record_refusal_test.go`. The data runbook is section A0 of `docs/prod-launch-checklist.md`. The docs of `auth.md`, `overview.md`, `messaging.md`, `sales.md`, `maps.md`, `vessels.md`, `people.md`, `activity.md`, `applications.md` and the security files no longer describe membership. The words, the email from the account (`identities.email`) and the confirmation before a block are done in the commits after the audit.

**Left to do.**
- Run the runbook queries A, B and C on staging and on production, and give each town an admin grant before the promotion.
- Validate the account model on staging (the steps of section A0).
- Decide whether a person can delete the account, and what a town may do with a person record (the audit calls it a gap).
- Add a seed identity with no `users` row, so staging shows the default state.
- Drop the column `users.email` in a later migration, after one release without reads of it.
- Rename the internal names (`Membership`, `/auth/memberships`, `GetMembership`, `MembershipID`, the `member.*` kinds) only when the API next changes.
- The vessel thread says `canSend: true` for a vessel with an unknown owner; the send answers 409.

- `docs/architecture/conventions.md`: new convention text under #3/#5: "A request never needs a town record. 401 means no session. A super user has no town admin power without a grant." Add one line to `AGENTS.md` (the file is 24 KB; limit 32 KiB).
- `docs/architecture/overview.md` (line 62: "`users` ... a per-municipality membership" -> "the internal per-town person record"), `auth.md` (every "membership" sentence in the user-facing explanation), `platform-console.md`, `people.md`, `applications.md`, `activity.md`, `docs/security/wisp.md` and `201-cmr-17-assessment.md` (a super user reaches a town's data in the app only with a grant; direct database access is a separate control and is unchanged).
- A Go guard test `auth/no_record_refusal_test.go`: parse `backend/internal/api/*.go` (non-test) and fail when a function body contains `HasTownRecord()` together with a `401Response`. This keeps the rule from coming back (same style as `email/template_guard_test.go`).
- `docs/prod-launch-checklist.md`: add the runbook below.
- Move the issue to **in review** after the push to `staging` deploys, with a comment naming the commit.

**Commit.** `docs: the account model, the guard test and the release runbook` ... `Refs #263`.

---

## 3. Every `IsTenantMember` site and what happens to it

| Site | Disposition |
|---|---|
| `application_handlers.go` 126, 143, 298, 315, 523, 954, 978, 1034, 1059; `waitlist_handlers.go` 85, 112; `invoice_handlers.go` 72; `billing_handlers.go` 142; `sales_handlers.go` 326; `checkout_handlers.go` 24; `action_item_handlers.go` 54 | Task 2 (table below) |
| `application_handlers.go` 356 (`GetPermitView`) | Task 2: 404 unless admin |
| `action_item_handlers.go` 25, `messaging_handlers.go` 231/250, `inbox_handlers.go` 67/89 | Already answer empty or 404. Rename only |
| `application_handlers.go` 83 (`Apply`), `shop_handlers.go` 57 | Keep the branch; use `ensureRecord` (task 1) |
| `auth_handlers.go` 27 (`meFrom`) | Task 4: realm from the tenant |
| `admin_navigation.go` 77 | Rename; actor id valid only with a record |
| `test_login_handlers.go` 142 | Rename; keep (the picker lists records) |
| `identity.go` 51 | Rename to `HasTownRecord` (task 1) |

## 4. Endpoints that change

"Old" is the answer for a signed-in person with no record in the town. All 401 declarations stay in the spec (they still mean "no session"); update their description text. No response schema is added, so `make generate` changes comments only.

| # | Path | Operation id | Old answer | New answer |
|---|---|---|---|---|
| 1 | GET `/applications/mine` | listMyApplications | 401 | 200 `[]` |
| 2 | GET `/permits/mine` | listMyPermits | 401 | 200 `[]` |
| 3 | GET `/invoices/mine` | listMyInvoices | 401 | 200 `[]` |
| 4 | GET `/charges/mine` | getMyCharges | 401 | 200 `[]` |
| 5 | GET `/me/account` | getMyAccount | 401 | 200 zero account (not allowed, 0 due, 0 open) |
| 6 | GET `/permits/{id}` | getMyPermit | 401 | 404 |
| 7 | GET `/permits/view/{key}` | getPermitView | 401 (non-admin) | 404 (non-admin) |
| 8 | POST `/permits/{id}/renew` | renewPermit | 401 | 404 |
| 9 | POST `/applications/{id}/read` | markApplicationRead | 401 | 404 |
| 10 | GET `/applications/{id}/messages` | listApplicationMessages | 401 | 404 |
| 11 | POST `/applications/{id}/messages` | postApplicantMessage | 401 | 404 |
| 12 | POST `/applications/{id}/withdraw` | withdrawApplication | 401 | 403 (not the owner) |
| 13 | POST `/applications/{id}/accept` | acceptProposal | 401 | 403 |
| 14 | POST `/applications/{id}/decline` | declineProposal | 401 | 403 |
| 15 | POST `/applications/{id}/accept-offer` | acceptOffer | 401 | 403 |
| 16 | POST `/applications/{id}/decline-offer` | declineOffer | 401 | 403 |
| 17 | POST `/invoices/{id}/checkout` | startInvoiceCheckout | 401 | 404 |
| 18 | GET `/invoices/{id}/payment-options` | getInvoicePaymentOptions | 401 | 404 |
| 19 | GET `/checkout/status` | getCheckoutStatus | 401 | 404 |
| 20 | POST `/checkout/cancel` | cancelCheckout | 401 | 404 |

Already correct, only renamed or tested: `GET /me/action-items`, `GET /me/messages`, `POST /me/messages/{id}/read`, `GET /me/inbox`, `GET /me/inbox/count`, `POST /applications` (apply), `POST /purchases` (shop).
Not changed (identity-owned, no record needed): vessels, insurance, photos, vessel threads and timeline, profile, documents.
Count: **20 endpoints change**: 5 reads now answer empty (rows 1-5), 10 answer 404 (rows 6-11, 17-20) and 5 answer 403 (rows 12-16).

Other endpoint behavior changes caused by the model (access, not the record):
- Every `/admin/*` route except the console group and the four shared routes: a super user without a grant now gets 403 (task 4).
- `POST /admin/users`: now promotes an existing record; new 409 for the last admin on `POST /admin/users/{id}/deactivate` (task 3).
- `POST /auth/register`: no tenant required, creates no record (task 7).
- `GET /auth/memberships`: lists only admin or activity towns (task 6).
- `GET /auth/me`: `realm` follows the request, `permissions` is empty for a super user without a grant (task 4).

## 5. The data: nobody loses their last way in

The change takes effect at deploy. A super user who runs a town without an admin row loses admin access there. Check and fix BEFORE the promotion to `master`. Run the SQL as the migration owner (superuser), because `users` forces RLS and `harbor_app` reads one town only.

```sql
-- A. Towns with no active admin at all. Fix each one before the release.
SELECT t.slug FROM tenants t
WHERE NOT EXISTS (SELECT 1 FROM users u WHERE u.tenant_id = t.id AND u.role = 'admin' AND u.status = 'active');

-- B. Active super users with no admin row in a town (the access that goes away).
SELECT i.email, t.slug
FROM identities i CROSS JOIN tenants t
WHERE i.is_platform_admin AND i.status = 'active'
  AND NOT EXISTS (SELECT 1 FROM users u WHERE u.identity_id = i.id AND u.tenant_id = t.id
                  AND u.role = 'admin' AND u.status = 'active');

-- C. Where a super user acted as staff without a record (evidence of real use).
SELECT t.slug, f.actor_name, count(*) AS rows, max(f.created_at) AS last_seen
FROM activity_feed f JOIN tenants t ON t.id = f.tenant_id
WHERE f.actor_kind = 'staff' AND f.actor_user_id IS NULL
GROUP BY 1, 2 ORDER BY 1, 2;
```
(Check the column name `created_at` against `schema.sql` before running.)

Runbook:
1. Staging first: run A, B, C. For each row of C that Arel wants to keep, grant: console -> the town -> "Add me as admin". The existing `POST /admin/users` already works for a person who has no record, so on PRODUCTION Arel can do this before the new code deploys. If he already has a `user` record in a town, use the new promotion (task 3) on staging first, or run the SQL `UPDATE users SET role='admin' WHERE id=... AND tenant_id=...` as the owner.
2. Re-run A: it must return zero rows on staging and on production. Arel is the super user on both, so he grants himself on the towns he runs. Pete is a super user too; ask whether he runs a town.
3. Validate on staging: sign in as the super user at `/ptown` without a grant (sees the resident view, no "Manage harbor"), grant, sign in again (admin menu, no Platform group), and at the root (console).
4. Put A, B and the grants in the promotion PR body as a production step (convention in `git-and-release.md`). After the release, run A again on production.
5. Rollback is a Railway redeploy of the previous build. No data changed except the grants, which the old code ignores.

## 6. Risks

| # | Risk | Mitigation |
|---|---|---|
| R1 | Lockout of a town or of Arel at deploy | Section 5 queries and grant before promotion. Task 3 adds the last-admin guard for deactivate (role change already has it). |
| R2 | The router move in task 4 drops a middleware by mistake and exposes a console route | The test `TestSuperUserSeesATownAsAnyUser` calls every console route as a town admin and as a person (403). Also add a table test that walks the chi router (`chi.Walk`) and asserts that every `/admin/*` route is behind `RequireAdmin`, `RequireStaffOrPlatform` or `RequireSuperAdmin`. |
| R3 | Deactivated record: lazy create hits the unique key | `ErrRecordDeactivated` (finding 3) and the test in task 1. |
| R4 | A reader returns `uuid.Nil` into a service that treats Nil as "all" | Readers short-circuit before the service call. The no-record e2e test asserts empty results with other people's data present. |
| R5 | Existing tests register an account and then read `users` (task 7) | Task 7 is last and separable. Count of affected tests: grep `auth/register` in `*_test.go` (expect about 10 files). |
| R6 | Web caches `me` per town; after a grant the menu does not change until reload | The grant happens in the console at the root; the town context loads `/auth/me` fresh on entry (`switchContext`). Add a test in `ContextShell.moves.test.tsx` if the cache is shared. |
| R7 | The shop's separate transaction can leave a record without a sale | Unchanged behavior; the record is harmless. Do not widen scope. |
| R8 | Docs and security statements go stale | Task 8; the convention-12 checklist is part of each task. |
| R9 | `feed.Actor` signature change touches many files | Mechanical; compile errors list every site. |

## 7. Open decisions (recommendation first)

- **D1. What `/towns` lists.** Recommend: towns with an admin grant or with a permit or an application, plus the console row for a super user and a link to the map of all towns. Alternative: also every town the person ever opened (needs a table; no).
- **D2. Landing of a super user with grants.** Recommend `/towns` (both kinds of work in one place). Alternative: always the console.
- **D3. Rename the API names `Membership`, `/auth/memberships`, `MembershipList`, `GetMembership`, `MembershipID`.** Recommend NO in this issue (churn of 100+ lines, no behavior). People never see these names. Do it later if the code reads badly. Rename only `IsTenantMember`.
- **D4. Rename the table `users`.** Recommend NO. The foreign keys and RLS policies make it a large migration for no user gain.
- **D5. Role label.** Recommend "Customer" for role `user` in admin screens. Alternatives: "Resident", "Person". "Customer" matches invoices, accounts and sales; the admin list already holds people who only bought.
- **D6. Should a super user be able to read a town's admin list from the console (`GET /admin/users?tenantSlug=`)?** Recommend yes for role `admin` only, because the console needs it to grant and to show who administers a town. Limit the slug branch to `role=admin` in `ListAdmins` so customer data stays closed. (Today it returns all roles.)
- **D7. Sign-up without a record (task 7) in this issue or the next.** Recommend this issue but a separate commit group. It matches "no membership", and it is the largest test churn.
- **D8. Does the super user get a "Add me as admin" button or only the email form?** Recommend the button (one click, audited, no typing mistakes).
- **D9. The deactivated-record message.** Recommend: apply answers "This account cannot apply in this town. Contact the harbor office." Confirm the wording with Arel.
- **D10. Break-glass.** A super user with no grant can still grant himself in the console, so he is one audited click from admin. Recommend keeping it: the audit row `platform.town_admin.grant` is the control. Ask whether Arel wants a second approver (no, recommended for now).


## Decided on 2026-11-09

- D1, D3, D4, D5, D6, D7, D8, D9: the recommendation.
- D2: a super user lands on the platform console after sign-in, with or without town grants.
  Arel's first description: "A super admin gets to the super admin page with quick links to get
  to individual harbors." The console lists the towns where the super user has a grant.
- D10: the recommendation (the audited self-grant). It is flagged to Arel, because his rule says
  a super admin has no town admin without a grant, and the self-grant is that grant.
