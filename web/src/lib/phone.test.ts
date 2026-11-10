import { describe, expect, it } from "vitest";
import { formatPhone, normalizePhone, PHONE_ERROR } from "./phone";

describe("normalizePhone", () => {
  it.each([
    ["508-555-0142", "+15085550142"],
    ["(508) 555 0142", "+15085550142"],
    ["508.555.0142", "+15085550142"],
    ["1 508 555 0142", "+15085550142"],
    ["+1 508 555 0142", "+15085550142"],
    ["  +15085550142  ", "+15085550142"],
    ["+44 20 7946 0958", "+442079460958"],
    ["+442079460958", "+442079460958"],
  ])("accepts %s", (input, want) => {
    expect(normalizePhone(input)).toBe(want);
  });

  it.each([
    "", "   ", "555-0142", "123-456-7890", "508-155-0142", "5085550142x", "call after 5",
    "+0123456789", "+1234", "+1234567890123456", "1 123 456 7890", "00 44 20 7946 0958",
  ])("refuses %j", (input) => {
    expect(normalizePhone(input)).toBeNull();
  });

  it("states the error in plain words", () => {
    expect(PHONE_ERROR).toBe("Enter a 10-digit phone number, for example 508-555-0142.");
  });
});

describe("formatPhone", () => {
  it("formats a US number and leaves anything else as stored", () => {
    expect(formatPhone("+15085550142")).toBe("(508) 555-0142");
    expect(formatPhone("+442079460958")).toBe("+442079460958");
    expect(formatPhone("")).toBe("");
    expect(formatPhone(null)).toBe("");
    expect(formatPhone(undefined)).toBe("");
    expect(formatPhone("not a phone")).toBe("not a phone");
  });
});
