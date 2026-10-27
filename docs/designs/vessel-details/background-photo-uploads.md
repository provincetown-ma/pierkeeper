# Background attachments for the vessel Logbook

Requested October 27, 2026, after the drop targets in PR #146.
The Logbook shows small local thumbnails and starts private background uploads after selection.
Send remains the only action that publishes message attachments.
The standalone Add photos modal keeps its explicit Add photos action.

## Existing behavior and privacy gap

The owner photo route creates a globally visible vessel photo immediately.
The staff photo route creates a municipality-visible photo even with `shared=false`.
Neither is a private draft store. Background attachments cannot use these routes.

## Server contract

- Migration 0099 adds a tenant-scoped draft table with forced row-level security.
  It also binds each row to its uploader identity, vessel, and owner/staff context.
  Migration 0096 remains unchanged. Other open PRs reserve 0097 and 0098.
- PUT `/[admin/]vessels/{id}/photo-drafts/{draftId}` stages one immutable image.
  The client supplies a UUID so retries and cancellation have a stable identity.
  The server validates vessel/message access, image type, bytes, pixel count and quota.
- A committed reservation records private object keys before storing bytes.
  A content digest binds retries to the same file. Ready drafts reuse stored objects.
- GET returns only the uploader's draft status and expiry. No draft image route exists.
  Local object URLs supply thumbnails before and during upload.
- DELETE cancels only an unpublished draft. A cancellation marker also blocks a late PUT.
  It never deletes a published photo or any existing user record.
- Drafts expire after 24 hours. Cancelled reservations expire sooner.
  A tenant-scoped sweep removes expired unpublished objects and reservations.
  Cleanup waits beyond the maximum upload duration before deleting an expired reservation.
  Failed object deletion retains cleanup metadata for a later retry.
  The existing storage NoDelete guard remains in effect in review environments.
- Optional message `photoDraftIds` promote only ready, unexpired drafts of this uploader,
  vessel, tenant and context. Existing `photoIds` remain supported for older clients.
  The combined limit remains ten photos.
- Promotion and cancellation lock draft rows. Promotion, photo rows, message, sharing,
  audit and feed changes commit together. A failure leaves drafts reusable.
  Notifications run only after the existing message commit.
- Private draft operations never enter the public Logbook or trigger notifications.
  The existing message audit records the eventual publication.

## Browser behavior

- Create one object URL per selected file. Show its thumbnail, filename and status.
- Upload at most two files at a time. Remaining files show Waiting to upload.
- XMLHttpRequest reports actual transferred bytes when the total is known.
  Unknown totals show an indeterminate bar. After transfer, show Processing photo.
  Ready means the server accepted the staged image; it does not mean the message was sent.
- Cancel aborts that request. Remove also revokes the local object URL.
  Generation checks ignore late completion and discard late unpublished results.
- Retry preserves text and files. It reuses a ready server object after a lost response.
  Failed or cancelled attempts can retry without duplicating successful attachments.
- Send stays disabled while any selected file is waiting, uploading, cancelled or failed.
  A short status explains whether to wait, retry or remove a file.
- Send success clears previews without discarding promoted objects.
  Unmount aborts requests, discards private drafts and revokes object URLs.
- Type and size checks apply to both drops and file browsing. Server checks remain authoritative.

## Required checks

Page tests cover eight previews, bounded concurrency, byte and indeterminate progress,
per-file cancellation/removal/retry, late callbacks, unmount cleanup, URL revocation,
failed sends, retained text, and the modal's independent draft.

PostGIS tests cover owner/staff/tenant/uploader isolation, no published rows or notifications
before Send, atomic promotion and rollback, cancellation races, immutable retry identities,
expired draft cleanup, quota, validation and migration up/down guards.

Review the deployed owner page on phone and desktop. The build agent does not apply the verified label.

## Progress across every photo entry point (October 27 follow-up)

The reported phone screenshot is the standalone Add photos modal, whose old upload path
only displayed filenames and a batch count. It was not the new Logbook progress renderer.
The shared `PhotoUploadList` and explicit track/fill progress bar now serve:

- Owner and staff Logbook private drafts (background staging; Send publishes).
- Owner Add photos modal, including its profile-photo checkbox (Add photos publishes).
- Staff Add photos modal (Add photos publishes, preserving the sharing choice).
- Vessel-card profile picker and personal profile picker (existing file-picker confirmation starts saving).

All paths use the same authenticated XHR byte-progress transport. Pickers retain their
original publication boundary; file selection in the standalone modal creates only local
previews. Profile saves show an accessible busy dialog; failure allows Retry or Cancel.
A vessel-profile retry reuses a successfully uploaded photo when setting the profile fails.

A staff batch is one request and one notification. The browser reports bytes for the whole
request, so its aggregate bar is labelled Batch upload progress; individual cards remain
indeterminate until the batch is processed. No per-file percentage is fabricated.

Phone checks must exercise a real slow multipart upload using synthetic images, rather
than only static idle cards. Cover picker and drop selection, sequential/batch progress,
processing, errors/retry, cancellation before publication, and unchanged private Send semantics.
