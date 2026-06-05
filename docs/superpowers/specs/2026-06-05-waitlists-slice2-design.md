# Permit Waitlists — Slice 2: waitlist + offer cycle

**Date:** 2026-06-05
**Status:** Design (approved to write spec)
**Program:** "Applying for a permit" — Slice 1 (apply→grant) is **shipped**. This is **Slice 2**.
Slice 3 (payments, incl. the waitlist-maintenance fee) builds on this.

## 1. Summary

Add a **per-permit-type waitlist** with the municipal "offer cycle." When a permit type is
full, applications go on an ordered (FIFO) waitlist; when a spot frees, the harbormaster (HM)
offers it to the top of the list; that applicant **accepts** (→ granted) or **declines** —
either staying on the list with their position preserved, or leaving. On any decline the
system **auto-advances** to the next person until someone accepts.

Built on the Slice 1 lifecycle (`internal/applications`, `permit_applications`, the
`permit_types` catalog, statuses `submitted → under_review → approved → granted` + proposed/
rejected/withdrawn). This slice adds two statuses (`waitlisted`, `offered`), a per-type
`waitlist_open` flag, and a `waitlisted_at` ordering timestamp.

**Out of scope (Slice 3):** any **fee** — including the fee for holding a waitlist position.
The motivation ("you may be buying a spot on a years-long list") is real, but the money is
Slice 3. Also out of scope: HM manual reordering of the waitlist (FIFO only here), and any
automatic "capacity" counting (full = the HM's judgment, expressed by opening the waitlist).

## 2. Goals / non-goals

**Goals**
- A boater can be on a permit type's waitlist and see their live position ("#N").
- While a type's waitlist is **open**, new applications for it auto-join the waitlist.
- The HM can waitlist an application, open/close a type's waitlist, and **offer** the open
  spot to the top of the list.
- An offered applicant can **accept** (→ granted), **decline-but-stay** (position preserved),
  or **decline-and-leave**. Any decline **auto-advances** to the next applicant.
- FIFO position auto-shifts up when anyone ahead is granted or leaves.
- Moorings (the built-in Mooring permit type) participate like any other type.

**Non-goals (this slice)**
- No fees (Slice 3). No HM drag-reordering. No capacity numbers. No SMS (email only).
- No change to the Slice 1 apply form beyond the auto-waitlist routing.

## 3. Locked decisions (with the user)
1. **Scope:** one FIFO waitlist **per permit type**.
2. **Open + auto-join:** a per-type `waitlist_open` flag the HM controls; it is **also set
   implicitly** the first time the HM waitlists an application of that type. While open, new
   applications for that type are placed directly on the waitlist.
3. **Ordering:** **FIFO** by `waitlisted_at`; computed live; preserved on decline-but-stay.
4. **Offer cycle + auto-advance:** the HM offers the top; on any decline the **system**
   auto-offers (and emails) the next, until someone accepts.

## 4. Data model

### 4.1 `permit_types` (extend)
- `+ waitlist_open boolean NOT NULL DEFAULT false`.

### 4.2 `permit_applications` (extend)
- `+ waitlisted_at timestamptz` (nullable; set when the application enters `waitlisted`;
  **preserved** across decline-but-stay so position is kept; cleared/irrelevant once granted/
  withdrawn).
- `status` CHECK adds `waitlisted` and `offered`:
  `submitted | under_review | approved | proposed | granted | rejected | withdrawn | waitlisted | offered`.

### 4.3 Position (computed, not stored)
Position of a waitlisted/offered application =
`rank() OVER (PARTITION BY permit_type_id ORDER BY waitlisted_at)` among the tenant's
applications whose status ∈ {`waitlisted`,`offered`} for that `permit_type_id`. The
currently-`offered` person sits at the top (position 1). One read query returns
`(application_id, position, waitlist_size)`.

### 4.4 Migration
Single migration (0026): add the two columns + a `waitlisted_at` index
(`permit_type_id, waitlisted_at`) for ordering; widen the status CHECK. Down reverses
(drop columns/index, restore the Slice-1 CHECK — first `UPDATE` any `waitlisted`/`offered`
rows in **both** `permit_applications.status` **and** `permit_application_events`
`from_status`/`to_status` to `under_review` so the narrower CHECK doesn't reject them and the
events table carries no orphan status strings, mirroring the 0025 mooring-rows lesson).
Seed/backfill: none (new columns default sensibly).

## 5. Lifecycle / state machine

New transitions added to `allowed` (`statemachine.go`):
- `submitted → waitlisted`, `under_review → waitlisted` (HM waitlists; also the entry point
  for an auto-waitlisted new application, which is *created* directly as `waitlisted`).
- `waitlisted → offered` (HM offers the top, or the system auto-offers the next).
- `offered → granted` (accept, **non-mooring** types — direct grant, see §6.3).
- `offered → approved` (accept, **mooring** type — off the waitlist, awaiting the HM to
  finalize placement + permit number in the workspace; the existing `approved → granted`
  then completes it).
- `offered → waitlisted` (decline-but-stay; `waitlisted_at` unchanged).
- `offered → withdrawn` (decline-and-leave).
- `waitlisted → withdrawn` (applicant leaves), `waitlisted → rejected` (HM removes),
  `waitlisted → under_review`/`approved` (HM pulls back into normal review — optional but
  cheap; include `waitlisted → under_review`).

`offered` is distinct from the existing `proposed` (counter-proposal of a *location* during
active review). `offered` = "your waitlist turn is up."

## 6. Backend (`internal/applications`)

### 6.1 Auto-waitlist on submit
In `Submit`: after resolving the permit type, if `permit_type.waitlist_open` is true, create
the application directly as `waitlisted` (set `waitlisted_at = now()`), skipping the normal
`submitted` path. (Spatial validation for moorings still runs — a waitlisted mooring app can
still carry a requested point; placement is finalized at grant.) Field-value validation
unchanged. The initial event for an auto-waitlisted app is written `to_status = waitlisted`
(from NULL) — **not** a `submitted → waitlisted` hop (that hop never happened). Email:
"you're on the waitlist for {Type} — position #N."

### 6.2 HM actions
- `Waitlist(appID)` — transition `submitted|under_review → waitlisted`, set `waitlisted_at`,
  and set the type's `waitlist_open = true` (implicit open). Event + email. The flag flips for
  **future** submissions only — already-`submitted` applications are **not** retroactively
  swept onto the waitlist (no sweep; YAGNI).
- `SetWaitlistOpen(permitTypeID, open bool)` — explicit toggle (also exposed in the builder).
- `Offer(appID)` — transition `waitlisted → offered`; email the applicant "a spot is
  available — accept or decline." (Convenience `OfferNext(permitTypeID)` = offer the current
  top waitlisted application.)

