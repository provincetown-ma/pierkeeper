import { describe, it, expect } from "vitest";
import { invoiceInDates, invoiceInTab, recordTabs } from "./personFilters";
import type { HMRecord } from "./records";

const rec = (over: Partial<HMRecord>): HMRecord =>
  ({ key: "k", href: "/x", who: "", typeName: "T", status: "active", statusKind: "permit", conditional: false, balanceCents: 0, paidCents: 0, paymentFailed: false, year: null, lane: "done", next: "", permitNumber: "P-1", paymentState: "paid", ...over }) as HMRecord;

describe("recordTabs", () => {
  it("puts an application in progress under Pending, a finished one under Expired", () => {
    expect(recordTabs(rec({ statusKind: "application", status: "submitted" }))).toEqual(["pending"]);
    expect(recordTabs(rec({ statusKind: "application", status: "awaiting_applicant" }))).toEqual(["pending"]);
    expect(recordTabs(rec({ statusKind: "application", status: "rejected" }))).toEqual(["expired"]);
  });

  it("an active permit is Active, and also Pending when something is outstanding", () => {
    expect(recordTabs(rec({}))).toEqual(["active"]);
    expect(recordTabs(rec({ paymentState: "open", balanceCents: 5000 }))).toEqual(["active", "pending"]);
    expect(recordTabs(rec({ permitNumber: undefined }))).toEqual(["active", "pending"]);
    expect(recordTabs(rec({ conditional: true }))).toEqual(["active", "pending"]);
  });

  it("an expired or revoked permit is Expired", () => {
    expect(recordTabs(rec({ status: "expired" }))).toEqual(["expired"]);
    expect(recordTabs(rec({ status: "revoked" }))).toEqual(["expired"]);
  });
});

describe("invoice filters", () => {
  it("Due is open with money owed; Paid is settled; All is everything", () => {
    expect(invoiceInTab({ status: "open", balanceCents: 100 }, "due")).toBe(true);
    expect(invoiceInTab({ status: "paid", balanceCents: 0 }, "due")).toBe(false);
    expect(invoiceInTab({ status: "paid", balanceCents: 0 }, "paid")).toBe(true);
    expect(invoiceInTab({ status: "void", balanceCents: 0 }, "all")).toBe(true);
  });

  it("keeps an invoice issued within the dates, both ends inclusive", () => {
    const issued = new Date(2026, 8, 15, 12).toISOString(); // Sep 15, 2026, local noon
    expect(invoiceInDates(issued, "", "")).toBe(true);
    expect(invoiceInDates(issued, "2026-09-15", "2026-09-15")).toBe(true);
    expect(invoiceInDates(issued, "2026-09-16", "")).toBe(false);
    expect(invoiceInDates(issued, "", "2026-09-14")).toBe(false);
  });
});
