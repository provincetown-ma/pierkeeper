# Capacity-driven Waitlists — design

**Date:** 2026-06-06
**Status:** Design (approved to write spec)
**Builds on:** Slice 2 (waitlist + offer cycle) and Slice 3 (waitlist fee). This replaces the
single `permit_types.waitlist_open` boolean with a capacity-aware policy so the harbormaster
(HM) controls *when* a waitlist starts and what "full" means.

## 1. Summary

A permit type gets two independent settings: a **capacity** (how many can be sold → defines
"full") and a **waitlist policy** (what happens at/over capacity). The server computes
availability and routes each new application accordingly: sell, **waitlist**, or **close
("sold out")**. A new **revoke** action frees a slot; per type, a freed slot is offered to
the top of the waitlist automatically or left for the HM to offer manually. The boater apply
list shows the real state; the permit-type builder gets a proper Capacity & Waitlist section.

## 2. The two axes (on `permit_types`)

**Capacity — "how many can be sold?"** (`capacity_mode`)
- **`unlimited`** — no cap; never full.
- **`fixed`** — sell `capacity` (a number). Sold = count of **active** permits for the type.
- **`inventory`** — sell the spots created (**spatial_mode='spots' only**). Capacity = total
  `permit_spots`; sold = spots with an active permit; available = total − sold.

**Waitlist policy — "what happens at/over capacity?"** (`waitlist_mode`)
- **`none`** — no waitlist. When full, **applications close** (sold out → 409).
- **`always`** — everyone joins the waitlist from the start; HM grants FCFS.
- **`when_full`** — sell openly up to capacity, then overflow **waitlists**. Requires
  `capacity_mode ∈ {fixed, inventory}` (an `unlimited` type can never be full).

Plus, in the waitlist section: the existing **`waitlist_fee_cents`** and a new
**`waitlist_auto_offer`** bool (auto-offer the top when a slot frees, vs. manual).

## 3. Locked decisions (with the user)
1. **Hard-close when full** — `none` enforces capacity; a full no-waitlist type rejects new
   applications ("sold out, applications closed"). Capacity is its own setting.
2. **`inventory` mode is spots-types only** (kayak slots, specific parking spots); `fixed` is a
   generic number usable by any type.
3. **Per-type auto/manual offer** — a `waitlist_auto_offer` toggle in the waitlist section.

## 4. Data model (migration 0028)

`permit_types`: add
- `waitlist_mode text NOT NULL DEFAULT 'none' CHECK (waitlist_mode IN ('none','always','when_full'))`
- `capacity_mode text NOT NULL DEFAULT 'unlimited' CHECK (capacity_mode IN ('unlimited','fixed','inventory'))`
- `capacity integer NOT NULL DEFAULT 0 CHECK (capacity >= 0)`  (used when `capacity_mode='fixed'`)
- `waitlist_auto_offer boolean NOT NULL DEFAULT false`

**Backfill from the old flag, then drop it** (preserves current behavior):
`UPDATE permit_types SET waitlist_mode='always' WHERE waitlist_open = true;`
`UPDATE permit_types SET waitlist_mode='none', capacity_mode='unlimited' WHERE waitlist_open = false;`
then `ALTER TABLE permit_types DROP COLUMN waitlist_open;`. `permits.status` already has
`revoked` (migration 0025) — no new status needed. Down: re-add `waitlist_open` (`true` where
`waitlist_mode='always'`, else `false`), drop the four columns. (Validate `waitlist_open` re-add
before dropping, mirroring earlier reversibility tests.)

## 5. Capacity computation (server)

A small reusable function, computed inside the relevant `WithTenantTx`:
- `unlimited` → available = "unlimited" (never full).
- `fixed` → `sold = COUNT(permits WHERE permit_type_id=$ AND status='active')`; full = `sold >= capacity`.
- `inventory` → `total = COUNT(permit_spots WHERE permit_type_id=$)`; `sold = COUNT(permit_spots
  ps WHERE EXISTS active permit referencing ps)`; full = `sold >= total`.

