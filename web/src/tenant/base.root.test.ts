import { describe, it, expect } from "vitest";
import { currentSlug, currentBasePath } from "./context";
import { apiPath, appBase } from "../lib/appBase";

// Runs in the "root" Vitest project: jsdom is at http://localhost/, the platform's root.
describe("the root context", () => {
  it("has no town, an empty base path and the root API", () => {
    expect(window.location.pathname).toBe("/");
    expect(currentSlug()).toBeNull();
    expect(currentBasePath()).toBe("");
    expect(apiPath("/x")).toBe("/api/v1/x");
    expect(appBase()).toBe(window.location.origin);
  });
});
