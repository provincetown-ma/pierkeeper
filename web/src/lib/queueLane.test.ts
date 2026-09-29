import { describe, it, expect } from "vitest";
import { queueLane } from "./queueLane";

describe("queueLane", () => {
  it("puts a decision in the harbormaster's column", () => {
    expect(queueLane({ status: "submitted" }).lane).toBe("action");
    expect(queueLane({ status: "under_review" }).lane).toBe("action");
    expect(queueLane({ status: "approved" })).toEqual({ lane: "action", next: "Approve to issue the permit" });
  });

  it("asks for a permit number only while an active permit has none", () => {
    expect(queueLane({ status: "granted", permitStatus: "active", permitNumber: "" }))
      .toEqual({ lane: "action", next: "Assign a permit number" });
    expect(queueLane({ status: "granted", permitStatus: "revoked", permitNumber: "" }).lane).toBe("done");
  });

  it("sends a failed bank payment back to the harbormaster, before the number and payment cases", () => {
    const failed = { status: "granted", permitStatus: "active", paymentFailed: true, paymentState: "open", balanceCents: 35000 };
    expect(queueLane({ ...failed, permitNumber: "K-1" }))
      .toEqual({ lane: "action", next: "Payment failed: follow up or cancel" });
    expect(queueLane({ ...failed, permitNumber: "" }))
      .toEqual({ lane: "action", next: "Payment failed: follow up or cancel" });
    // A revoked permit is finished, whatever its payments did.
    expect(queueLane({ ...failed, permitStatus: "revoked", permitNumber: "K-1" }).lane).toBe("done");
  });

  it("waits on the applicant for replies, offers, proposals and the waitlist", () => {
    for (const status of ["awaiting_applicant", "proposed", "offered", "waitlisted"]) {
      expect(queueLane({ status }).lane).toBe("waiting");
    }
    expect(queueLane({ status: "waitlisted", waitlistPosition: 2, waitlistSize: 5 }).next).toBe("On the waitlist (#2 of 5)");
  });

  it("puts an issued permit with money owed in the payment-required lane, part-paid or not", () => {
    expect(queueLane({ status: "granted", permitStatus: "active", permitNumber: "K-1", paymentState: "open", balanceCents: 72000 }))
      .toEqual({ lane: "payment", next: "Payment required: $720.00 due" });
    expect(queueLane({ status: "granted", permitStatus: "active", permitNumber: "K-1", paymentState: "open", balanceCents: 52000, paidCents: 20000 }))
      .toEqual({ lane: "payment", next: "Payment required: $520.00 due ($200.00 paid)" });
  });

  it("finishes settled, refunded, unbilled, rejected and withdrawn records, and never calls a refund paid", () => {
    const granted = { status: "granted", permitStatus: "active", permitNumber: "K-1" };
    expect(queueLane({ ...granted, paymentState: "paid" })).toEqual({ lane: "done", next: "Permit issued and paid" });
    expect(queueLane({ ...granted, paymentState: "refunded" })).toEqual({ lane: "done", next: "Permit issued; payment refunded" });
    expect(queueLane({ ...granted, paymentState: "unbilled" })).toEqual({ lane: "done", next: "Permit issued" });
    expect(queueLane({ status: "rejected" }).lane).toBe("done");
    expect(queueLane({ status: "withdrawn" }).lane).toBe("done");
  });
});