**Sold = active permits only** (granted), consistent with the existing spot-availability check
(`SpotHasActivePermit`). *Accepted limitation (documented):* a burst of simultaneous
applications can submit beyond capacity before any are granted (same race already accepted for
spot double-submit in Slice 1); the HM resolves overflow by granting up to capacity. This is
fine for municipal apply volumes; reserving-on-submit is a future refinement.

## 6. Lifecycle behavior

### 6.1 Submit (replaces the static `waitlist_open` check)
Load the type's `waitlist_mode/capacity_mode/capacity/spatial_mode`, compute `full`, then:
- `always` → **waitlist** the new application.
- `when_full` → `full ? waitlist : normal`.
- `none` → `full ?` **reject with `ErrSoldOut` (409, "sold out — applications closed")** `: normal`.
- otherwise normal (the existing submit path).

`ErrSoldOut` is a **new** sentinel (the current set has no equivalent); add it, map it to **409**
in the apply handler, and add the 409 response to `POST /applications` in the OpenAPI. The
Slice-2 **manual HM "Waitlist" action** (`Waitlist` → `OpenWaitlistForApplication`, which set
`waitlist_open=true`) now sets the type's **`waitlist_mode='always'`** (matching the §4 backfill)
instead — update that query so no `waitlist_open` reader is left dangling after the drop.
Waitlist fee (Slice 3) is charged only when the app actually waitlists (and fee > 0). The
field/spatial validation is unchanged, **except**: for an `inventory`/`when_full` type that is
full, a waitlisted spots-application carries **no chosen spot** (none are available) — that's
allowed for waitlisted apps; the spot is assigned at grant (§6.3).

