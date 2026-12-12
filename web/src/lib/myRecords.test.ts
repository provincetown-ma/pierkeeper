import { describe, it, expect } from "vitest";
import { myApplicationRecord, myPermitRecord, paymentStateForCharges } from "./myRecords";

const charge = (over: Record<string, unknown>) =>
  ({ id: Math.random().toString(), kind: "permit_fee", description: "Fee", amountCents: 1000, glCode: "g", status: "owed", createdAt: "2026-01-01T00:00:00Z", ...over }) as never;

describe("paymentStateForCharges", () => {
  it("uses the server's precedence, never the balance", () => {
    expect(paymentStateForCharges([])).toBe("unbilled");
    expect(paymentStateForCharges([{ status: "void" }, { status: "void" }])).toBe("void");
    expect(paymentStateForCharges([{ status: "paid" }, { status: "owed" }])).toBe("open");
    expect(paymentStateForCharges([{ status: "paid" }, { status: "refunded" }])).toBe("paid");
    expect(paymentStateForCharges([{ status: "refunded" }, { status: "void" }])).toBe("refunded");
  });
});

describe("myPermitRecord", () => {
  const permit = { id: "p1", permitTypeId: "t", permitTypeName: "Kayak Rack", permitNumber: "K1", status: "active", periodStart: "2026-09-29", periodEnd: null, conditional: false } as never;

  it("sums part-payments into one fee and links to the personal page", () => {
    const mr = myPermitRecord(permit, [
      charge({ amountCents: 3400, status: "paid" }),
      charge({ amountCents: 2000, status: "paid" }),
      charge({ amountCents: 6600, status: "paid" }),
      charge({ amountCents: 300, status: "paid", kind: "convenience_fee" }),
    ]);
    expect(mr.record.href).toBe("/permits/K1");
    expect(mr.record.feeCents).toBe(12000); // the card processing fee is not the permit fee
    expect(mr.record.paymentState).toBe("paid");
    expect(mr.record.period).toBe("Sep 29, 2026 – no expiry");
    expect(mr.record.next).toBe("No expiry.");
    expect(mr.needsAction).toBe(false);
  });

  it("asks the holder to pay what is owed, with the invoice to pay it from", () => {
    const mr = myPermitRecord(permit, [
      charge({ amountCents: 5000, status: "refunded", invoiceId: "inv-1" }),
      charge({ amountCents: 5000, status: "owed", invoiceId: "inv-1" }),
    ]);
    expect(mr.record.paymentState).toBe("open");
    expect(mr.record.feeCents).toBe(5000); // the refunded line is not part of the fee
    expect(mr.record.balanceCents).toBe(5000);
    expect(mr.payInvoiceId).toBe("inv-1");
    expect(mr.needsAction).toBe(true);
    expect(mr.record.next).toBe(""); // the Pay button says it
  });
});

describe("myApplicationRecord", () => {
  it("names what the applicant must do next", () => {
    const app = (status: string) => ({ id: "a1", kind: "", status, permitTypeName: "Kayak Rack", reference: "2026-0003" }) as never;
    expect(myApplicationRecord(app("awaiting_applicant"), []).needsAction).toBe(true);
    expect(myApplicationRecord(app("offered"), []).record.next).toBe("A spot is available. Accept or decline it.");
    expect(myApplicationRecord(app("submitted"), []).needsAction).toBe(false);
    expect(myApplicationRecord(app("submitted"), []).record.href).toBe("/permits/a1");
  });

  it("exposes waitlistedAt and server rank only for active waitlist states", () => {
    const waitlisted = {
      id: "a2",
      kind: "",
      status: "waitlisted",
      permitTypeName: "Mooring",
      reference: "2026-0008",
      waitlistPosition: 4,
      waitlistSize: 30,
      waitlistedAt: "2026-02-10T12:00:00Z",
    };
    const mr = myApplicationRecord(waitlisted as never, []);
    expect(mr.waitlistedAt).toBe("2026-02-10T12:00:00Z");
    expect(mr.record.waitlistedAt).toBe("2026-02-10T12:00:00Z");
    expect(mr.record.waitlistPosition).toBe(4);
    expect(mr.record.waitlistSize).toBe(30);
    expect(mr.record.next).toBe("On the waitlist (#4 of 30).");

    const missingDate = { ...waitlisted, waitlistedAt: null };
    expect(myApplicationRecord(missingDate as never, []).waitlistedAt).toBeNull();

    const withdrawn = { ...waitlisted, status: "withdrawn" };
    expect(myApplicationRecord(withdrawn as never, []).waitlistedAt).toBeNull();
    expect(myApplicationRecord(withdrawn as never, []).record.waitlistPosition).toBeNull();
  });
});
