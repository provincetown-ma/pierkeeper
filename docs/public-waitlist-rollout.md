# Public waitlist rollout — issue #36

Each municipality controls `/waitlists` through its own setting. New municipalities start with `/waitlists` disabled.

## Data contract

- Position uses the current queue's rank by `waitlisted_at`, including offered and suppressed entries.
- Applicant name reads the account display name (`identities.display_name`) or full name, never the email address or phone number.
- Vessel name and vessel length come from the application or linked vessel snapshot.
- Waiting date uses `waitlisted_at` in UTC.
- Missing or redacted values return `null` from the API. The page renders `—`.
- Deferrals count rejected mooring offers. Unanswered offers, expirations, and non-mooring offers do not increment this count.

## Record controls

Waitlist records default to `suppressed: false` (`migration 0148`) so entries publish without applicant opt-in when the municipality enables `/waitlists`.

Staff manage publication from `/console/permits?tab=waitlists`:

- `GET /admin/waitlist/settings` and `PUT /admin/waitlist/settings` read and update `public_waitlist_settings.enabled` for the municipality.
- `PUT /admin/applications/{id}/public-waitlist` updates `suppressed` and `redactedFields` (`applicantName`, `vesselName`, `vesselLengthFt`, `waitingSince`, and legacy field keys) while keeping `rejected_mooring_offers` intact when omitted.
- Full suppression removes the row from public output without renumbering the rest of the queue.
- Every settings or publication save records an admin audit entry and a Logbook event (`waitlist.settings.updated` or `waitlist.publication.updated`) without copying personal values into logs.

## Gating and headers

- Every municipality gates `/public/waitlists` and `/public/waitlist` through `public_waitlist_settings.enabled` (`404` when off).
- The server keeps `PUBLIC_WAITLIST_ENABLED=false` as an optional deployment-wide kill switch (enabled by default when unset).
- Both public endpoints send `Cache-Control: no-store`.

## Migrations

- `0098_public_waitlist` adds `public_waitlist_settings` (with forced RLS), `public_waitlist_details`, and `rejected_mooring_offers`.
- `0148_public_waitlist_defaults` sets the default of `public_waitlist_details` to `{"suppressed":false,"redactedFields":[]}` and updates untouched default rows.
