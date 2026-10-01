import { describe, it, expect } from "vitest";
import { csvCell, earnedCsv, owedCsv, presetRange, type EarnedReport, type OwedReport, type ReportLine } from "./accounting";

const line = (over: Partial<ReportLine>): ReportLine => ({
  chargeId: "c", kind: "manual", description: "Dock slip", amountCents: 30000, glCode: "7300", method: "check",
  reference: "#1", at: "2026-03-05T15:00:00Z", invoiceId: null, invoiceReference: "2026-0001",
  holderUserId: "u", holderName: "Ann Lee", holderEmail: "ann@x.test", clearing: false, ageDays: 0, ...over,
});

describe("presetRange", () => {
  const today = new Date(2026, 2, 15); // Mar 15, 2026
  it("covers whole months and years", () => {
    expect(presetRange("this_month", today)).toEqual({ from: "2026-03-01", to: "2026-03-31" });
    expect(presetRange("last_month", today)).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(presetRange("this_year", today)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(presetRange("last_year", today)).toEqual({ from: "2025-01-01", to: "2025-12-31" });
  });
  it("crosses the year in January", () => {
    expect(presetRange("last_month", new Date(2026, 0, 10))).toEqual({ from: "2025-12-01", to: "2025-12-31" });
  });
});

describe("csv", () => {
  it("quotes and defuses formulas", () => {
    expect(csvCell("a,b")).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvCell(-5)).toBe("-5");
  });

  it("writes payments positive and refunds negative, by date", () => {
    const r = {
      collected: [line({ at: "2026-03-05T15:00:00Z" })],
      refunded: [line({ at: "2026-03-01T15:00:00Z", amountCents: 2500, description: "Cleat" })],
    } as EarnedReport;
    const rows = earnedCsv(r).trim().split("\r\n");
    expect(rows[0]).toMatch(/^Date,Type,GL code/);
    expect(rows[1]).toContain("Refund,7300,Cleat");
    expect(rows[1]).toContain("-25.00");
    expect(rows[2]).toContain("Payment,7300,Dock slip,Ann Lee,ann@x.test,2026-0001,check,#1,300.00");
  });

  it("lists owed lines with their age", () => {
    const r = { lines: [line({ ageDays: 45, amountCents: 1500 })] } as OwedReport;
    expect(owedCsv(r).trim().split("\r\n")[1]).toBe("2026-03-05,45,7300,Dock slip,Ann Lee,ann@x.test,2026-0001,15.00");
  });
});
