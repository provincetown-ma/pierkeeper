import { describe, it, expect } from "vitest";
import { friendlyRequirement, friendlyRequirements } from "./stripeRequirements";

// These are the codes a real municipality account returned. Accounts v2 does NOT use the
// older v1 names, so a table written from memory misses almost every one.
const REAL = [
  "configuration.merchant.support.phone",
  "external_account",
  "identity.attestations.terms_of_service.account.date",
  "identity.attestations.terms_of_service.account.ip",
  "person.date_of_birth.day",
  "person.date_of_birth.month",
  "person.date_of_birth.year",
  "person.id_numbers.us_ssn_last_4",
];

describe("friendlyRequirements", () => {
  it("never shows a raw code for anything a municipality actually meets", () => {
    for (const code of REAL) {
      const r = friendlyRequirement(code);
      expect(r.label).not.toMatch(/[._]/);
      expect(r.label[0]).toBe(r.label[0].toUpperCase());
    }
  });

  it("collapses the codes into the tasks a person performs", () => {
    const list = friendlyRequirements(REAL);
    // Eight codes, but a person does five things: phone, bank, terms, birth date, SSN.
    expect(list).toHaveLength(5);
    expect(list.map((r) => r.label)).toEqual([
      "A public phone number",
      "Bank account details",
      "Acceptance of Stripe's terms",
      "Date of birth for the account representative",
      "Last 4 digits of the representative's Social Security number",
    ]);
  });

  it("says a sensitive number never reaches Harbor Master", () => {
    expect(friendlyRequirement("person.id_numbers.us_ssn_last_4").hint).toMatch(/never sees it/i);
  });

  it("explains the letterhead, including the wait", () => {
    const r = friendlyRequirement("identity.business_details.documents.primary_verification");
    expect(r.label).toMatch(/letterhead/i);
    expect(r.hint).toMatch(/2 to 3 days/);
  });

  it("keeps an unknown requirement readable and separate", () => {
    const r = friendlyRequirement("configuration.customer.some_future_thing");
    expect(r.label).toBe("Configuration customer some future thing");
    const two = friendlyRequirements(["a.b", "c.d"]);
    expect(two).toHaveLength(2);
  });

  it("survives an empty or missing code", () => {
    expect(friendlyRequirement("").label).toBe("Information Stripe has not named");
    expect(friendlyRequirement(undefined as unknown as string).label).toBe("Information Stripe has not named");
    expect(friendlyRequirements(undefined as unknown as string[])).toEqual([]);
  });

  it("reads a question from Stripe support as a task, not a code", () => {
    const r = friendlyRequirement("inquiry.other_business_inquiry");
    expect(r.label).toBe("Answer a question from Stripe");
    expect(r.key).toBe("inquiry");
  });
});
