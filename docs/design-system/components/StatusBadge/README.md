A small pill that names a status: an application's, a permit's, a charge line's, or a record's payment state.

- `kind="application"`: submitted, under review, proposed, waitlisted, offered, awaiting applicant, approved, granted, rejected, withdrawn.
- `kind="permit"`: active (green), expired (slate), revoked (red). `kind="charge"`: owed, paid, void (struck through).
- `kind="payment"` reads the payment state, never the balance: four of five states have a zero balance. "$520.00 due", Paid, Refunded, Not billed, Cancelled.
- Combine badges in a cluster with `space-1.5` between them. Hand-written from `StatusBadge`, `PermitStatusBadge`, `ChargeStatusBadge` and `RecordCard`'s `PaymentBadge`.

Hand-written from `web/src/pages/MyApplications.tsx`.
