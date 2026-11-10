# Issue #15: A town admin creates a person with a phone number or an email

> Plan written against branch `town-map` (PR #270, HEAD a80a113). Nothing was edited in the repository.
> Build only after #270 is on `staging`. Migration numbers assume the next free number is 0112 (last is 0111).

**Goal.** A harbormaster opens the People page, adds a person with a name and a phone number (or an email, or both), switches on "May buy on account", and sells ice to that person on account at the counter. The person needs no email and no computer. The person cannot sign in until an email is added. No text message is sent (that is #284).

**Architecture.**
- `identities` stays the one global account. `email` becomes nullable. A new `identities.phone` column holds an E.164 number. A CHECK says every identity has an email or a phone.
- A town keeps its internal record (`users`) through `auth.EnsureTownRecordTx`. The account fields stay on that record (`users.account_allowed`, `users.account_limit_cents`).
- One new operation, `POST /admin/people` (`createPerson`), does it all in ONE tenant transaction: find or create the identity, create the town record, set the account fields, write the audit row and the Logbook row.
- Screens read the email from `identities`. For a phone-only person the API returns `email: ""` (empty string, not null) so no generated type and none of the 83 web `.email` reads change. A web helper `personLabel()` picks name, then email, then phone.
- SQL queries keep Go `string` types by selecting `COALESCE(i.email, '')::text AS email`. A guard test refuses a bare `i.email` select. This avoids 68 pointer changes. The broadcast code already skips an empty email (`messaging/service.go`: `if p.Email == ""`), so "empty means none" is the existing convention.

**Tech stack.** Go 1.x + chi + sqlc + pgx + PostGIS tests; OpenAPI (`make generate`); React + Vitest + RTL + MSW; `scripts/check.sh` before every push.

**Words.** A non-admin person is a "Customer". Never "member". The page says "New person".

---

## What exists today (checked in the code)

- `identities.email text NOT NULL UNIQUE` (`backend/internal/db/schema.sql` line 574, 589). No phone column.
- `users.email text NOT NULL`, `UNIQUE (tenant_id, email)`, a dead copy. `db/users_email_guard_test.go` refuses queries that read it for output. Only `CreateMembership`, `CreateUser`, `ListUsers` touch it.
- `CreateMembership` (queries/auth.sql) takes `Email`. `EnsureTownRecordTx` (`auth/town_record.go`) passes `ident.Email`.
- `AdminUsers.tsx` (People page) only has "New admin email" and "Add admin". It calls `POST /admin/users` (`createAdmin`) -> `auth.CreateTenantAdmin` -> `ensureIdentityID(email)`, which also emails a set-password link.
- `PUT /admin/users/{id}/account` (`setCustomerAccount`) -> `sales.SetAccount` sets allowed and limit, audits `member.account`. It needs only the admin role (`adminTenant`). `POST /admin/sales` needs permission `sales.record` (`router.go:319`).
- `GET /admin/users` lists town records only. `CustomerSearch` (`web/src/people/CustomerPicker.tsx`) filters that list in the browser on `displayName + email`. `SellPage` loads the list once and reads `customer.displayName || customer.email`.
- Phone today: only `identities.profile_values.phone` (built-in profile field "phone", optional, `profile/catalog.go`), shown by `ContactDetails`, read for broadcasts (`messages.sql:62`), and set by "Issue a permit" from its `phone` field.
- Issue a permit (`applications/issue.go`): a new customer needs `email` (`ErrBadRequest` when empty); `Submit` makes the identity; `sendWelcome` emails them.
- Feed: `member.created` kind exists (`feed/kinds.go:122`); `auth.recordMember` writes it but its sentence says "as an admin".

## Decisions (from Arel, and my recommendations)

| # | Decision | Recommendation |
|---|---|---|
| D1 | Phone-only person cannot sign in; no text sending | Decided. |
| D2 | `identities.email` nullable | Keep `UNIQUE (email)`: Postgres allows many NULLs. Store `NULL`, never `''`. |
| D3 | `identities.phone` | `text`, E.164, CHECK `phone ~ '^\+[1-9][0-9]{7,14}$'`. **Not unique.** A husband and wife often share one phone ("my wife does all that stuff"). A plain index supports the lookup. When #284 adds text sign-in, it adds a unique index on VERIFIED phones then. |
| D4 | Identity needs a contact | CHECK `email IS NOT NULL OR phone IS NOT NULL`. |
| D5 | `users.email` for a phone-only person | `DROP NOT NULL`; write `NULL`. The unique `(tenant_id, email)` allows many NULLs. Dropping the dead column is a later cleanup (out of scope). |
| D6 | Phone vs profile "phone" field | **Same value.** `identities.phone` is canonical. Migration 0113 moves normalizable `profile_values.phone` values to it and removes the key. `GetProfile` returns `identities.phone` as the `phone` value; `SaveProfile` normalizes it and writes the column. A legacy value that does not normalize (for example text "call after 5") stays in `profile_values.phone` and shows until replaced. |
| D7 | Existing email on create | Reuse that identity. Never overwrite its name or phone (set the phone only when empty). Create the town record when missing. Return `existingAccount: true`. The response shows the name only when the person already had a record in THIS town; otherwise it echoes what the admin typed. No other town's data is returned. |
| D8 | Existing phone on create | Phone is not unique, so it never links accounts. If a record in THIS town has the same phone, return 409 `field: phone` "A person in this town already has this phone number: <name>. Open that person, or add this one anyway." The form then offers "Add anyway" (`allowDuplicatePhone: true`). The check reads only this town (RLS). |
| D9 | Permission | **Admin role only** (same as `createAdmin` and `setCustomerAccount`). No new permission. Creating a person is not a sale. The sale itself still needs `sales.record`: say so in the test data. Account fields in the same form need no extra permission (matches `setCustomerAccount`). |
| D10 | Add email later | Harbormaster adds it on the person page. Only when the person has no email. Changing an existing email stays out of scope (account-takeover risk). |
| D11 | Email belongs to another account when adding | Refuse 409 `field: email` "That email already belongs to an account. Ask the person to sign in with it. Accounts are not merged." No merge. |
| D12 | Invoice by email to a person with no email | Allowed. No email is sent. Pay-on-phone sale is refused (400 `settlement`). |
| D13 | Issue a permit "+ New customer" | Reuse the new form (embedded) and then issue with `customerUserId`. Keep the old `email` path for compatibility. |

---

## All places that assume a non-null email (the largest risk)

Found with `grep -rn "i\.email\|identities.email" backend/queries` (68 sites in 21 files) and `grep -rn "Email string" backend/internal/db/gen` (about 90 fields in 21 generated files).

**Queries to switch to `COALESCE(i.email, '')::text AS email`** (`backend/queries/`): `accounting.sql` (3), `action_items.sql` (4), `activity.sql` (7), `applications.sql` (5), `auth.sql` (4: `GetUserByID`, `ListTenantAdmins`, `ListTenantUsers`, others), `charges.sql`, `compliance.sql` (3), `granted_permits.sql` (4), `identities.sql` (`GetIdentityByID`, `CreateIdentity` returns), `inbox.sql` (6), `inventory.sql`, `invoices.sql` (3), `messages.sql` (2, includes recipient order `lower(COALESCE(NULLIF(display_name,''), email))`), `payments.sql` (2), `purchase_tokens.sql`, `sales.sql` (5), `spatial.sql` (4), `test_login.sql` (6), `vessel_photos.sql` (4), `vessels.sql`, `waitlist.sql`.
Two queries must stay nullable and handle NULL in Go: `GetIdentityByEmail` / `GetIdentityForLogin` (filter `WHERE email = $1`; an empty input must never match: lower-case and reject empty first) and `CreateIdentity` (takes `*string` email, `*string` phone).

**Go code paths that use the email as a key, address, or label** (verify each; add a test where it can send mail or crash):
- `auth/service.go`: `LoginIdentity`, `Register`, `RequestSetPassword`, `ClaimLink`, `ResendVerification`, `SetPasswordFor`, `VerifyEmail`, `ensureIdentityID`, `CreateTenantAdmin`, `email()` (sender). Sign-in and reset are by email, so a phone-only person cannot match. `ClaimLink` / resend for a phone-only person must return the generic answer without sending.
- `auth/town_record.go` (`EnsureTownRecordTx` passes `ident.Email` -> must pass `*string`), `auth/middleware.go` and `identity.go` (`Identity.Email` is a plain string: fine, empty), `auth/feed.go` and `api/feed_actor.go`, `api/feed_people.go` (`feed.Or(displayName, email)`: add the phone as a third fallback in a new `feed.PersonName`), `auth/test_login.go`, `api/test_login_handlers.go` (test sign-in by email only).
- Anything that sends mail: `applications/email.go`, `applications/purchase_email.go`, `applications/messages.go`, `applications/waitlist.go`, `applications/issue.go` (`sendWelcome`), `messaging/service.go`, `vessels/chat.go`, `api/checkout_handlers.go`, `api/shop_handlers.go`, `api/finance_handlers.go`, `finance/stripe.go` (Stripe receipt email: omit when empty), `billing/accounting.go`, `sales/sale.go` (pay_on_phone). Central guard: `auth.Mailer.Send` (and `email_messages` insert) refuses an empty `To` with `ErrNoRecipient`; callers log and skip, never fail the action.
- `compliance/people.go`, `compliance/service.go`, `api/compliance_people_handlers.go`, `api/platform_handlers.go`, `platform/service.go`: the console people pages list identities. Show phone when email is empty.
- Tables that copy an email as `NOT NULL`: `admin_audit_log.actor_email` (actor is always an admin with an email: safe), `broadcast_recipients.email` (written from the query's `''`: safe), `email_messages.recipient_email` (never written for a skipped send), `compliance_*.person_email default ''` (safe). No change needed; a test proves each.
- SQL function `identity_memberships(uuid)` and the chooser (`ListMemberships`): do not read the email. Confirm in the migration test.
- Web: 71 files mention email, 83 `.email` reads. With `email: ""` none breaks, but these show a blank label and must use `personLabel`: `AdminUsers.tsx`, `people/CustomerPicker.tsx`, `people/PersonHeader.tsx`, `people/PersonPage.tsx`, `people/display.ts`, `sales/SellPage.tsx`, `issue/IssuePermitPage.tsx`, `record/ApplicantCard.tsx`, `messages/ComposeMessage.tsx`, `vessels/VesselPeople.tsx`, `vessels/VesselPage.tsx`, `compliance/ProgramPage.tsx`, `nav/AppLayout.tsx`. Find the rest with `grep -rn "\.email" web/src`.

---

## File map

| File | Change |
|---|---|
| `backend/migrations/0112_identity_phone_optional_email.{up,down}.sql` | new |
| `backend/migrations/0113_identity_phone_from_profile.{up,down}.sql` | new |
| `backend/internal/db/schema.sql` | `make schema` |
| `backend/internal/db/migrate_identity_phone_test.go` | new (up, down, backfill) |
| `backend/queries/*.sql` (21 files above) | COALESCE sweep |
| `backend/queries/identities.sql`, `auth.sql`, `users.sql` | new and changed queries (below) |
| `backend/internal/db/identities_email_guard_test.go` | new guard |
| `backend/internal/phone/phone.go`, `phone_test.go` | new: `Normalize`, `Format` |
| `backend/internal/auth/person.go`, `person_test.go` | new: `CreatePerson`, `SetPersonContact` |
| `backend/internal/auth/mailer.go` | refuse empty `To` |
| `backend/internal/auth/town_record.go` | nullable email copy |
| `backend/internal/sales/accounts.go` | extract `SetAccountTx` |
| `backend/internal/sales/sale.go` | pay_on_phone needs email |
| `backend/internal/feed/` | `PersonName`; kind text for `member.created` and `member.contact` |
| `backend/internal/profile/service.go` | phone <-> `identities.phone` |
| `backend/internal/applications/issue.go` | no-email customer: skip emails |
| `backend/internal/api/people_handlers.go`, `people_e2e_test.go` | new handlers |
| `backend/internal/api/admin_handlers.go` | `AdminUser.phone`; empty email |
| `openapi/openapi.yaml`, `packages/core` | generated |
| `web/src/lib/phone.ts` + test | new |
| `web/src/people/NewPersonForm.tsx` (+ test) | new, `embedded` capable |
| `web/src/people/display.ts` | `personLabel`, `personSubline` |
| `web/src/people/ContactDetails.tsx`, `PersonPage.tsx`, `PersonHeader.tsx` | phone, add email |
| `web/src/people/AddEmailForm.tsx` (+ test) | new |
| `web/src/people/CustomerPicker.tsx` | search phone, show phone, phone as new-customer seed |
| `web/src/pages/AdminUsers.tsx` | "New person" form + phone in rows |
| `web/src/sales/SellPage.tsx`, `web/src/issue/IssuePermitPage.tsx` | labels, embedded form |
| `internal/webui` `routeTable` | no new route (the form is on `/admin/users`); confirm |
| Docs | `docs/architecture/auth.md`, `people.md`, `sales.md`, `applications.md`, `finance.md` (invoice with no email), `docs/design-system/README.md` (form, phone formatting), `docs/roadmap.md` (#284 pointer) |

---

## Tasks (build order)

Each task ends with `scripts/check.sh` green. Commit messages end with `Refs #15`. Work on a branch from `staging` after #270 merges. Stage files by name.

### Task 1. Schema: optional email, phone column, and the query sweep

**Built on 2026-11-09.**

One task, because the schema change makes sqlc types nullable and the build breaks until the sweep is done.

**Tests first** (`backend/internal/db/migrate_identity_phone_test.go`, real PostGIS, pattern of `migrate_profile_test.go`):
- `TestMigration0112Up`: `identities.email` is nullable; `phone` exists; inserting an identity with neither email nor phone fails on `identities_contact_check`; two identities with `email NULL` and different phones succeed; two with the same phone succeed (not unique); a malformed phone (`5085550142`, `+0123`) fails `identities_phone_check`; `users.email` is nullable and two users in one tenant with `email NULL` succeed.
- `TestMigration0112Down`: with only emailed identities, down restores NOT NULL and drops `phone`. With a phone-only identity present, down fails with the message "identities without an email exist" (the down block raises; it never invents an email). Then the test deletes the row and down passes.
- `TestIdentitiesEmailGuard` (`identities_email_guard_test.go`, modelled on `users_email_guard_test.go`): fails when a query in `backend/queries` selects `i.email`/`identities.email` for output without `COALESCE(`. Allowed list: `GetIdentityByEmail`, `GetIdentityForLogin`, `CreateIdentity` with a reason each.
- Existing suite stays green (it proves the sweep).

**Implementation.**
- `0112 up`: `ALTER TABLE identities ALTER COLUMN email DROP NOT NULL; ADD COLUMN phone text; ADD CONSTRAINT identities_phone_check CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{7,14}$'); ADD CONSTRAINT identities_contact_check CHECK (email IS NOT NULL OR phone IS NOT NULL); CREATE INDEX idx_identities_phone ON identities (phone) WHERE phone IS NOT NULL; ALTER TABLE users ALTER COLUMN email DROP NOT NULL;`. No data change, no lock beyond a short one.
- Down as in the test. Run `make schema`; commit `backend/internal/db/schema.sql`.
- Queries: COALESCE sweep (list above). New or changed:
  - `GetIdentityByPhoneInTown` (`:many`, run inside `WithTenantTx`): `SELECT u.id, COALESCE(i.display_name,'')::text AS name FROM users u JOIN identities i ON i.id=u.identity_id WHERE i.phone = $1` (RLS limits it to this town).
  - `CreateIdentity`: params `email *string, phone *string, password_hash, display_name`.
  - `CreateMembership`: `email` becomes `*string` (nullable copy). Update the guard allow-list comment.
  - `SetIdentityPhone :exec` (`UPDATE identities SET phone=$2 WHERE id=$1`), `SetIdentityEmail :exec` (`SET email=$2, email_verified_at=NULL WHERE id=$1 AND email IS NULL`, `:execrows`), `GetIdentityByEmail` unchanged.
- `auth/mailer.go`: add `ErrNoRecipient`; `Send` returns it for an empty or whitespace `To`. Every sender logs `slog.Info("skipped: person has no email")` and goes on. Test in `mail_logging_test.go` style.
- `ListTenantUsers` also selects `COALESCE(i.phone,'')::text AS phone`.
- `make generate` is not needed here; run `sqlc generate`.

**Commands.** `sqlc generate && cd backend && go build ./... && go vet ./... && go test ./internal/db/... ./internal/auth/... ./internal/api/...`, then `scripts/check.sh`.

**Docs.** `auth.md` ("identities" section: email optional, phone, the two CHECKs, `users.email` nullable, the COALESCE rule and the guard).

**Commit.** `feat(auth): an account may have a phone number and no email` ... `Refs #15`.

### Task 2. Phone normalization (Go and web)

**Built on 2026-11-09.**

**Tests first.** `backend/internal/phone/phone_test.go` table: `508-555-0142`, `(508) 555 0142`, `1 508 555 0142`, `+1 508 555 0142` -> `+15085550142`; `+44 20 7946 0958` -> `+442079460958`; `555-0142` (7 digits), `123-456-7890` (area code starts with 1), empty -> `ErrInvalid` with the message "Enter a 10-digit phone number, for example 508-555-0142." `Format("+15085550142")` -> `(508) 555-0142`; non-US numbers return as stored. Same table in `web/src/lib/phone.test.ts`.

**Implementation.** `phone.Normalize(s string) (string, error)`: strip spaces, dots, dashes, parentheses; 10 digits (NANP: first digit of area code and exchange 2-9) or 11 digits starting with 1 -> `+1…`; a leading `+` then 8 to 15 digits -> keep. `web/src/lib/phone.ts` has `normalizePhone` (same rules; the server still decides, convention 6) and `formatPhone`.

**Commit.** `feat(people): normalize phone numbers to E.164` ... `Refs #15`.

### Task 3. Create a person: service and API

**Built on 2026-11-09.**

**Tests first** (`backend/internal/auth/person_test.go`, real DB, plus `backend/internal/api/people_e2e_test.go`):
1. Phone only: creates the identity (`email NULL`, `phone '+15085550142'`, no password), the town record (role `user`, `users.email NULL`), sets `account_allowed=true, account_limit_cents=50000`, writes one `admin_audit_log` row `member.created` and one `member.account` row, and one Logbook row (`member.created`, summary "<admin> added <name> as a customer", link `/admin/users/<id>`). Response: `email: ""`, `phone: "+15085550142"`, `role: user`.
2. Email only: identity with email, a set-password email is NOT sent (the harbormaster did not ask for sign-in; the person claims later via the normal reset). Decision: send nothing. Recommend this, because the fisherman's wife may not expect mail. A checkbox "Send a link to set a password" (default on when an email is typed) controls it; default on, matching `createAdmin`. Test both.
3. Both email and phone: both stored.
4. Neither: 400 `ErrorResponse{message:"Enter a phone number or an email address.", field:"phone"}`. Name empty: 400 `field: displayName`. Bad phone: 400 `field: phone`. Bad email: 400 `field: email`. Limit negative or above 100000000 cents: 400 `field: limitCents` (same text as `SetAccount`).
5. Existing email: reuse identity, keep its name and phone, `existingAccount: true`, creates the record in this town; a second create in the same town returns the same record, `existingAccount: true`, 200 (idempotent, no duplicate audit row). Name returned only if the record existed here; a test with an identity that has a record only in another town returns the typed name, not the stored one.
6. Same phone in this town: 409 `field: phone` naming the person; with `allowDuplicatePhone: true` creates a second identity. A same phone in ANOTHER town does not conflict (RLS).
7. A blocked (deactivated) record: 409 "This person is blocked in this town. Unblock them first." (`ErrRecordDeactivated`).
8. Non-admin, anonymous: 403 / 401. A platform super user without an admin grant: 403. Wrong tenant is impossible (tenant comes from the URL, convention 4).
9. Atomicity: a failing audit write rolls back identity, record and account.
10. Feed failure never fails the action (`feed.Guard` test pattern).
11. Auth guard: `go test ./internal/db -run Guard` still green.

**Implementation.**
- `openapi.yaml`: `POST /admin/people`, `operationId: createPerson`, tag as `/admin/users`. Schemas `CreatePersonRequest {displayName (required), email?, phone?, accountAllowed (bool, default false), accountLimitCents? (integer, nullable; null = no limit), sendSetPasswordLink? (bool), allowDuplicatePhone? (bool)}` and `CreatePersonResult {person: AdminUser, existingAccount: bool}`. Responses 200, 400 (`ErrorResponse`), 401, 403, 409 (`ErrorResponse`). `AdminUser` gains `phone` (string, nullable) and the description of `email` says: empty when the person has no email. Run `make generate`.
- `sales/accounts.go`: extract `SetAccountTx(ctx, q, tid, member, actor, allowed, limit)` (validation + `LockMemberAccount` + `SetMemberAccount` + audit) from `SetAccount`; `SetAccount` calls it inside its tx. No behavior change; existing tests cover it.
- `auth/person.go`: `CreatePerson(ctx, actor, tid, base, in PersonInput, setAccount func(ctx, q, memberID uuid.UUID) error)`: inside ONE `WithTenantTx`: normalize/validate; look up the identity by email (`GetIdentityByEmail`) or create it (`CreateIdentity`, never a password); if phone given and the identity has none, `SetIdentityPhone`; duplicate-phone check (`GetIdentityByPhoneInTown`) unless allowed or the matched record is the same identity; `EnsureTownRecordTx`; call `setAccount` (the handler passes a closure that calls `sales.SetAccountTx`, so `auth` does not import `sales`); `recordMember(... "member.created", summary "added <name> as a customer")` only when the record was created; `auditMember(... "member.created")`. After commit, if an email was given, `sendSetPasswordLink` is true and the identity has no password: `issueIdentityToken` + `s.email(...)` as `CreateTenantAdmin` does. Fix `recordMember` so the sentence can differ by role (admin vs customer).
- `api/people_handlers.go`: `CreatePerson` handler: `adminTenant(ctx)` check (admin role), map errors to `ErrorResponse{message, field}` (convention 9), map `ErrRecordDeactivated` to 409.
- `feed.PersonName(displayName, email, phone)` = first non-empty; use it where `feed.Or(displayName, email)` appears (`feed_people.go`, `auth/feed.go`, `sales/feed.go`).

**Commands.** `make generate && cd backend && go test ./internal/auth/... ./internal/sales/... ./internal/api/... ./internal/feed/...`; `scripts/check.sh`.

**Docs.** `auth.md` ("Creating a person"), `people.md` ("Who is in a town's list": staff can create a record without a sign-in), `sales.md` (`SetAccountTx`), OpenAPI text.

**Commit.** `feat(people): a town admin creates a person with a phone or an email` ... `Refs #15`.

### Task 4. People page: the "New person" form

**Built on 2026-11-09.**

**Tests first** (`web/src/pages/AdminUsers.test.tsx` or `web/src/people/NewPersonForm.test.tsx`; Vitest + RTL + MSW; page integration style):
- Renders "New person" with fields Name, Phone, Email, a checkbox "May buy on account", and, only when checked, "Account limit (dollars, optional)".
- Submit with only a name: inline error "Enter a phone number or an email address." on the phone field (no network call). Bad phone: inline error from the server `field: phone` through `useFormErrors`.
- Phone only + account on + limit 500: POST body is `{displayName, phone:"508-555-0142", accountAllowed:true, accountLimitCents:50000}`; afterward the form collapses, the new person is shown first in the list with their phone, and a flash "Added <name>." (convention 18: add collapses the form and shows the new item). The "Set a password link" checkbox appears only when an email is typed.
- 409 phone duplicate: inline error plus "Add anyway" button that resends with `allowDuplicatePhone:true`.
- `existingAccount: true`: flash "This email already has an account. We added it to your town."
- `document.querySelectorAll("form form").length === 0` (convention 19).
- Platform realm (no tenant): the form is hidden (platform uses the "Add admin" flow).
- Keep the old admin add flow: rename the button to "Add admin" in a separate small section titled "Add an admin"; its existing tests stay green.

**Implementation.**
- `web/src/people/NewPersonForm.tsx` (`embedded` prop renders through `FormShell`, `onCreated(person)` callback), uses `TextField`, `Button`, `apiCall`, `useFormErrors`, `normalizePhone` for an early hint only. Dollars to cents with the shared money helper in `web/src/lib`.
- `AdminUsers.tsx`: section "New person" above the list (collapsed behind a "New person" button on narrow screens), list rows use `personLabel`/`personSubline` (phone when no email), the status line shows "no sign-in yet" instead of "unverified" for a person with no email.
- `people/display.ts`: `personLabel(u) = displayName || email || formatPhone(phone) || "Unnamed"`, `personSubline(u)`.
- Design system: document the form and the "no sign-in yet" label in `docs/design-system/README.md`.
- Page title already set (`usePageTitle("Users")`); `routeTable` unchanged. Check at 375 px and desktop on staging.

**Commands.** `cd web && npm run typecheck && npm test -- AdminUsers NewPersonForm`; `scripts/check.sh`.

**Commit.** `feat(people): New person form on the People page` ... `Refs #15`.

### Task 5. Find and sell to a phone-only person

**Built on 2026-11-09.**

**Tests first.**
- `CustomerPicker.test.tsx`: typing `5085550142`, `508-555-0142` or `(508) 555` finds the person by phone (digits-only compare); typing a name still works; the result row shows `personLabel` and the phone. A typed phone with no match offers "+ New customer: 508-555-0142" and calls `onNew({phone})`; a typed email calls `onNew({email})`.
- `SellPage.test.tsx`: pick a phone-only customer with `accountAllowed`; the settlement defaults to "Put on account"; "Pay on phone" is disabled with the text "This customer has no email."; POST `/admin/sales` succeeds and the result page names the customer by name (not a blank email).
- Go: `sales_test.go`: `RecordSale` with `settlement: account` for a person with `email NULL` succeeds, appends the account line, writes the feed row with the person's name; with `pay_on_phone` returns 400 `field: settlement` "This customer has no email address, so the invoice cannot be sent. Put it on account or take payment now."; a `paid` sale creates the invoice and sends no email, no error. `BillAccounts` for a no-email customer creates the invoice and skips the email (assert the mailer sees no send; the run result counts "not emailed: 1").

**Implementation.** `CustomerSearch`: `onNew` gets `{email?: string; phone?: string}` (update `IssuePermitPage` accordingly); the filter compares `normalizeDigits(search)` against `normalizeDigits(u.phone)` when the query has 3 or more digits. `ChosenCustomer` and `SellPage` use `personLabel`. `AdminUser.phone` comes from `ListTenantUsers`. Server: `sales/sale.go` refuses pay_on_phone without an email; invoice mailing helpers skip an empty recipient (central guard from Task 1 plus an explicit check so the result can say "not emailed"). The person page "Sell" link keeps `?customer=<id>`.

**Docs.** `sales.md` (customers with no email), `finance.md` (invoice with no email address: stays open, shown to staff, not emailed).

**Commit.** `feat(sales): find a customer by phone and sell to a person with no email` ... `Refs #15`.

### Task 6. Phone and email on the person page; add an email later

**Built on 2026-11-09.**

**Tests first.**
- Go (`person_test.go`, `people_e2e_test.go`): `PUT /admin/users/{id}/contact` (`setPersonContact`, request `{email?, phone?}`):
  - add an email to a phone-only person: sets `identities.email`, `email_verified_at NULL`, copies to `users.email`, writes audit `member.contact` and a Logbook row ("<admin> added an email for <name>"), sends ONE set-password email to the new address (assert mailer captures it, brand of the town), and the person can then use the reset flow and sign in after setting a password.
  - the email belongs to another identity: 409 `field: email` with the D11 text; nothing changes.
  - the person already has an email: 400 `field: email` "This person already has an email. It cannot be changed here." (even for the same value).
  - bad email 400; phone edit: normalized, stored, audited; clearing the phone of a person with no email: 400 "A person needs a phone number or an email address." (the CHECK, mapped before the DB error).
  - 403 for non-admin; 404 for an id not in this town.
- Web: `PersonPage.admin.test.tsx`: shows Phone (`tel:` link, formatted); a person with no email shows "No email. This person cannot sign in." with an "Add email" form (`AddEmailForm`, embedded, no nested form); submit calls the endpoint, flashes "Email added. A link to set a password was sent to <email>.", and the page updates in place with `SaveButton` semantics (convention 18). A 409 shows an inline error on the email field. A phone edit uses an inline edit with `SaveButton`.

**Implementation.** OpenAPI `PUT /admin/users/{id}/contact`, `setPersonContact`, schema `PersonContactInput`, returns `AdminUser`. `auth.SetPersonContact` in one `WithTenantTx`: resolve record -> identity (`resolveMemberIdentity`), `SetIdentityEmail` (`:execrows`, 0 rows means it already had one or a unique violation -> map `23505` on `identities_email_key` to the 409), `issueIdentityToken(kindSetPassword)` and send after commit. Rate limit follows the existing set-password limits. `PersonPage`/`PersonHeader`/`ContactDetails` read `phone` and the new empty-email state. The ProfileForm "phone" field now edits the same value (Task 7).

**Docs.** `auth.md`, `people.md` ("A person with no email").

**Commit.** `feat(people): add an email to a person so they can sign in` ... `Refs #15`.

### Task 7. One phone value: merge the profile field into the account

**Built on 2026-11-09 (migration 0113, `profile.SyncPhone`).**

**Tests first.**
- `migrate_identity_phone_from_profile_test.go` (0113): identities with `profile_values.phone` of `508-555-0142`, `(508) 555 0142`, `+44 20 7946 0958`, `call after 5`, `''`: afterward the first three have `identities.phone` in E.164 and no `phone` key in `profile_values`; the last two are untouched (`profile_values.phone` stays); an identity that already has a `phone` keeps it. Down: copies `identities.phone` back into `profile_values.phone` as stored (not clearing the column) and is idempotent.
- `profile/service_db_test.go`: `GetProfile` returns `identities.phone` as `phone` (falls back to the legacy text); `SaveProfile` with `phone:"508 555 0142"` writes E.164 to the column and not to `profile_values`; an invalid phone -> `ErrBadRequest` listing "Phone"; a blank phone does not erase an existing one (merge-not-blanks stays).
- `applications`: Submit with `Profile["phone"]` goes through the same path (issue form and apply form), proven by an existing e2e test updated.
- `messages.sql` recipient phone reads `COALESCE(i.phone, i.profile_values->>'phone', '')`.

**Implementation.** `0113` is a data migration only (idempotent `UPDATE` with the same regex as `phone.Normalize` for the US cases; international `+` numbers pass the CHECK). In `profile/service.go` and `applications/profile.go` (`loadProfileValues`, `mergeProfileNotBlank`) treat key `phone` like `full_name`: normalize and sync to the identity column. Web: `ProfileForm`/`DynamicField` unchanged (the key is still `phone`); `ApplicantCard` shows the formatted value.

**Docs.** `people.md` (phone is the account's phone), `auth.md`.

**Commit.** `feat(people): the profile phone is the phone of the account` ... `Refs #15`.

### Task 8. Issue a permit in person: create the customer with the new form

**Built on 2026-11-09. No `IssueResult.message` was added: the page knows the customer has no email.**

**Tests first** (`IssuePermitPage.test.tsx`, `applications/issue_test.go`, `api` e2e):
- "+ New customer" (from a typed email OR a typed phone, or no text) shows the embedded `NewPersonForm` (name, phone, email; the account switch is hidden here via a prop). Saving calls `POST /admin/people`, then the page chooses that person (`ChosenCustomer`) and the old email/name/phone inputs are gone. No nested form.
- Issue to a phone-only customer by `customerUserId`: payment `paid` and `waive` work; `invoice` works and no email is sent; the result page says "No email was sent. The customer has no email address." and does not say "We created their account and emailed them"; `newCustomer` is false (the person already existed).
- The legacy `email` path still works (existing tests).
- `issue.go`: `customerUnclaimed` returns false-safe for an empty email; `sendWelcome`, granted and invoice emails are skipped when the holder has no email (`SkipInvoiceEmail`, `SkipStatusEmail` true), with `IssueResult.message` noting it.

**Implementation.** `IssuePermitPage`: replace the email/name/phone block with the embedded form when "New customer" is chosen; keep `IssueRequest.email` in OpenAPI for compatibility but the page no longer sends it (note "deprecated" in the description; remove in a later change). `CustomerSearch.onNew` seed prefill from the typed email or phone.

**Docs.** `applications.md` ("Issue a permit in person": new customer through the shared form; no-email customer).

**Commit.** `feat(issue): create a customer by phone or email while issuing a permit` ... `Refs #15`.

### Task 9. Hardening and docs sweep

**Built on 2026-11-09. Also fixed the slow `AdminInventoryImport.test.tsx`.**

- Run the full `grep` list above one more time; add a Go test per mail sender that a person with no email never errors (`applications`, `vessels/chat`, `messaging`, `finance/stripe` receipts).
- Console and compliance people pages: show phone for a person without email (test in `compliance` and `platform` handler tests).
- Update `docs/roadmap.md` (#284 text sign-in; unique verified phone; drop `users.email`), `docs/design-system/README.md`, and the "Words" section: "Customer", "No sign-in yet".
- Final `scripts/check.sh`; move the issue per `docs/process/lifecycle.md` only after the deploy.

**Commit.** `chore(people): people with no email in every list and sender; docs` ... `Refs #15`.

---

## Acceptance criteria (for staging; a verifier who did not build it)

1. On the People page, a town admin sees a "New person" form with Name, Phone, Email and "May buy on account".
2. Submitting the form with a name and only a phone (`508-555-0142`) adds the person. The form closes. The person is at the top of the list with the phone shown as `(508) 555-0142` and the label "no sign-in yet".
3. Submitting with a name and no phone and no email shows an inline error on the form and creates nothing.
4. Submitting a malformed phone (`555-0142`) shows an inline error: "Enter a 10-digit phone number, for example 508-555-0142."
5. With "May buy on account" on and a limit of $500, the person page shows "May buy on account" on with the limit $500.00.
6. A new person with only an email is created too; the "Send a link to set a password" box is on by default; with it on, the email is received.
7. A new person with both an email and a phone stores both.
8. Adding a second person with the same phone in the same town shows a message naming the first person and an "Add anyway" button; "Add anyway" creates the second person.
9. Adding a person with an email that already has an account in another town adds a record in this town and shows "This email already has an account"; no name or phone of the other town appears.
10. A signed-in customer (not admin) cannot open the form; calling `POST /admin/people` as a customer returns 403.
11. On the Sell page, typing `5085550142` or part of the name finds the new person. Choosing them defaults to "Put on account"; "Pay on phone" is disabled with "This customer has no email."
12. Selling one Ice on account to the new person succeeds. The person page shows the unbilled amount. A second sale over the limit is refused with the limit message.
13. The Logbook shows "<admin> added <name> as a customer" and the account change. The admin audit log has `member.created` and `member.account` rows.
14. On the person page of a phone-only person, the page says "No email. This person cannot sign in." and offers "Add email".
15. Adding an email sends one set-password email to it. After the person sets a password, the person signs in and sees the town account with the Ice purchase.
16. Adding an email that belongs to another account is refused with "That email already belongs to an account." and nothing changes.
17. The phone can be edited on the person page and the change shows in the list and in the "Phone" field of the profile form (one value).
18. In "Issue a permit", "+ New customer" opens the same form; after saving, the permit issues to the new phone-only person with payment "paid"; "Pay online now" is not offered to a person with no email; no email is sent and the result page says so.
22. A super user cannot make an account with no email a super user: the console says "Add an email to this account before you make it a super user."
19. A phone-only person appears (by name, then phone) in the Logbook, the vessel list, messages recipients and invoices with no blank labels or errors.
20. Layout is correct at 375 px and at desktop width; the form has no nested `<form>`.
21. Existing sign-in, sign-up, password reset and "Add admin" still work (smoke test).

## Out of scope

- Sending text messages, text sign-in, phone verification (#284).
- Merging two accounts; changing an existing email; deleting a person.
- Making the phone unique; dropping the `users.email` column.
- Bulk import of people.
- Platform console creating customers.
- A new permission for creating people.

## Test data on staging

- Town: a staging town with a product "Ice" (price set) and an admin who holds `sales.record` (the verifier uses that admin; the permission is needed only for the sale).
- Names and numbers use the fictional range: "Test Fisherman 15" with phone `508-555-0142`; "Test Fisherman 15 Wife" with the same phone (duplicate case); "Test Account Limit 15" with phone `508-555-0143` and limit $5.00 (to prove the limit refusal with a $6 sale).
- An email address the verifier controls (for criteria 6, 15); a second email that already has an account in another staging town (criteria 9, 16).
- A non-admin customer login to prove criterion 10.
- Clean up: block, do not delete, the test people.

## Risks and open decisions

1. **Email-null sweep (highest risk).** Mitigations: COALESCE to `''`, the guard test, the central refusal of an empty recipient in the mailer, and a no-email test per sender. A missed sender fails the guard in review or shows as a logged "skipped". Open: confirm the `''` convention over `*string` (recommended: less churn).
2. **Phone not unique.** Recommended (shared household phone). The risk is duplicates; the town-scoped warning and "Add anyway" cover it. Open: Arel may prefer unique phone; if so, change D3 and D8 to "reuse the identity" (this leaks nothing, but two spouses cannot be two people).
3. **Existing-email reuse reveals that an email has an account** (admin gets `existingAccount: true`). `createAdmin` already behaves this way. Accepted. Alternative: always answer the same. Open.
4. **Down migration refuses** when phone-only people exist. Safe, but a rollback after launch needs a data fix. Open: accept.
5. **Profile phone merge (Task 7)** touches the applicant profile and messages. It can ship after Tasks 1 to 6 and 8 if time is short; until then, the person page shows two phone sources. Recommend doing it, to avoid two sources.
6. **Set-password email on create** defaults on. Open: Arel may want default off, because a harbormaster may type an email for a record only.
7. **Stripe receipts** for a no-email customer: confirm `finance/stripe.go` omits `receipt_email` when empty (Task 9 test).
8. **Who may add an email** is any town admin; attaching an email to a phone-only account gives that email's owner the account. The person was created by staff in this town, so the risk is the admin's honesty; it is audited (`member.contact`).
9. **Order with #270.** Rebase on `staging` after #270 merges; migration numbers may shift.

## Decided on 2026-11-09

The recommendations are taken: a phone is not unique (a warning names the person with the same
phone in this town, and the form offers "Add anyway"); the set-password email is on by default
when an email is typed; the form may say that an email already has an account; the 0112 down
migration refuses once phone-only people exist; Task 7 may ship after the other tasks; Task 9
tests that Stripe gets no `receipt_email` for a person with no email. Arel can change any of them.

## Added on 2026-11-09 (not in the first plan)

- **Contact lock.** A town admin changes the contact details of a person only when the account has
  no record in any other town and no password yet (migration 0114, `identity_in_other_towns`;
  `AdminUser.contactLockedReason`). The profile form and Issue a permit follow the same rule for
  the phone. Arel may change this rule.

## What is left

- Run `scripts/check.sh`, push, and verify each acceptance criterion on staging.
- Open decisions: a super user cannot be a phone-only account today (nothing refuses it);
  `feed.Actor` still takes name and email only, because an actor signs in with an email.
- Out of scope, as planned: text messages and text sign-in (#284), dropping `users.email`.
