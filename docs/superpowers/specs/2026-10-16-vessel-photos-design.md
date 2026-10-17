# Vessel photos, the vessel page, and vessel removal — design

Date: 2026-10-16. Status: approved for planning.

## What this is

A person uploads photos of their vessel and marks one as its **profile photo**. The profile
photo shows beside the vessel everywhere the vessel is listed. The harbormaster adds photos of
a vessel too (damage, tackle condition, the state of a boat before a storm) and chooses, per
photo, whether the owner sees it. A person can **remove** a vessel from their account; the
harbormaster still sees it.

The feature has three parts that share one page, so they ship as one change:

1. **Vessel removal is a soft delete.** The owner no longer sees the vessel; every harbormaster
   read still does, marked "Removed by the owner".
2. **Vessel photos**, from the owner and from the harbormaster, with one **profile photo**.
3. **The vessel page and the vessel component.** One page per vessel in both areas
   (`/account/vessels/:id`, `/admin/vessels/:id`, convention #20), and one `VesselAvatar`
   that every list uses. The harbormaster's vessel list gets a search box.

Out of scope: a restore for a removed vessel; HEIC decoding (see "Accepted files"); photo
ordering by hand; photos on permit records other than through the vessel card; photos on the
apply form's vessel picker.

## Decisions

These are the judgment calls this design makes. Each is small to change later.

- **The profile photo is the owner's choice.** Only the owner sets it, from any photo they can
  see (their own, or one the harbormaster shared). A harbormaster cannot set it: it is the
  owner's picture of their boat, not the municipality's record of it. A vessel with no profile
  photo shows a placeholder.
- **A harbormaster's photos belong to that municipality.** Vessels are global, so the same boat
  may be known to two towns. A photo a Provincetown harbormaster adds is visible to Provincetown
  staff, and to the owner only when shared. A Gloucester harbormaster never sees it, shared or
  not. The owner sees every shared photo and is told which municipality added it.
- **Originals are kept as uploaded.** A damage photo is evidence. The server stores the file
  it received and a generated thumbnail; it never recompresses the original.
- **A removed vessel keeps everything.** Its photos, its applications and its permits stay.
  Nothing in storage is deleted. The owner cannot restore it; they add the vessel again.
- **Removal is allowed at any time**, also with an active permit. The permit record still
  shows the vessel (the harbormaster's reads include removed vessels). The apply form and the
  owner's lists do not offer it.

## Data (migration 0084)

### `vessels`

- `removed_at timestamptz NULL`. Set by the owner's remove. Never cleared.
- `hero_photo_id uuid NULL REFERENCES vessel_photos(id) ON DELETE SET NULL`. Deleting the
  profile photo clears it.

### `vessel_photos` (global, NOT tenant-scoped, no RLS — like `vessels` and `documents`)

| Column | Type | Meaning |
|---|---|---|
| `id` | uuid PK | |
| `vessel_id` | uuid NOT NULL → `vessels(id) ON DELETE CASCADE` | |
| `source` | text CHECK (`owner`, `harbormaster`) | who added it |
| `tenant_id` | uuid NULL → `tenants(id)` | the municipality, for a harbormaster photo |
| `uploader_identity_id` | uuid NULL → `identities(id) ON DELETE SET NULL` | the owner, for an owner photo |
| `uploader_user_id` | uuid NULL → `users(id) ON DELETE SET NULL` | the staff membership, for a harbormaster photo |
| `shared_with_owner` | boolean NOT NULL DEFAULT true | a harbormaster photo the owner may see |
| `storage_key` | text NOT NULL | the original, in `storage.Store` |
| `thumb_storage_key` | text NOT NULL | the generated thumbnail (JPEG) |
| `content_type` | text NOT NULL | of the original |
| `size_bytes` | bigint NOT NULL | of the original |
| `width`, `height` | integer NOT NULL | of the original, after orientation |
| `caption` | text NOT NULL DEFAULT '' | at most 300 characters |
| `created_at` | timestamptz NOT NULL DEFAULT now() | |

Constraints: an `owner` photo has `tenant_id IS NULL` and `shared_with_owner = true`; a
`harbormaster` photo has `tenant_id IS NOT NULL`. Index `(vessel_id, created_at)`. The table
has no RLS because it is global; every read is scoped in SQL by the rule below. 0005's default
privileges grant it to `harbor_app`.

Down: drop the FK and `hero_photo_id`, drop `removed_at`, drop the table. The down migration
refuses while a `removed_at` is set or a photo exists, because it would lose data. A test
covers up, down, and the refusal.

## The visibility rule

ONE rule, stated once in SQL (`ListVesselPhotosForOwner` / `ListVesselPhotosForTenant`) and
once in Go (`photoVisibleTo`, pure, unit-tested; the service uses it for a single photo):

- **The owner** sees a photo iff `source = 'owner'` OR `shared_with_owner`.
- **A harbormaster at municipality T** sees a photo iff `source = 'owner'` OR `tenant_id = T`.

The owner may edit (caption) and delete only their own photos. A harbormaster may edit
(caption, shared) and delete only their municipality's photos. The profile photo must be
visible to the owner.

## Who may reach a vessel

- **The owner**: `identity_id = me AND removed_at IS NULL`. The existing contract stays: a
  stranger's vessel is **403** (`vessels_e2e_test.go` asserts it). `vessels.Service.Get`
  switches to the unscoped `GetVessel` (as `Update` already does): a different owner →
  `ErrNotOwner` (403), `removed_at` set → a new **`ErrRemoved` → 404**. `Delete` and the photo
  routes go through `Get` first, so they inherit the rule. The owner-scoped `GetVesselForIdentity` gains `removed_at IS NULL`; it serves the apply
  submit, the Issue flow and `/moorings/validate`, so each of them refuses a removed `vesselId`
  the same way it refuses a stranger's, with no change to their code.
- **A harbormaster**: the usage-link. `ListVesselsUsedAtTenant` exists; its single-vessel
  form, **`VesselUsedAtTenant(id)`**, is NEW (the same usage root, `EXISTS` over the
  application and permit ids): the vessel is on an application or a permit at this
  municipality, removed or not. Anything else is a 404, never a 403 (no leak across
  municipalities).

## Upload and thumbnails (`internal/vessels/photos.go`)

- **Accepted files:** `image/jpeg`, `image/png`, `image/webp`; at most **20 MB**; at most
  **50 photos per vessel per source** (50 by the owner, 50 per municipality). HEIC is refused
  with 415 "Use a JPEG or PNG photo." Safari on an iPhone converts a HEIC photo to JPEG when
  the file input accepts `image/jpeg,image/png`, so this is the normal path for a phone.
- The file is read into memory (20 MB is small), its header is sniffed, then
  `image.DecodeConfig` checks the size before a decode: more than **40 megapixels** → 400
  "That photo is too large. Use a smaller one." (a decode bomb guard).
- **Thumbnail:** the image is decoded, the EXIF orientation of a JPEG is applied (a small
  pure parser of the APP1 segment, `exifOrientation(b []byte) int`, unit-tested with the eight
  orientations), and the image is scaled so the longest side is **480 px**
  (`golang.org/x/image/draw`, CatmullRom) and encoded as JPEG quality 85. `width`/`height`
  are the oriented size of the original.
- Order of writes: the original to storage (`vessel-photos/<vesselId>/<photoId>`), the
  thumbnail (`…/<photoId>.thumb.jpg`), then the row. A failed insert deletes both objects,
  best-effort. Deleting a photo deletes the row first, then both objects, best-effort (an
  orphan object is harmless; an orphan row is not).
- The image routes stream from storage with `Content-Type`, `Content-Disposition: inline`,
  `Cache-Control: private, no-cache` and `ETag: "<photoId>-<size>"`; a request with a matching
  `If-None-Match` gets **304** after the visibility check. The bytes never change under an id,
  so the browser keeps them, but it asks every time, so a photo the harbormaster unshares
  stops showing for the owner at once.

## API (OpenAPI first, convention #1)

`VesselPhoto`: `{id, vesselId, source: owner|harbormaster, sharedWithOwner, caption, width,
height, sizeBytes, createdAt, isHero, municipalityName?: string|null, uploadedByName?:
string|null}`. `municipalityName` is set on a harbormaster photo (the owner reads it: "Added by
the Provincetown harbormaster"). `uploadedByName` is set on the harbormaster's reads only.

**`Vessel`, `AdminVessel` and `VesselDetail`** (the vessel on `AdminApplicationDetail`, which
already exists) all gain `heroPhotoId` (uuid, nullable) and `removedAt` (date-time,
nullable). `removedAt` is always null on an owner read (an owner never receives a removed
vessel); it is set on the harbormaster's reads (`GET /admin/vessels`, `GET /admin/vessels/{id}`,
`GET /admin/users/{id}/vessels`, the application detail). So every place that draws a vessel
card can draw the picture and the Removed badge. `AdminVessel` also gains **`ownerMemberId`**
(uuid, nullable): the owner's membership at THIS municipality (`users.id` where
`identity_id = v.identity_id`, read in the tenant tx so RLS returns this municipality's row).
`AdminVessel.userId` is the owner's identity id, which `/admin/users/:id` does not take; the
page links the owner only when `ownerMemberId` is set. There is no new detail schema: the
admin vessel page reads `GET /admin/vessels/{id}` → `AdminVessel` plus `insurance` (the linked
policy, nullable).

Owner (`RequireTenant` + `RequireAuth`; the vessel is the caller's and not removed, else 404):

| Route | Does |
|---|---|
| `GET /vessels/{id}/photos` | the photos the owner may see, newest first |
| `POST /vessels/{id}/photos` (multipart `file`, `caption`; hand-mounted) | 201 `VesselPhoto`; 413, 415, 400 (caption, size, count) |
| `PATCH /vessels/{id}/photos/{photoId}` `{caption}` | the owner's own photo; 403 on a harbormaster's |
| `DELETE /vessels/{id}/photos/{photoId}` | the owner's own photo; 403 on a harbormaster's |
| `PUT /vessels/{id}/hero` `{photoId: uuid|null}` | 204; a photo the owner cannot see → 400 `field: photoId` |
| `GET /vessels/{id}/photos/{photoId}/image?size=thumb|full` (hand-mounted) | the bytes; 404 when not visible |
| `DELETE /vessels/{id}` | now sets `removed_at` (204; 404 when already removed) |

Harbormaster (`RequireAdmin`, usage-link; apex 404):

| Route | Does |
|---|---|
| `GET /admin/vessels` | now carries `heroPhotoId`, `removedAt`; includes removed vessels |
| `GET /admin/vessels/{id}` | `AdminVessel` + `insurance` for the vessel page |
| `GET /admin/vessels/{id}/photos` | the owner's photos + this municipality's |
| `POST /admin/vessels/{id}/photos` (multipart `file`, `caption`, `shared`; hand-mounted) | 201 |
| `PATCH /admin/vessels/{id}/photos/{photoId}` `{caption?, sharedWithOwner?}` | this municipality's photo only; 403 otherwise |
| `DELETE /admin/vessels/{id}/photos/{photoId}` | this municipality's photo only |
| `GET /admin/vessels/{id}/photos/{photoId}/image?size=` | the bytes |

Refusals are `ErrorResponse` with `field` (convention #9). The multipart handlers write the
same envelope through `writeAPIError`.

## Transactions, audit, feed

- **Owner photo writes** touch only global tables: `store.WithTx`. The feed row goes through
  the existing `recordPersonal` (`RecordNow` at the request's municipality), after the write.
- **Harbormaster photo writes** run in ONE `WithTenantTx`: the usage-link check (RLS-rooted),
  the photo row (global, reachable in a tenant tx), the `admin_audit_log` row
  (`vessel.photo.add` / `vessel.photo.update` / `vessel.photo.delete`, convention #11;
  `target_user_id` = the owner's membership here when there is one, `detail` =
  `{vesselId, vesselName, photoId, shared, caption}`; the table has no vessel column) and
  the feed row, in the same tx, inside `feed.Guard`. `feed.AuditKind` returns false for
  `vessel.photo.*`: the service records the feed kind itself, because one audit action
  (`update`) maps to two kinds.
- **Feed kinds** (convention #21), all in `CategoryVessels`, each with a vessel id and name:
  - `vessel.photo_added` (major): "Jane Doe added a photo of Sea Breeze" / "Harbormaster Smith
    added a photo of Sea Breeze (not shared with the owner)".
  - `vessel.photo_removed` (minor).
  - `vessel.photo_updated` (minor): a caption change.
  - `vessel.photo_shared` (minor): the harbormaster shares or unshares; the sentence says which.
  - `vessel.hero_set` (minor): "Jane Doe set the profile photo of Sea Breeze".
  - `vessel.removed` already exists and keeps its sentence.
  The coverage test in `activity_feed_e2e_test.go` must see every one written.

## Web

New folder `web/src/vessels/`:

- **`photoUrl.ts`** (pure): `vesselPhotoUrl(mode, vesselId, photoId, size)` → the personal or
  admin image route.
- **`VesselAvatar.tsx`**: the profile photo as a rounded thumbnail, or a boat placeholder
  (an inline SVG) when `heroPhotoId` is null. Props: `vessel` (`{id, heroPhotoId, name}`),
  `mode`, `size` (`sm` 40 px for list rows, `md` 64 px for cards, `lg` 160 px for the page
  header). This is THE vessel picture; nothing else renders a vessel image.
- **`VesselPhotos.tsx`**: the gallery, `mode="personal" | "admin"`. A grid of thumbnails,
  each with its caption and, for a harbormaster photo, "Added by the {municipality}
  harbormaster" (personal) or "Not shared with the owner" / "Shared with the owner" (admin).
  Click → the full image in a dialog with caption editing (for a photo the viewer may edit),
  **Make profile photo** (personal only; the current one shows "Profile photo"), **Share with
  the owner** toggle (admin, own municipality's photos), and **Delete** (click twice). The
  upload control is a file input (`accept="image/jpeg,image/png,image/webp"`, multiple) with a
  caption field and, in admin mode, a "Share these with the owner" checkbox, checked by
  default; each file is posted in turn with a "Uploading 2 of 5…" line. A 413/415/400 shows
  the server's message beside the control (convention #9). The gallery reloads after every
  change and flashes success.
- **`VesselPage.tsx`** (`mode`): `usePageTitle(name)`. Header: `VesselAvatar` (lg), the name,
  type, length, commercial badge, and (admin) the owner as a link to `/admin/users/{ownerMemberId}`
  plus a "Removed by the owner on {date}" notice when `removedAt` is set. The owner link
  renders only when `ownerMemberId` is set (a super-admin may reach a vessel whose owner has
  no membership here). Then:
  - personal: the details as the existing `VesselForm` (edit in place; a save reloads the
    vessel and flashes, the page stays — a multi-section detail page saves in place,
    convention #15), then **Photos** (`VesselPhotos`), then **Remove this vessel** (click
    twice; "The harbormaster keeps its record." → `/account/vessels`).
  - admin: the details read-only through the existing `VesselCard` body (expanded), the
    insurance summary, then **Photos**.
  Routes: `/account/vessels/:id` (`RequireAuth`) and `/admin/vessels/:id` (`RequireAdmin`).
  `PageShell.backLink` → the list. The webui `routeTable` gets both ("Vessel").
- **`MyVessels.tsx`**: each row is a `RowLink` to `/account/vessels/{id}` with the avatar
  (sm); the Edit and Delete buttons go (the page has them). "Add a vessel" keeps the inline
  form and, on save, opens the new vessel's page so the person can add photos at once.
- **`AdminVessels.tsx`**: a search box ("Search by boat, owner or registration", client-side,
  the pure `filterVessels(vessels, q)` over name, type, owner name, owner email and the
  registration / town permit values), each row a `RowLink` to `/admin/vessels/{id}` with the
  avatar and a slate **Removed** badge when `removedAt` is set.
- **`VesselCard`** gains the avatar (md) beside the name and an **Open →** link to the
  vessel page of its context (`mode` prop: `PersonPage` passes its own mode; `PermitRecord`
  passes its mode). It shows the **Removed** badge when `removedAt` is set. Its `VesselLike`
  type gains `id`, `heroPhotoId?` and `removedAt?`, which every call site's schema now carries.
- `VesselForm` passes each field's `config` through to `DynamicField` (a one-line fix found
  on the way: document-type vessel fields ignored their accepted types and instructions).

## Tests

- `db/migrate_vessel_photos_test.go`: 0084 up, the CHECKs, down, and the down refusal.
- `vessels/photos_test.go` (pure): `exifOrientation` over the eight orientations, the
  thumbnail size for a landscape, a portrait and a tiny image, `photoVisibleTo`.
- `api/vessel_photos_e2e_test.go`: the owner uploads (201, thumbnail bytes decode as a JPEG
  with the longest side 480, `width`/`height` oriented), lists, captions, sets the profile
  photo, deletes it (hero cleared); a 25 MB file → 413, a HEIC → 415, a 51st → 400; the
  harbormaster reaches the vessel only through an application here (404 before, 200 after,
  and 404 at a second municipality); the harbormaster adds one unshared and one shared photo
  (audit rows, feed rows); the owner lists only the shared one with `municipalityName`; the
  owner cannot delete or caption it (403) nor make the unshared one the profile (400); the
  harbormaster cannot change the owner's photo (403) and has no hero route; a second
  municipality's harbormaster sees the owner's photos and none of the first town's; the owner
  removes the vessel: 404 on the owner's routes and the apply vessel picker, still listed with
  `removedAt` for the harbormaster, photos still served to the harbormaster. Every new feed
  kind is written in the walk-through.
- Web: `vessels/VesselPage.personal.test.tsx` (header, form save in place, gallery, upload
  with a 415 message, make profile, delete, remove the vessel), `VesselPage.admin.test.tsx`
  (owner link, removed notice, share toggle, unshared label, no "Make profile photo"),
  `pages/MyVessels.test.tsx` and `pages/AdminVessels.test.tsx` (rows link, avatar or
  placeholder, search, Removed badge), `nav/AppLayout.test.tsx` unchanged.

## CLAUDE.md

A new section "Vessel photos and the vessel page" under Vessels, the five feed kinds in the
feed section's list, convention #21 unchanged, the two webui routes, migration 0084.
