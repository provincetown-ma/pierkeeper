import { describe, it, expect } from "vitest";
import { purchaseBody, shopGap, shopLines, shopTotal } from "./useShop";

const ice = { id: "p-ice", name: "Ice", unit: "bag", priceCents: 500, buyers: "anyone" as const };
const flares = { id: "p-flares", name: "Flares", unit: "each", priceCents: 2000, buyers: "members" as const };

describe("useShop helpers", () => {
  it("lists the products with a quantity, in catalog order, and totals them", () => {
    const qty = { "p-flares": 1, "p-ice": 2 };
    expect(shopLines([ice, flares], qty).map((l) => l.id)).toEqual(["p-ice", "p-flares"]);
    expect(shopTotal([ice, flares], qty)).toBe(3000);
    expect(shopTotal([ice, flares], {})).toBe(0);
  });

  it("builds the purchase request: lines with quantities, the settlement, a guest's email", () => {
    expect(purchaseBody([ice, flares], { "p-ice": 2 }, "pay_now", " Guest@x.test ")).toEqual({
      lines: [{ productId: "p-ice", quantity: 2 }],
      settlement: "pay_now",
      email: "Guest@x.test",
    });
    expect(purchaseBody([ice], { "p-ice": 1 }, "account", undefined)).toEqual({ lines: [{ productId: "p-ice", quantity: 1 }], settlement: "account" });
  });

  it("names the first gap in words", () => {
    expect(shopGap([], true, "")).toBe("Choose at least one product.");
    expect(shopGap([{ ...ice, quantity: 1 }], false, " ")).toBe("Enter your email.");
    expect(shopGap([{ ...ice, quantity: 1 }], false, "g@x.test")).toBeNull();
    expect(shopGap([{ ...ice, quantity: 1 }], true, "")).toBeNull();
  });
});
