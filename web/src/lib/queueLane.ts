// queueLane sorts an application on the console into the column of whoever acts next, and
// states that next step in one sentence. It is pure, so the rules are checkable without a page.
//
// "action"  — the harbormaster must do something now (decide, or assign a permit number).
// "waiting" — someone else must act: the applicant replies, accepts, or pays; or a spot opens.
// "done"    — nothing more is expected: issued and settled, refunded, rejected, or withdrawn.

export type QueueLane = "action" | "waiting" | "done";

export type QueueLaneInput = {
  status: string;
  permitNumber?: string | null;
  permitStatus?: string | null;
  paymentState?: string | null;
  balanceCents?: number | null;
  waitlistPosition?: number | null;
  waitlistSize?: number | null;
};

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
      const place =
        a.waitlistPosition != null
          ? ` (#${a.waitlistPosition}${a.waitlistSize != null ? ` of ${a.waitlistSize}` : ""})`
          : "";
      return { lane: "waiting", next: `On the waitlist${place}` };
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
  if (a.permitStatus === "active" && !a.permitNumber) {
    return { lane: "action", next: "Assign a permit number" };
  }
  if (a.permitStatus === "revoked") return { lane: "done", next: "Permit revoked" };
  if (a.permitStatus === "expired") return { lane: "done", next: "Permit expired" };
  switch (a.paymentState) {
    case "open":
      return { lane: "waiting", next: `Waiting for payment: ${dollars(a.balanceCents ?? 0)} due` };
    case "refunded":
      return { lane: "done", next: "Permit issued; payment refunded" };
    case "paid":
      return { lane: "done", next: "Permit issued and paid" };
    default:
      return { lane: "done", next: "Permit issued" };
  }
}
