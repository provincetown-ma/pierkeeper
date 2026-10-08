import { describe, expect, it } from "vitest";
import { balanceButton } from "./balanceText";

describe("balanceButton", () => {
  it("shows the money due first", () => {
    expect(balanceButton(4200, 1000)).toEqual({ text: "$42.00 due", label: "Balance due $42.00. See your payments.", due: true });
  });
  it("shows unbilled account purchases when nothing is due", () => {
    expect(balanceButton(0, 1000)?.text).toBe("$10.00 on account");
    expect(balanceButton(0, 1000)?.due).toBe(false);
  });
  it("shows no button when nothing is owed", () => {
    expect(balanceButton(0, 0)).toBeNull();
  });
});
