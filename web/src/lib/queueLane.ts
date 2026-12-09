// queueLane sorts an application on the console into the column of whoever acts next, and
// states that next step in one sentence. It is pure, so the rules are checkable without a page.
//
// "action"  — the harbormaster must do something now (decide, assign a permit number, or
//             follow up a failed bank payment).
// "payment" — the permit is issued and payment is required (all or part of the fee is owed).
// "waiting" — someone else must act: the applicant replies or accepts; or a spot opens.
// "done"    — nothing more is expected: issued and settled, rejected, or withdrawn.

export type QueueLane = "action" | "payment" | "waiting" | "done";

export type QueueLaneInput = {
  status: string;
  permitNumber?: string | null;
  permitStatus?: string | null;
  paymentState?: string | null;
  balanceCents?: number | null;
  paidCents?: number | null;
  // A bank payment on the record failed and its fee is owed again.
  paymentFailed?: boolean | null;
  waitlistPosition?: number | null;
  waitlistSize?: number | null;
  waitlistedAt?: string | null;
};

export type WaitlistSnapshot = {
  position: number | null;
  size: number | null;
  waitlistedAt: string | null;
};

// waitlistRank formats an authoritative FIFO position and optional queue size as "#N of M".
export function waitlistRank(position?: number | null, size?: number | null): string | null {
  if (position == null) return null;
  return `#${position}${size != null ? ` of ${size}` : ""}`;
}

// queueWaitlist returns active waitlist metadata only while an application is in line
// (waitlisted or offered), keeping missing timestamps null.
export function queueWaitlist(
  a: Pick<QueueLaneInput, "status" | "waitlistPosition" | "waitlistSize" | "waitlistedAt">,
): WaitlistSnapshot | null {
  if (a.status !== "waitlisted" && a.status !== "offered") return null;
  return {
    position: a.waitlistPosition ?? null,
    size: a.waitlistSize ?? null,
    waitlistedAt: a.waitlistedAt ?? null,
  };
}

// formatWaitingSince formats a waitlist-entry RFC3339 timestamp as "Sep 29, 2026" (UTC) and
// returns null when the historical timestamp is missing or invalid (never invents a date).
export function formatWaitingSince(waitlistedAt?: string | null): string | null {
  if (!waitlistedAt) return null;
  const d = new Date(waitlistedAt);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;

export function queueLane(a: QueueLaneInput): { lane: QueueLane; next: string } {
  switch (a.status) {
    case "submitted":
    case "under_review":
      return { lane: "action", next: "Decide: approve, waitlist or reject" };
    case "approved":
      return { lane: "action", next: "Approve to issue the permit" };
    case "awaiting_applicant":
      return { lane: "waiting", next: "Waiting for the applicant to reply" };
    case "proposed":
      return { lane: "waiting", next: "Waiting for the applicant to accept the proposed location" };
    case "offered":
      return { lane: "waiting", next: "Waiting for the applicant to accept the offer" };
    case "waitlisted": {
      const rank = waitlistRank(a.waitlistPosition, a.waitlistSize);
      return { lane: "waiting", next: `On the waitlist${rank ? ` (${rank})` : ""}` };
    }
    case "granted":
      return grantedLane(a);
    case "rejected":
      return { lane: "done", next: "Not approved" };
    case "withdrawn":
      return { lane: "done", next: "Withdrawn by the applicant" };
    default:
      return { lane: "waiting", next: a.status.replace(/_/g, " ") };
  }
}

// A granted application is finished for the harbormaster only when its permit has a number.
// After that, an owed balance is the holder's step, not the harbormaster's.
function grantedLane(a: QueueLaneInput): { lane: QueueLane; next: string } {
  // A failed bank payment comes first: the permit stays active, and only the harbormaster
  // decides whether to chase the fee or cancel the permit. Nothing rebills automatically.
  if (a.permitStatus === "active" && a.paymentFailed) {
    return { lane: "action", next: "Payment failed: follow up or cancel" };
  }
  if (a.permitStatus === "active" && !a.permitNumber) {
    return { lane: "action", next: "Assign a permit number" };
  }
  if (a.permitStatus === "revoked") return { lane: "done", next: "Permit revoked" };
  if (a.permitStatus === "expired") return { lane: "done", next: "Permit expired" };
  switch (a.paymentState) {
    case "open": {
      // Issued without full payment: the permit is valid, and payment is required.
      const paid = a.paidCents ?? 0;
      return {
        lane: "payment",
        next: `Payment required: ${dollars(a.balanceCents ?? 0)} due${paid > 0 ? ` (${dollars(paid)} paid)` : ""}`,
      };
    }
    case "refunded":
      return { lane: "done", next: "Permit issued; payment refunded" };
    case "paid":
      return { lane: "done", next: "Permit issued and paid" };
    default:
      return { lane: "done", next: "Permit issued" };
  }
}
