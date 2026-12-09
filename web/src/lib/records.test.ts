import { describe, it, expect } from "vitest";
import { buildRecords, RECORD_FILTERS } from "./records";

const app = (over: Record<string, unknown>) => ({
  id: "a1", kind: "", status: "submitted", applicantEmail: "j@x.test", applicantName: "Jane",
  reference: "2026-0001", permitTypeName: "Kayak rack", ...over,
});

describe("buildRecords", () => {
  it("makes one record per application, enriched by its permit, and keeps an orphan permit", () => {
    const records = buildRecords(
      [app({}), app({ id: "a2", status: "granted", permitNumber: "K-2", permitStatus: "active", paymentState: "paid" })],
      [
        { id: "p2", applicationId: "a2", permitTypeId: "t", permitTypeName: "Kayak rack", permitNumber: "K-2", status: "active", conditional: true, periodStart: "2025-05-01" },
        { id: "p9", applicationId: null, permitTypeId: "t", permitTypeName: "Kayak rack", permitNumber: "", status: "active", holderName: "Old" },
      ] as never,
    );
    expect(records.map((r) => r.key)).toEqual(["a1", "a2", "permit-p9"]);
    const [pending, granted, orphan] = records;
    expect(pending).toMatchObject({ statusKind: "application", status: "submitted", href: "/console/permits/a1", year: "2026", lane: "action" });
    expect(granted).toMatchObject({ statusKind: "permit", status: "active", permitId: "p2", conditional: true, year: "2025", lane: "done" });
    // An orphan with no number still needs one, and its ledger state is unknown.
    expect(orphan).toMatchObject({ href: "/console/permits/p9", lane: "action", next: "Assign a permit number" });
    expect(orphan.paymentState).toBeUndefined();
  });

  it("filters: an application in review is not an active permit, and a refund is not a balance due", () => {
    const records = buildRecords(
      [app({}), app({ id: "a2", status: "granted", permitNumber: "K-2", permitStatus: "active", paymentState: "refunded" })],
      [],
    );
    const match = (key: string) => records.filter((r) => RECORD_FILTERS.find((f) => f.key === key)!.match(r)).map((r) => r.key);
    expect(match("in_review")).toEqual(["a1"]);
    expect(match("active")).toEqual(["a2"]);
    expect(match("payment_required")).toEqual([]);
  });

  it("carries a failed bank payment into the record, its lane and the Payment failed facet", () => {
    const records = buildRecords(
      [
        app({ id: "a3", status: "granted", permitNumber: "K-3", permitStatus: "active", paymentState: "open", balanceCents: 35000, paymentFailed: true }),
        app({ id: "a4", status: "granted", permitNumber: "K-4", permitStatus: "active", paymentState: "open", balanceCents: 35000 }),
      ],
      [],
    );
    const match = (key: string) => records.filter((r) => RECORD_FILTERS.find((f) => f.key === key)!.match(r)).map((r) => r.key);
    expect(records[0]).toMatchObject({ paymentFailed: true, lane: "action", next: "Payment failed: follow up or cancel" });
    expect(records[1]).toMatchObject({ paymentFailed: false, lane: "payment" });
    expect(match("payment_failed")).toEqual(["a3"]);
    expect(match("payment_required")).toEqual(["a3", "a4"]);
  });

  it("carries waitlist rank and waitlistedAt for waitlisted and offered records only", () => {
    const records = buildRecords(
      [
        app({ id: "w1", status: "waitlisted", waitlistPosition: 2, waitlistSize: 28, waitlistedAt: "2026-04-01T12:00:00Z" }),
        app({ id: "w2", status: "offered", waitlistPosition: 1, waitlistSize: 5, waitlistedAt: null }),
        app({ id: "w3", status: "withdrawn", waitlistPosition: 1, waitlistSize: 5, waitlistedAt: "2026-04-01T12:00:00Z" }),
      ],
      [],
    );
    expect(records[0]).toMatchObject({ waitlistPosition: 2, waitlistSize: 28, waitlistedAt: "2026-04-01T12:00:00Z" });
    expect(records[1]).toMatchObject({ waitlistPosition: 1, waitlistSize: 5, waitlistedAt: null });
    expect(records[2]).toMatchObject({ waitlistPosition: null, waitlistSize: null, waitlistedAt: null });
  });
});
