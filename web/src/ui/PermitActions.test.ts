import { describe, it, expect } from "vitest";
import { successMessage } from "./PermitActions";

// The flash after a refund or revoke says what actually happened, never more.
describe("successMessage", () => {
  it("names each outcome", () => {
    expect(successMessage("refund", false, true, 2, 35000)).toBe("$350.00 refunded. The permit stays active and is back to unpaid.");
    expect(successMessage("refund", true, true, 1, 5000)).toBe("Permit revoked and $50.00 refunded.");
    expect(successMessage("revoke", true, false, 0, 0)).toBe("Permit revoked. Its payments stand.");
    expect(successMessage("revoke", true, true, 1, 5000)).toBe("Permit revoked and $50.00 refunded.");
    expect(successMessage("revoke", true, true, 0, 0)).toBe("Permit revoked. Nothing had been paid, so nothing was refunded.");
  });
});
