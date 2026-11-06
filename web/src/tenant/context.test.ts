import { describe, it, expect, vi, afterEach } from "vitest";
import { contextHref, currentBasePath, currentSlug, subscribeContext, syncContextFromLocation } from "./context";

// Runs in the "town" Vitest project: jsdom starts at /provincetown/. setup.ts puts the start
// path back and syncs the context after each test.
describe("the context store", () => {
  const unsubs: (() => void)[] = [];
  afterEach(() => {
    unsubs.splice(0).forEach((u) => u());
  });

  it("reads the town from the path when the app loads", () => {
    expect(currentSlug()).toBe("provincetown");
    expect(currentBasePath()).toBe("/provincetown");
  });

  it("reads the town again after a move, and tells the subscribers once", () => {
    const fn = vi.fn();
    unsubs.push(subscribeContext(fn));
    window.history.pushState(null, "", "/gloucester/apply");
    syncContextFromLocation();
    expect(currentSlug()).toBe("gloucester");
    expect(currentBasePath()).toBe("/gloucester");
    expect(fn).toHaveBeenCalledTimes(1);
    syncContextFromLocation();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("is the root on a reserved page", () => {
    window.history.pushState(null, "", "/towns");
    syncContextFromLocation();
    expect(currentSlug()).toBeNull();
    expect(currentBasePath()).toBe("");
  });

  it("stops telling a subscriber after it unsubscribes", () => {
    const fn = vi.fn();
    subscribeContext(fn)();
    window.history.pushState(null, "", "/gloucester/");
    syncContextFromLocation();
    expect(fn).not.toHaveBeenCalled();
  });

  it("builds the address of a path in a context", () => {
    expect(contextHref("gloucester", "/?mooring=m1")).toBe("/gloucester/?mooring=m1");
    expect(contextHref(null, "/towns")).toBe("/towns");
    expect(contextHref("gloucester")).toBe("/gloucester/");
  });
});
