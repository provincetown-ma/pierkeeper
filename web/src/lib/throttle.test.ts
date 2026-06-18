import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { trailingThrottle } from "./throttle";

describe("trailingThrottle", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("invokes immediately on the first call", () => {
    const fn = vi.fn();
    const t = trailingThrottle(fn, 100);
    t(1);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenLastCalledWith(1);
  });

  it("coalesces rapid calls and fires the LAST args after the window", () => {
    const fn = vi.fn();
    const t = trailingThrottle(fn, 100);
    t(1); // immediate
    t(2);
    t(3); // within window → coalesced
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenLastCalledWith(3);
  });

  it("allows a new immediate call after the window elapses", () => {
    const fn = vi.fn();
    const t = trailingThrottle(fn, 100);
    t(1);
    vi.advanceTimersByTime(150);
    t(2);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenLastCalledWith(2);
  });

  it("cancel() drops a pending trailing call", () => {
    const fn = vi.fn();
    const t = trailingThrottle(fn, 100);
    t(1); // immediate
    t(2); // queued trailing
    expect(fn).toHaveBeenCalledTimes(1);
    t.cancel();
    vi.advanceTimersByTime(200);
    expect(fn).toHaveBeenCalledTimes(1); // trailing never fired
  });
});
