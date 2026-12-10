A small pill that names a status: an application's, a permit's, a charge line's, or a record's payment state.

- `kind="application"` (`StatusBadge`): pairs a Tideline `StateGlyph` (`held`, `open`, `asked_for`, `offered`) with the status word.
- `kind="permit"` (`PermitStatusBadge`): pairs a Tideline `StateGlyph` (`held` for active, `in_grace` for expired, `open` for revoked) with the status word.
- `kind="charge"` (`ChargeStatusBadge`): owed (Chart magenta), paid, void (struck through).
- `kind="payment"` (`PaymentBadge` in `RecordCard.tsx`): pairs a Tideline `StateGlyph` (`lapses_soon` for `"$520.00 due"`, `held` for Paid, `in_grace` for Refunded, `open` for Not billed and Cancelled) with the payment label.
- Combine badges in a cluster with `space-1.5` between them.

Hand-written from `web/src/pages/MyApplications.tsx` and `web/src/ui/RecordCard.tsx`.
