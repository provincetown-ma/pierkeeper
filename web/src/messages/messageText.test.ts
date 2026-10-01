import { describe, it, expect } from "vitest";
import { channelsSentence, deliveryWords, hasAudience, toggle } from "./messageText";

describe("messageText", () => {
  it("knows an empty audience", () => {
    expect(hasAudience({})).toBe(false);
    expect(hasAudience({ everyone: true })).toBe(true);
    expect(hasAudience({ userIds: ["u"] })).toBe(true);
    expect(hasAudience({ permitTypeIds: [] })).toBe(false);
  });

  it("toggles values and drops an empty list", () => {
    expect(toggle(undefined, ["a", "b"], true)).toEqual(["a", "b"]);
    expect(toggle(["a", "b", "c"], ["a", "b"], false)).toEqual(["c"]);
    expect(toggle(["a"], ["a"], false)).toBeUndefined();
  });

  it("says what happened to a delivery", () => {
    expect(deliveryWords({ channel: "email", status: "pending", detail: "" })).toBe("Sending…");
    expect(deliveryWords({ channel: "sms", status: "skipped", detail: "No phone number in the profile" })).toBe("Not sent: No phone number in the profile");
    expect(deliveryWords({ channel: "email", status: "sent", detail: "", openedAt: "2026-09-30T19:04:00Z" })).toMatch(/^Opened /);
    expect(deliveryWords({ channel: "email", status: "sent", detail: "" })).toBe("Sent");
    expect(deliveryWords({ channel: "in_app", status: "sent", detail: "" }, null)).toBe("Not read yet");
    expect(deliveryWords({ channel: "in_app", status: "sent", detail: "" }, "2026-09-30T19:04:00Z")).toMatch(/^Read /);
  });

  it("joins channels in words", () => {
    expect(channelsSentence(["email"])).toBe("email");
    expect(channelsSentence(["email", "in_app"])).toBe("email and in the app");
    expect(channelsSentence(["email", "in_app", "sms"])).toBe("email, in the app and text");
  });
});
