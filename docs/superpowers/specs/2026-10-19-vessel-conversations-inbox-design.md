# Vessel conversations, the unified inbox, and the vessel timeline (design)

Date: 2026-10-19. Status: approved. Builds on vessel photos
(`2026-10-16-vessel-photos-design.md`, migration 0084), the application message threads
(migration 0037), announcements (`internal/messaging`, migration 0078), action items
(migration 0076) and the live feed (migration 0083, convention #21).

## Why

The harbormaster photographs a boat (damage, a chafed line, the state before a storm), writes
a note or a question, and sends it to the owner. The owner gets it by email with the photo in
the message, sees it under the bell, opens it, and replies with text and photos. Every
conversation a resident has with the municipality — about a permit, about a vessel, and the
announcements — is in ONE inbox. Each vessel has ONE timeline that both sides see.

## Decisions

1. **A vessel thread** per (vessel, municipality), beside the existing application threads.
   No existing message moves. Approach: a new thread table + one inbox READ that merges
   application threads, vessel threads and announcements.
2. **The harbormaster writes** from the admin vessel page: text, photos, and "Ask the owner to
   reply". Attached photos are harbormaster photos SHARED with the owner.
3. **The owner is told three ways:** an email with the message and the photo(s) inline (CID
   attachments), a bell item, and the inbox (unread). An item that asks for a reply stays under
   the bell until the owner replies.
4. **The owner replies** with text and photos. Their photos are owner photos (in the gallery).
   Staff are told by the admin bell, the live feed, an email to the active admins with a "View
   and reply" button, and the admin inbox.
5. **The one-way photo notice is replaced:** a shared harbormaster photo (gallery upload with
   "share", or sharing a photo later) becomes a SYSTEM entry in the vessel thread ("The
   harbormaster shared 2 photos"), unread for the owner; `NotifyMember` is no longer called for
   photos (no announcement). Captions changed on a shared photo and a removed shared photo stop
   notifying (they update the timeline only).
6. **Resident inbox** at `/account/messages`: every conversation at this municipality.
7. **Admin inbox** at `/admin/messages`: tabs **Conversations** (every resident thread) and
   **Sent to groups** (the existing broadcasts).
8. **One vessel timeline** on both vessel pages: the conversation (messages + photos), the
   photos added, and the vessel's applications and permits. One visibility rule decides what
   each side sees.
9. **A private photo is never sent, emailed or shown to the owner.**

## Data (migration 0086)

- `vessel_threads` (tenant-scoped, RLS ENABLE+FORCE, `tenant_isolation`): `id`, `tenant_id`,
  `vessel_id` (uuid NOT NULL → vessels ON DELETE CASCADE), `owner_user_id` (the owner's
  membership here; composite FK `(tenant_id, owner_user_id) → users (tenant_id, id)`),
  `awaiting_owner` (bool NOT NULL DEFAULT false: the last staff message asked for a reply and
  the owner has not replied), `last_message_at`, `created_at`; `UNIQUE (tenant_id, vessel_id)`.
- `vessel_messages` (tenant-scoped, RLS): `id`, `tenant_id`, `thread_id` → vessel_threads
  CASCADE, `author_role` (`staff|owner|system`), `author_user_id` (composite FK, SET NULL),
  `author_name` (snapshot), `body` (≤ 5000; may be empty when photos are attached; a system
  entry has a sentence), `asks_reply` (bool), `created_at`.
- `vessel_message_photos` (tenant-scoped, RLS): `message_id` → vessel_messages CASCADE,
  `photo_id` → vessel_photos ON DELETE CASCADE, `position`; PK `(message_id, photo_id)`.
  A deleted photo disappears from the message (the message stays).
- `vessel_message_reads` (tenant-scoped, RLS): PK `(user_id, thread_id)`, `read_at`. Like
  `application_message_reads`: a message from the OTHER side newer than `read_at` is unread;
  each admin's reads are their own.
- Down: drop the four tables (no data elsewhere depends on them).

A vessel is used here only through its owner's application or permit, so the owner is
normally a member here. When `ownerMemberId` is still null (an old record), sending refuses
with 409 "The owner of this vessel has no account here." and the composer says so.

## Server (`internal/vesselchat` — new package; or `internal/vessels/chat.go` if smaller)

- `SendFromStaff(ctx, tid, actor, vesselID, body, photoIDs, asksReply)`: in ONE `WithTenantTx`:
  the usage-link check (`VesselUsedAtTenant`), find-or-create the thread, check every photo is
  this municipality's harbormaster photo of THIS vessel (else 400 `field: photoIds`), mark them
  `shared_with_owner = true`, insert the message + photo links, set `awaiting_owner =
  asksReply`, `last_message_at`, mark the thread read for the sender, the feed row
  (`vessel.message_from_staff`, major), the admin audit row (`vessel.message.send`). Empty body
  AND no photos → 400 `field: body`. After commit: the email (below), best-effort.
  The web uploads photos first through the existing multipart route (admin, `shared=false`),
  then sends their ids, so an abandoned composer leaves only private photos.
- `ReplyFromOwner(ctx, tid, identity, vesselID, body, photoIDs)`: the owner (vessel identity =
  the caller, not removed) at this municipality; photos must be the owner's own photos of this
  vessel (uploaded first through the owner photo route); one tx: message + links,
  `awaiting_owner = false`, read for the owner, feed row (`vessel.message_from_owner`, major).
  After commit: email the active admins ("{owner} replied about {vessel}", "View and reply" →
  `/admin/vessels/{id}`), through the existing `emailActiveAdmins` pattern.
- `SystemPhotosShared(ctx, q, tid, vesselID, photoIDs, actor)`: called inside the photo
  service's tenant tx when a harbormaster photo becomes visible to the owner (added shared, or
  shared later): one `system` entry "The harbormaster shared N photo(s)" with the photos linked.
  Replaces the `OwnerNotice` → `NotifyMember` path (remove the notifier wiring; keep the feed
  kinds of 0084).
- `MarkRead(ctx, tid, userID, vesselID)`; reads: `Thread(ctx, tid, viewer, vesselID)` (messages
  oldest first, each with its visible photos; the owner never receives a photo the visibility
  rule hides — reuse `photoVisibleTo`).
- **Email to the owner** (kind `vessel_message`, tracked, recorded in `email_messages` with the
  owner as recipient; branded per municipality): subject "{Municipality} harbormaster:
  a message about {Vessel}" (or "…asked about {Vessel}" when `asks_reply`); body = the message
  paragraphs, then each photo INLINE (CID) at most 1200 px on the longest side (JPEG q82, made
  from the original with `internal/images`; at most 5 photos inline, "and N more photos" after),
  then the button "View and reply" → `/account/vessels/{id}` on the tenant's primary domain. A
  person with no password gets "Set your password and reply" (claim link, untracked, like the
  invoice emails). **Mailer change:** `auth.Email` gains `Inline []InlineImage{ContentID,
  Name, ContentType, Data []byte}`; `PostmarkMailer` sends them as `Attachments` with
  `ContentID: "cid:<id>"`; `LogMailer` logs their names and sizes; `AllowlistMailer` passes them
  through. `internal/email` `Message` gains an `Images []Image{ContentID, Alt}` block rendered as
  `<img src="cid:…" width="…" style="max-width:100%">` (the plaintext part says "(photo
  attached)").
- **Action items.** Resident (`ActionItemsForHolder`): `vessel_message` — an unread staff or
  system message in a vessel thread ("The harbormaster asked about Sea Breeze (1 photo)" when
  `awaiting_owner`, else "New message about Sea Breeze") → `/account/vessels/{id}`; an
  `awaiting_owner` thread stays an item even after it is read, until the owner replies. Admin
  (`ActionItemsForAdmin`): `vessel_message` — an unread owner message → `/admin/vessels/{id}`.

## The inbox (`internal/inbox` — a read model, no table)

`Conversation {kind: application|vessel|announcement, id (application id | vessel id |
broadcast id), title ("Mooring permit · 2026-0004", "Sea Breeze", the announcement subject),
lastAt, lastSnippet (≤ 140), lastFrom (staff|resident|system name), unread (bool),
needsReply (bool: awaiting the viewer), link, vesselId?, applicationId?, permitNumber?,
counterpartName (admin view: the resident)}`.

- `GET /me/inbox?kind=&vessel=&application=&unread=&q=&before=&limit=` (the member, this
  municipality): their application threads (each application with at least one message —
  `application_messages`), their vessel threads, and their in-app announcements
  (`broadcast_recipients` with the in_app channel). Sorted: unread first, then `lastAt` desc
  (paging by `before` on (unread, lastAt, id)). Links: `/permits/{application id}`,
  `/account/vessels/{id}`, `/account/messages/{broadcast id}`.
- `GET /admin/inbox?kind=&person=&vessel=&unread=&q=&before=&limit=` (`RequireAdmin`): every
  application thread and vessel thread at the municipality (announcements are in "Sent to
  groups"); `unread` = the other side wrote after THIS admin's read; links to the admin URLs.
- `GET /me/inbox/count` and `GET /admin/inbox/count` → `{unread}` for menu badges.
- One SQL query per side (UNION ALL of the per-kind selects, each with its last message via a
  LATERAL), RLS-scoped. Refusals: `ErrorResponse` with `field`.

## The vessel timeline (`GET /vessels/{id}/timeline`, `GET /admin/vessels/{id}/timeline`)

`TimelineEntry {at, kind: message|photos|application|permit, …}` composed on the server:
- `message`: author role + name, body, asksReply, photos (id, thumb/full via the existing image
  routes).
- `photos`: photos added outside a message (the owner's uploads; a harbormaster photo the owner
  can see; admin view: private ones too, marked `shared: false`), grouped by uploader + day.
- `application` / `permit`: the vessel's applications and permits at this municipality
  (`permit_applications.vessel_id`): "Applied for a Mooring permit", "Granted, permit M-104",
  "Renewed", "Expired", "Revoked", each with a link to the viewer's own record URL. Staff
  notes and internal events are NOT shown to the owner.
The visibility rule lives in ONE pure function (`timelineVisibleTo(viewer, entry)`), unit-tested.
Owner: the vessel's owner, at this host (no membership → only their own photos; no thread).

## Web

- **Vessel page** (both modes): the "Timeline" section replaces nothing; it sits under the
  header: entries oldest first with day headings, the composer at the bottom:
  - admin: text, "Add photos" (multi-select, uploaded first as private photos, thumbnails
    shown with ✕), "Ask the owner to reply", **Send to owner** ("Send to {owner name}"),
    disabled with a reason when the owner has no account here;
  - personal: text, "Add photos" (owner uploads), **Send reply**.
  Opening the page marks the thread read (`POST …/read`) and sends `harbor:action-items-changed`.
- **Resident inbox** (`/account/messages`, "Messages"; replaces the announcements-only
  `Inbox.tsx`): filter chips All · Permits · Vessels · Announcements, a vessel and a permit
  picker (from the conversations), Unread only, search; rows with the unread dot, title, who
  wrote last, snippet, time, "Needs your reply"; a row opens its link. The account menu
  "Messages" shows the unread count.
- **Admin inbox** (`/admin/messages`): tabs **Conversations** (new: same row design, the
  resident's name and avatar, filters kind / person / vessel / unread / search) and **Sent to
  groups** (the existing list + "New message"). The nav item "Messages" is shown to every admin
  (Conversations need no permission); "Sent to groups" and composing a broadcast keep requiring
  `messages.send`. Badge = unread conversations.
- Shared parts: `ConversationRow`, `Composer` (`messages/` or `vessels/`), the email preview is
  server-only.

## Feed (convention #21)

New kinds (category `messages`, major): `vessel.message_from_staff`,
`vessel.message_from_owner`. `vessel.photo_shared` stays for the photo action itself. The system
"shared N photos" thread entry writes no extra feed row (the photo row covers it). Covered in
the feed e2e.

## Tests

- Migration 0086: up/down, RLS on the four tables, the composite FKs, CASCADE on a photo delete.
- `vesselchat` e2e (`api/vessel_conversations_e2e_test.go`): admin sends text + 1 photo with
  asks_reply → photo now shared; the owner email (LogMailer capture / a capturing mailer) has an
  inline image part with the CID referenced in the HTML; the owner bell has the item; the inbox
  lists the thread unread with needsReply; reading clears unread but the item stays; the owner
  replies with an owner photo → the item clears, the admin bell + the feed + the admin inbox
  show it, the staff email links to `/admin/vessels/{id}`; a private photo id in a send → 400;
  another vessel's photo → 400; the owner's timeline never contains a private photo; a second
  municipality sees no thread; a removed vessel → 404 for the owner; a non-member owner → 409.
- The replaced notice: a gallery upload with share writes a system thread entry, no
  announcement.
- Inbox e2e: all three kinds, sorting, filters, unread counts per admin.
- Pure: `timelineVisibleTo`, the email body builder (CID references, the 5-photo cap), the
  inbox sort key.
- Mailer: `PostmarkMailer` sends `Attachments` with `ContentID`; `AllowlistMailer` keeps them.
- Web: the vessel timeline + composer in both modes, the resident inbox (filters, unread, rows),
  the admin inbox tabs, the menu badges.

## Out of scope

Push/SMS notifications (the SMS channel is not built); editing or deleting a sent message;
attachments other than photos; staff-only internal notes on a vessel (a later feature, which
must add its feed kind).

## Review decisions (these override the text above where they differ)

1. **Data.** `vessel_message_photos` and `vessel_message_reads` carry `tenant_id uuid NOT NULL`
   with RLS like the others. `vessel_threads` and `vessel_messages` get `UNIQUE (tenant_id, id)`;
   children reference them with composite FKs `(tenant_id, thread_id)` / `(tenant_id,
   message_id)` (FK checks bypass RLS). Every SET NULL FK names its column:
   `ON DELETE SET NULL (author_user_id)`. The FK to the global `vessel_photos` is a plain
   `photo_id → vessel_photos(id) ON DELETE CASCADE`.
2. **Package.** The code lives in `internal/vessels/chat.go` (+ `timeline.go`), NOT a new
   package: it reuses `photoVisibleTo` and the photo service calls it inside its own tx.
3. **Composer uploads.** The admin composer uploads with `shared=false` EXPLICITLY (the route
   defaults to shared), then sends the ids; the owner composer uses the owner upload route.
   Both routes already return 201 + `VesselPhoto`.
4. **Audit.** `vessel.message.send` audit detail carries `{vesselId, vesselName, photoIds,
   asksReply}`; the gallery then shows those photos as "Shared with the owner".
5. **The replaced notice.** Remove the `ownerNotifier` wiring (`cmd/server/main.go`,
   `api/map_e2e_test.go`) and `OwnerNotice`/`ownerNoticeText`/`TestOwnerNoticeText`; update
   `vessel_photos_e2e_test.go` (it asserts `/me/messages`, the `announcement` bell item and the
   `broadcast.sent` count). `messaging.Service.NotifyMember` stays (generic; unused by photos).
   The system entry ("The harbormaster shared N photos") is written in `AddPhotoForTenant` /
   `UpdatePhotoForTenant` (both already in `WithTenantTx`), skipped when the owner has no
   membership here or the vessel is removed; it is unread for the owner, makes the bell item,
   and ALSO emails the owner (same email, photos inline, subject "…shared photos of {Vessel}").
   One upload request = one entry.
6. **Emails.** `applications.Service` gains exported `SendVesselMessageEmail(ctx, tid, input)`
   and `NotifyAdminsVesselReply(ctx, tid, input)` (they use the unexported branding, tenant
   host, claim link, `emailActiveAdmins`, tracking). `vessels.Service` gets them through an
   injected notifier interface (`SetChatNotifier`), wired in `main.go` and `map_e2e_test.go`
   like `SetRefundNotifier`. The vessels side reads the photo bytes and passes `Inline` images.
   `sendMessage`/`sendRendered` take the inline images through to `auth.Email.Inline`. The
   `internal/email` template writes `src="cid:{{.ContentID}}"` with `cid:` literal (html/template
   would otherwise replace the URL with `#ZgotmplZ`). `internal/images` gains
   `Resize(data, contentType, longestSide, quality)`; `Thumbnail` calls it (480, 85). Postmark:
   `Attachments: [{Name, Content (base64), ContentType, ContentID: "cid:<id>"}]`, ≤ 10 MB in
   total (5 × 1200 px JPEG fits); the client timeout is 10 s.
7. **Admin inbox route.** `/admin/messages` becomes `RequireAdmin` (web route + nav item: no
   permission). The **Sent to groups** tab renders and fetches only with `can(me,
   "messages.send")`; `/admin/messages/new` and `/admin/messages/:id` keep the permission guard,
   and the broadcast API stays gated. Update convention #20's text.
8. **Unread and needsReply.** Application threads reuse `application_message_reads`;
   `needsReply` for an application = status `awaiting_applicant` (resident view) or an unread
   applicant message (admin view); for a vessel thread = `awaiting_owner` (resident) or an
   unread owner message (admin). A platform super-admin with no membership has no read rows:
   unread is not computed for them (always false), and "mark read for the sender" is skipped
   when the actor has no membership.
9. **Contract.** `vessel_message` is added to the `ActionItem.kind` enum (OpenAPI first).
10. **Timeline.** Permits reach a vessel only through `pm.application_id →
    pa.vessel_id`; a permit with no application never appears. "Expired" is derived from
    `permits.status = 'expired'`, dated at `period_end` (no expiry event exists). Renewed and
    revoked come from the `permit_renewed` / `permit_revoked` events.
11. **The owner writes first.** `ReplyFromOwner` requires `VesselUsedAtTenant` (else 404) and
    the owner's membership here (else 409), then finds or creates the thread.
12. **Removed vessel.** `SendFromStaff` on a removed vessel → 409 "The owner removed this
    vessel."; the admin composer is disabled with that reason. The owner routes already 404.
13. The admin composer says: "Photos you send are shared with the owner and emailed to them."