### 6.3 Applicant actions (own application only; `ErrNotOwner` → 403)
- `AcceptOffer(appID)` — branch on the permit type's `spatial_mode` (read via the existing
  `GetPermitTypeGrantInfo` query the grant path already uses — **not** re-derived from the
  mooring-only nullable `kind`): `mooring` → `offered → approved` (HM finalizes in the
  workspace); else `offered → granted` reusing the Slice 1 grant path (creates the `permits`
  row; spots/none by mode). For moorings, acceptance routes the HM to the
  workspace to finalize placement, OR accept-then-grant — see §7; the *state* goes to granted
  via the existing grant logic when the HM completes it. (Decision: accept moves to a
  grantable state; the actual permit creation uses the existing grant. To keep it simple,
  **accept performs the grant directly for non-spatial/`spots`/already-placed apps; mooring
  apps on accept go to `approved` so the HM finalizes placement+permit number in the
  workspace.** See §9 open-question resolution.)
- `DeclineOffer(appID, stay bool)`:
  - `stay=true` → `offered → waitlisted`, `waitlisted_at` **unchanged** (position kept).
  - `stay=false` → `offered → withdrawn`.
  - **Then auto-advance:** find the next `waitlisted` application for the same type by FIFO
    and `Offer` it (status→offered + email). If none remain, no-op. All in one tx.

