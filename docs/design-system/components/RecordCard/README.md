The one card for a permit record at every stage: an application in review, an approved permit, a rejected or revoked one.

- `mode="admin"`: the heading is the person. `mode="personal"`: the person is the reader, so the heading is the permit type.
- The whole card is one link to the record's page. `actions` sit above the link, so buttons act without navigating.
- It states the money at a glance ("Fee $720.00 · $200.00 paid · $520.00 due") and a "Next:" line, in `brand` when the harbormaster must act (`needsAction`).
- The consumer provides a built `HMRecord` (`buildRecords` in `web/src/lib/records.ts`).

Hand-written from `web/src/ui/RecordCard.tsx`.
