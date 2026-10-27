# Public waitlist rollout — issue #36

Implementation does not authorize publication. Both server and municipality gates remain disabled.
No production data was used for development.

## Data contract

- Position uses the current queue's rank by `waitlisted_at`, including offered and suppressed entries.
- First and last names are explicit verified publication values. Do not split existing full names.
- Town is the verified town of residence. Do not infer it from mailing or seasonal addresses.
- Length and draft use application snapshots in feet. Weight is an explicit verified value in pounds.
- Entry time is the existing `waitlisted_at`, rendered in UTC with date and time.
- Deferrals are rejected mooring offers. Unanswered offers, expirations and non-mooring offers do not increment this count.
- Existing historical deferral totals remain unknown. Staff may set a verified total through the admin publication endpoint.
- New application totals start at zero. Declines increment known totals atomically; unknown totals stay unknown.
- Missing or redacted values are null. The page says “Not published”. Vessel name is excluded.

## Record controls

All records default to suppressed. Staff use `PUT /admin/applications/{id}/public-waitlist` with
an explicit `suppressed` boolean and `redactedFields` array. Optional verified fields are
`firstName`, `lastName`, `town`, `vesselWeightLb`, and `deferrals`.
This is a replacement operation: omitted optional fields become unknown. It never changes the
private profile, vessel or waitlist timestamp. An admin editor is not included in this slice.
Every save records an admin audit event and a Logbook event without copying personal values.

The redaction field names are `firstName`, `lastName`, `town`, `vesselLengthFt`, `vesselDraftFt`,
`vesselWeightLb`, `waitlistedAt`, and `deferrals`. Unknown names are rejected. Full suppression
removes the row from public output without renumbering the rest of the queue.

## Before enabling a municipality

1. Obtain separate publication approval from the municipality and project owner.
2. Resolve the town's publication policy, record exemptions, redaction authority, correction process, and historical data verification.
3. Confirm whether recorded full names and addresses require new verified publication data.
4. Verify legacy deferral totals where evidence exists. Leave unsupported totals unknown.
5. Populate and review publication values with staff. Review every unsuppressed record.
6. Review the public UI on approved staging with synthetic records, including phone and desktop layouts.
7. Complete cross-tenant and role tests on the proposed release commit.
8. Enable the server gate and the chosen municipality's setting only under separate release authorization.

Public-records/privacy policy is separate from the 201 CMR security safeguards work in #10.
This feature does not establish legal compliance or certify the publication policy.

The server gate is `PUBLIC_WAITLIST_ENABLED=true`. Municipality approval is an enabled row in
`public_waitlist_settings`. The application has no public or staff API to enable these gates.
Disable either gate to stop subsequent public reads. Both public endpoints send `Cache-Control: no-store`.

## Migration

0098 adds publication settings and count storage. It does not infer or overwrite existing data.
Its down migration removes only the new feature columns and settings table. Export publication
settings before a rollback if they must be retained. Existing application records survive rollback.

## Validation and environment

Development uses an isolated worktree from staging and synthetic fixtures. Disposable databases
use the saved PostGIS service; tests create and clean up their own databases. No deployment,
production access, credentials for real users, permission expansion, or publication is part of this work.

## Integration order

The combined integration of PRs #145, #146 and #147 contains the complete sequence:
0096 vessel message email, 0097 identity login limits, 0098 public waitlists, and 0099 private photo drafts.
All four up/down pairs must reach a shared database together. See
[the integration review gate](process/feature-integration-145-146-147.md).
The separate source branches retain their original migration gaps.
A database already beyond a missing migration will not apply that lower version through normal `Up()`.
Verify the live version and schema through a separately authorized read-only check before merging.
