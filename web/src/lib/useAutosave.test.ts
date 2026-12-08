import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useState } from "react";
import { useAutosave } from "./useAutosave";

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useAutosave", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("debounces schedule() calls and keeps 'saved' until the next edit or reset", async () => {
    const save = vi.fn(async () => {});
    const { result } = renderHook(() => useAutosave({ save, delayMs: 800 }));

    expect(result.current.status).toBe("idle");

    act(() => result.current.schedule());
    expect(result.current.status).toBe("pending");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(save).not.toHaveBeenCalled();

    // Resets debounce window on second edit.
    act(() => result.current.schedule());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(save).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe("saved");

    // Stays 'saved' even after time passes.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(result.current.status).toBe("saved");

    act(() => result.current.reset());
    expect(result.current.status).toBe("idle");
  });

  it("reads latest React state via ref when saving", async () => {
    const saved: string[] = [];
    const { result } = renderHook(() => {
      const [val, setVal] = useState("a");
      const autosave = useAutosave({
        save: async () => {
          saved.push(val);
        },
      });
      return { val, setVal, autosave };
    });

    act(() => {
      result.current.setVal("b");
      result.current.autosave.schedule();
    });
    act(() => {
      result.current.setVal("c");
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    expect(saved).toEqual(["c"]);
  });

  it("handles boolean, object, and thrown errors and recovers on retry()", async () => {
    let mode: "false" | "obj" | "throw" | "ok" = "false";
    const save = vi.fn(async () => {
      if (mode === "false") return false;
      if (mode === "obj") return { ok: false, error: "Server refused." };
      if (mode === "throw") throw new Error("Network down");
      return { ok: true };
    });

    const { result } = renderHook(() => useAutosave({ save }));

    let ok = true;
    await act(async () => {
      ok = await result.current.saveNow();
    });
    expect(ok).toBe(false);
    expect(result.current.status).toBe("error");
    expect(result.current.error).toBe("Could not save changes.");

    mode = "obj";
    await act(async () => {
      ok = await result.current.retry();
    });
    expect(ok).toBe(false);
    expect(result.current.status).toBe("error");
    expect(result.current.error).toBe("Server refused.");

    mode = "throw";
    await act(async () => {
      ok = await result.current.retry();
    });
    expect(ok).toBe(false);
    expect(result.current.status).toBe("error");
    expect(result.current.error).toBe("Network down");

    mode = "ok";
    await act(async () => {
      ok = await result.current.retry();
    });
    expect(ok).toBe(true);
    expect(result.current.status).toBe("saved");
    expect(result.current.error).toBeNull();
  });

  it("skips save when validate() returns false and returns false from saveNow() and flush()", async () => {
    let valid = false;
    const save = vi.fn(async () => {});
    const { result } = renderHook(() => useAutosave({ save, validate: () => valid }));

    act(() => result.current.schedule());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    expect(save).not.toHaveBeenCalled();
    expect(result.current.status).not.toBe("saved");

    let saveNowOk = true;
    await act(async () => {
      saveNowOk = await result.current.saveNow();
    });
    expect(saveNowOk).toBe(false);
    expect(save).not.toHaveBeenCalled();

    let flushOk = true;
    await act(async () => {
      flushOk = await result.current.flush();
    });
    expect(flushOk).toBe(false);
    expect(save).not.toHaveBeenCalled();

    valid = true;
    act(() => result.current.schedule());
    await act(async () => {
      flushOk = await result.current.flush();
    });
    expect(flushOk).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe("saved");
  });

  it("serializes in-flight saves and runs one queued follow-up with latest state", async () => {
    const first = deferred<void>();
    const second = deferred<void>();
    let call = 0;
    const seen: string[] = [];
    let current = "v1";

    const save = vi.fn(async () => {
      call += 1;
      seen.push(current);
      if (call === 1) return first.promise;
      return second.promise;
    });

    const { result } = renderHook(() => useAutosave({ save }));

    let p1!: Promise<boolean>;
    let p2!: Promise<boolean>;
    let p3!: Promise<boolean>;

    act(() => {
      p1 = result.current.saveNow();
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe("saving");

    // Two edits arrive while request 1 is in flight -> queue one follow-up.
    current = "v2";
    act(() => {
      p2 = result.current.saveNow();
    });
    current = "v3";
    act(() => {
      p3 = result.current.saveNow();
    });
    expect(save).toHaveBeenCalledTimes(1);

    await act(async () => {
      first.resolve();
      await Promise.resolve();
    });
    expect(save).toHaveBeenCalledTimes(2);

    await act(async () => {
      second.resolve();
      await Promise.resolve();
    });

    await expect(p1).resolves.toBe(true);
    await expect(p2).resolves.toBe(true);
    await expect(p3).resolves.toBe(true);
    expect(seen).toEqual(["v1", "v3"]);
    expect(result.current.status).toBe("saved");
  });

  it("queues a debounced timer that fires while a save is still in flight", async () => {
    const first = deferred<void>();
    const second = deferred<void>();
    let call = 0;
    const save = vi.fn(async () => {
      call += 1;
      return call === 1 ? first.promise : second.promise;
    });

    const { result } = renderHook(() => useAutosave({ save, delayMs: 200 }));

    act(() => {
      void result.current.saveNow();
      result.current.schedule();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    // Still only 1 call in flight.
    expect(save).toHaveBeenCalledTimes(1);

    await act(async () => {
      first.resolve();
      await Promise.resolve();
    });
    expect(save).toHaveBeenCalledTimes(2);

    await act(async () => {
      second.resolve();
      await Promise.resolve();
    });
    expect(result.current.status).toBe("saved");
  });

  it("ignores stale in-flight completion after reset() and guards unmount", async () => {
    const first = deferred<void>();
    const save = vi.fn(async () => first.promise);

    const { result, unmount } = renderHook(() => useAutosave({ save }));

    act(() => {
      void result.current.saveNow();
    });
    expect(result.current.status).toBe("saving");

    act(() => result.current.reset());
    expect(result.current.status).toBe("idle");

    await act(async () => {
      first.resolve();
      await Promise.resolve();
    });
    expect(result.current.status).toBe("idle");

    // Unmount clears pending timer without running save.
    act(() => result.current.schedule());
    unmount();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("does nothing when disabled", async () => {
    const save = vi.fn(async () => {});
    const { result } = renderHook(() => useAutosave({ save, enabled: false }));

    act(() => result.current.schedule());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(result.current.status).toBe("idle");
    expect(save).not.toHaveBeenCalled();

    await expect(result.current.saveNow()).resolves.toBe(true);
    await expect(result.current.flush()).resolves.toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it("flush() awaits in-flight failure without duplicating, and retries pre-existing error", async () => {
    const first = deferred<boolean>();
    let nextResult = true;
    let call = 0;
    const save = vi.fn(async () => {
      call += 1;
      if (call === 1) return first.promise;
      return nextResult;
    });

    const { result } = renderHook(() => useAutosave({ save }));

    act(() => {
      void result.current.saveNow();
    });

    let flushRes = true;
    let flushPromise!: Promise<boolean>;
    act(() => {
      flushPromise = result.current.flush().then((ok) => {
        flushRes = ok;
        return ok;
      });
    });

    await act(async () => {
      first.resolve(false);
      await flushPromise;
    });

    expect(flushRes).toBe(false);
    expect(save).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe("error");

    // Calling flush() again when already in error state retries once.
    nextResult = true;
    await act(async () => {
      flushRes = await result.current.flush();
    });
    expect(flushRes).toBe(true);
    expect(save).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe("saved");
  });
});
