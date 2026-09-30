import { describe, it, expect } from "vitest";
import { invoiceInDates, invoiceInTab, recordInYear, recordTabs, yearRange } from "./personFilters";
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

describe("year filters", () => {
  it("a permit belongs to every year its term touches", () => {
    const winter = { periodStart: "2026-09-01", periodEnd: "2027-03-01", year: "2026" };
    expect(recordInYear(winter, "2026")).toBe(true);
    expect(recordInYear(winter, "2027")).toBe(true);
    expect(recordInYear(winter, "2025")).toBe(false);
    expect(recordInYear(winter, "2028")).toBe(false);
    // No expiry: every year from its start.
    expect(recordInYear({ periodStart: "2024-05-01", periodEnd: null, year: "2024" }, "2030")).toBe(true);
    expect(recordInYear({ periodStart: "2024-05-01", periodEnd: null, year: "2024" }, "2023")).toBe(false);
  });

  it("an application with no term uses its own year; a partial year keeps everything", () => {
    expect(recordInYear({ year: "2026" }, "2026")).toBe(true);
    expect(recordInYear({ year: "2026" }, "2025")).toBe(false);
    expect(recordInYear({ year: "2026" }, "20")).toBe(true);
    expect(recordInYear({ year: "2026" }, "")).toBe(true);
  });

  it("the invoice year shortcut is Jan 1 to Dec 31", () => {
    expect(yearRange("2026")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(yearRange("202")).toBeNull();
  });
});
