import { describe, it, expect } from "vitest";
import { cardLabel, paymentMethodLabel } from "./format";

// The card is named the same way everywhere, and the same way the server's activity names it.
describe("cardLabel / paymentMethodLabel", () => {
  it("names the card that paid", () => {
    expect(cardLabel("visa", "4242")).toBe("Visa •••• 4242");
    expect(cardLabel("amex", "0005")).toBe("American Express •••• 0005");
    expect(cardLabel("link", null)).toBe("Link");
    expect(cardLabel(null, null)).toBe("card");
    expect(cardLabel("new_brand", "1111")).toBe("New brand •••• 1111");
  });
  it("names an offline method plainly and a card by its card", () => {
    expect(paymentMethodLabel("check")).toBe("check");
    expect(paymentMethodLabel("card", "mastercard", "4444")).toBe("Mastercard •••• 4444");
    expect(paymentMethodLabel("card")).toBe("card");
  });
  it("names a bank payment as Bank", () => {
    expect(cardLabel("us_bank_account", "6789")).toBe("Bank •••• 6789");
    expect(paymentMethodLabel("us_bank_account", "us_bank_account", "6789")).toBe("Bank •••• 6789");
    expect(paymentMethodLabel("us_bank_account")).toBe("Bank");
  });
});
