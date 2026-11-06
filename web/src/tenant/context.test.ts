import { describe, it, expect, vi, afterEach } from "vitest";
import {
  contextHref,
  currentBasePath,
  currentSlug,
  registerShell,
  subscribeContext,
  switchContext,
  syncContextFromLocation,
} from "./context";
import { stubLocation } from "../test/stubLocation";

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

// ContextShell.test.tsx covers switchContext with a shell. Without one, it loads the document.
describe("switchContext without a shell", () => {
  it("loads the document with assign", () => {
    const { assign, replace } = stubLocation();
    switchContext("/gloucester/apply");
    expect(assign).toHaveBeenCalledWith("/gloucester/apply");
    expect(replace).not.toHaveBeenCalled();
    expect(currentSlug()).toBe("provincetown");
  });

  it("loads the document with replace when asked to replace", () => {
    const { assign, replace } = stubLocation();
    switchContext("/towns", { replace: true });
    expect(replace).toHaveBeenCalledWith("/towns");
    expect(assign).not.toHaveBeenCalled();
  });

  it("loads the document again after the last shell ends, even if it ends twice", () => {
    const end = registerShell();
    end();
    end();
    const { assign } = stubLocation();
    switchContext("/gloucester/");
    expect(assign).toHaveBeenCalledWith("/gloucester/");
  });

  it("moves with the history while a shell is registered", () => {
    const end = registerShell();
    try {
      const pop = vi.fn();
      window.addEventListener("popstate", pop);
      switchContext("/gloucester/apply?x=1", { replace: true });
      window.removeEventListener("popstate", pop);
      expect(window.location.pathname).toBe("/gloucester/apply");
      expect(window.location.search).toBe("?x=1");
      expect(currentSlug()).toBe("gloucester");
      expect(pop).toHaveBeenCalledTimes(1);
    } finally {
      end();
    }
  });
});