### 6.2 Revoke (new HM action) + auto/manual offer
`POST /admin/permits/{id}/revoke` → sets the permit `status='revoked'`. This frees the slot
(active count drops; the freed spot/mooring becomes available; capacity recomputes). Then, in
the same tx: if the type is `waitlist_auto_offer` **and** there is a `waitlisted` applicant,
**offer the top** (status → `offered` + email, reusing Slice 2's `OfferNext`); otherwise do
nothing (the HM offers manually via the existing "Offer to next"). *(Charges are untouched on
revoke — refunds are out of scope. Date-based auto-expiry is future: no scheduler.)*

### 6.3 Grant of a waitlisted inventory/spots application
When granting a `spots`-type application that has **no `permit_spot_id`** (it waitlisted while
full), **auto-assign the first available spot** (a spot with no active permit) at grant via a
**new `NextAvailableSpot(permit_type_id)` query**; if none is available, the grant fails (422 —
shouldn't happen once a slot has freed). Apps that chose a spot at submit keep their existing
behavior. (This relaxes the current `spatialSpots` branch in `transition`, which hard-rejects a
missing `permit_spot_id`.)

### 6.4 Apply availability (boater)
`GET /apply/permit-types` gains, per type: `waitlistMode`, `capacityMode`, and computed
`available` (int or null for unlimited), `soldOut` (bool), and a derived `state`:
`open` (can apply) | `waitlist` (full + waitlist policy → join the list) | `closed`
(full + `none` → sold out). The boater UI renders the right CTA per type.

## 7. API
- Builder: replace the dedicated `POST /admin/permit-types/{id}/waitlist-open` toggle with the
  normal `PUT /admin/permit-types/{id}` carrying the new fields. `PermitType` + `PermitTypeInput`
  gain `waitlistMode`, `capacityMode`, `capacity`, `waitlistAutoOffer` (keep `waitlistFeeCents`).
  Validation: `when_full` ⇒ capacityMode ∈ {fixed, inventory}; `inventory` ⇒ spatialMode='spots';
  `fixed` capacity ≥ 1 (else 400). Drop the old `waitlistOpen` field/endpoint.
- New: `POST /admin/permits/{id}/revoke` (RequireAdmin) → 204.
- `GET /admin/permit-types` (HM) gains per-type `sold` + `capacity` + `waitlistCount` so the
  builder/list can show "X of N sold · Y waiting" (these are **new computed fields** — extra
  count queries per type / aggregate joins, not free; capacity null = unlimited).
- `GET /apply/permit-types` gains the availability fields (§6.4).
- Submit (`POST /applications`) may now return **409 sold-out** (`ErrSoldOut`).

## 8. Web

- **Builder (`AdminPermitTypes` create/edit form):** a **Capacity & waitlist** section replacing
  the per-row "Open waitlist" checkbox:
  - **Capacity:** ( ) Unlimited · ( ) Fixed number `[N]` · ( ) Limited to spots created
    (shown only for spatial_mode='spots').
  - **Allow waitlist?** [checkbox] — unchecked = *No waitlist* (`none`). Checked **reveals** (else
    hidden): *Start the waitlist* ( ) Immediately (`always`) ( ) Only when full (`when_full`);
    *Waitlist fee* `[$]`; *When a spot frees* ( ) I'll offer it manually ( ) Offer automatically.
  - The list rows show "**X of N sold · Y waiting**" (or "X sold" when unlimited).
  - Client mirrors the server validation (when-full needs a capacity; inventory needs spots).
- **HM queue / payments:** add a **Revoke** action on an active granted permit (in the granted-
  permits list) → `POST /admin/permits/{id}/revoke`, refresh. Manual "Offer to next" stays.
- **Boater apply (`Apply` page):** per the per-type `state`, render **Apply** / **Join the
  waitlist** / **Sold out** (disabled); a sold-out (`closed`) type can't be applied to.

## 9. Testing
- Capacity math: `fixed` (sold vs N) and `inventory` (taken spots vs total).
- Submit routing: `none` full → 409 sold-out; `when_full` full → waitlisted, not-full → normal;
  `always` → waitlisted; `unlimited` never full.
- Revoke frees a slot (sold count drops; spot reusable); `waitlist_auto_offer=true` auto-offers
  the top; `false` does not.
- Grant of a waitlisted spots app auto-assigns an available spot.
- Apply read `state`/`available` correct for open/waitlist/closed.
- `waitlist_open` migration backfill (always/none) + down reversibility.
- Builder validation (when_full without capacity → 400; inventory on non-spots → 400).
- Slices 1–3 + the mooring suite stay green.

## 10. Files (indicative)
- `backend/migrations/0028_capacity_waitlists.{up,down}.sql`, `sqlc.yaml`.
- `backend/queries/{permit_types,waitlist,granted_permits}.sql` (capacity counts; revoke; the
  new type columns; drop waitlist_open usages).
- `backend/internal/applications/{service,waitlist}.go` (capacity-driven submit; revoke +
  auto-offer; grant auto-assign spot), `internal/permits/service.go` (new fields + availability).
- `openapi/openapi.yaml` + regen; `internal/api/*` handlers + router.
- `web/src/pages/{AdminPermitTypes,AdminApplications,Apply}.tsx`.
- `CLAUDE.md` (waitlist section rewrite — capacity + policies + revoke).

## 11. Definition of done
The HM sets, per permit type, a capacity (unlimited / fixed N / inventory) and a waitlist policy
(none / always / when-full) with a fee and an auto-or-manual offer choice, via a Capacity &
Waitlist section that hides the waitlist fields until enabled. New applications sell, waitlist,
or are turned away ("sold out") per the policy; revoking a permit frees a slot and (if auto)
offers the next person; the boater apply list shows open / waitlist / sold-out; the HM sees
"X of N sold · Y waiting" — all while Slices 1–3 + the mooring suite stay green. CLAUDE.md updated.
