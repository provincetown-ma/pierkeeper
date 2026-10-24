import { describe, it, expect, beforeEach } from "vitest";
import { clearPurchaseToken, getPurchaseToken, setPurchaseToken, tokenRoute } from "./purchaseToken";

describe("purchase token", () => {
  beforeEach(() => clearPurchaseToken());

  it("names the five holder payment routes and nothing else", () => {
    const inv = "/api/v1/invoices/0f3c9f0e-0000-4000-8000-000000000001";
    for (const p of [inv, `${inv}/payment-options`, `${inv}/checkout`, "/api/v1/checkout/status", "/api/v1/checkout/cancel"]) {
      expect(tokenRoute(p), p).toBe(true);
    }
    for (const p of ["/api/v1/invoices/mine", "/api/v1/me/account", "/api/v1/shop/purchases", "/api/v1/auth/me", `${inv}/resend`]) {
      expect(tokenRoute(p), p).toBe(false);
    }
  });

  it("keeps the token for the invoice it opens, and clears it", () => {
    expect(getPurchaseToken()).toBeNull();
    setPurchaseToken({ token: "t1", invoiceId: "inv-1" });
    expect(getPurchaseToken()).toEqual({ token: "t1", invoiceId: "inv-1" });
    expect(sessionStorage.getItem("harbor.purchaseToken")).toContain("inv-1");
    clearPurchaseToken();
    expect(getPurchaseToken()).toBeNull();
    expect(sessionStorage.getItem("harbor.purchaseToken")).toBeNull();
  });
});
