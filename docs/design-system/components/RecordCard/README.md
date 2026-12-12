The one card for a permit record at every stage: an application in review, an approved permit, a rejected or revoked one.

- `mode="admin"`: the heading is the person unless `titleKind="type"`. `mode="personal"`: the heading is the permit type.
- The whole card is one link to the record's page. `actions` and `footer` sit above the link, so buttons and links act without navigating.
- Status, `Pending #`, `Conditional`, and `PaymentBadge` pills pair a `StateGlyph` shape with the state word.
- Permit numbers, references, and spot identifiers use `.tideline-mono`. Dates and amounts use `.tideline-tabular`.
- Actionable items highlight the card and the next step in Chart magenta (`#C8197C`) when `brand` matches Tideline magenta (or in `brand` for legacy callers).
- The consumer provides a built `HMRecord` (`buildRecords` in `web/src/lib/records.ts` or `vesselPermitToHMRecord` in `web/src/tideline/PermitsBox.tsx`).

Hand-written from `web/src/ui/RecordCard.tsx`.
