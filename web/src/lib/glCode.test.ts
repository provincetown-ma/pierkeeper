import { describe, it, expect } from "vitest";
import { glCodeUsable } from "./glCode";

describe("glCodeUsable", () => {
  it("accepts an active, real GL code", () => {
    expect(glCodeUsable({ code: "4200-KAYAK", active: true })).toBe(true);
  });
  it("refuses a missing, inactive or placeholder code", () => {
    expect(glCodeUsable(null)).toBe(false);
    expect(glCodeUsable({ code: "4200-KAYAK", active: false })).toBe(false);
    expect(glCodeUsable({ code: "UNASSIGNED", active: true })).toBe(false);
    expect(glCodeUsable({ code: " unassigned ", active: true })).toBe(false);
  });
});