### 6.4 Reads
- Application DTOs (`/applications/mine`, admin queue/detail) gain `waitlistPosition`
  (int, only when status ∈ {waitlisted, offered}; null otherwise) + `waitlistSize` (M in
  "#N of M" = the count of {`waitlisted`,`offered`} applications for that permit type,
  consistent with the §4.3 position partition).
- `GET /admin/waitlist?permitTypeId=` → the ordered waitlist for a type (position, applicant,
  status, waitlisted_at).

### 6.5 Endpoints
- Admin: `POST /admin/applications/{id}/waitlist`, `POST /admin/applications/{id}/offer`,
  `POST /admin/permit-types/{id}/waitlist-open` `{open}`, `GET /admin/waitlist?permitTypeId=`.
- Applicant: `POST /applications/{id}/accept-offer`, `POST /applications/{id}/decline-offer`
  `{stay}`.

### 6.6 Email (branded, `internal/email`)
Waitlisted confirmation (position), offer notification (accept/decline CTA → `/applications`),
grant confirmation (reuse Slice 1). Auto-advance sends the next offer email. Best-effort.

## 7. Web

- **Boater `/applications`:** waitlisted apps show "Waitlisted — #N of M ({Type})". An
  `offered` app shows a highlighted card with **Accept**, **Decline (stay on list)**,
  **Decline (remove me)**. Accept on a mooring app routes into the existing map flow / shows
  "the harbormaster will finalize your mooring"; non-mooring accept → granted confirmation.
- **HM `/admin/applications`:** a **Waitlist** action on `submitted`/`under_review` apps; for
  a type with an open waitlist, a **Waitlist** view (ordered list with positions) + **Offer to
  next**; an **Open/close waitlist** toggle (on the permit-type builder `AdminPermitTypes` and/
  or the queue). An `offered` app shows "awaiting applicant response."

## 8. Testing
- Lifecycle unit tests for every new transition (legal/illegal).
- e2e: open a type's waitlist → a new application auto-waitlists with position 1; a second →
  position 2; HM offers top → applicant accepts → granted + the second shifts to position 1;
  decline-stay preserves position + auto-offers the next; decline-leave withdraws + auto-
  offers next + the waitlist shrinks; non-owner accept/decline → 403; the Slice-1 mooring/
  generic flows stay green.

## 9. Risks & open-question resolution
- **Accept → grant for moorings needs placement.** Resolution: `accept-offer` on a mooring
  application transitions it to `approved` (off the waitlist, awaiting HM finalization in the
  map workspace, where the existing grant assigns the mooring + permit number). For
  `none`/`area`/`spots` types, `accept-offer` performs the grant directly (permit number can
  be set by the HM later if blank). This keeps moorings using the proven workspace grant.
- **Auto-advance concurrency:** the decline + next-offer happen in one `WithTenantTx`; the
  "next" is selected `FOR UPDATE`-style by FIFO to avoid double-offer races.
- **`waitlist_open` + auto-join interplay with spatial validation:** an auto-waitlisted
  mooring application still validates its requested point at submit (so it's a valid
  placement when its turn comes); spots availability is *not* reserved while waitlisted
  (re-checked at grant).
- **Position correctness across decline-stay:** never mutate `waitlisted_at` on decline-stay;
  covered by an e2e asserting the position is unchanged.

## 10. Files (indicative)
- `backend/migrations/0026_waitlists.{up,down}.sql`; `sqlc.yaml`.
- `backend/queries/{applications,waitlist}.sql` (waitlisted_at writes, position query, waitlist read).
- `backend/internal/applications/{statemachine,service,waitlist}.go`; `email.go`.
- `backend/internal/permits/service.go` (waitlist_open toggle); OpenAPI + regen; api handlers + router.
- `web/src/pages/{MyApplications,AdminApplications,AdminPermitTypes}.tsx`.
- `CLAUDE.md` (Applications section: waitlist + offer cycle).

## 11. Definition of done
With a type's waitlist open, a new application auto-waitlists and the boater sees its
position; the HM offers the top; accepting grants a permit (mooring via workspace, others
directly); declining either preserves the position (stay) or removes the applicant (leave)
and the next person is auto-offered; FIFO positions shift correctly throughout — all while the
Slice-1 apply→grant flow and the mooring suite stay green. CLAUDE.md updated in the same change.
