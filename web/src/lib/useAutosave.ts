import { useCallback, useEffect, useRef, useState } from "react";

export type AutosaveStatus = "idle" | "pending" | "saving" | "saved" | "error";

export type AutosaveResult = boolean | void | { ok: boolean; error?: string };

export interface UseAutosaveOptions {
  /** Runs the save request. Always read through a ref so closures stay fresh. */
  save: () => Promise<AutosaveResult>;
  /** Optional check before saving. Returning false skips the save and keeps the draft. */
  validate?: () => boolean;
  /** Debounce delay in milliseconds for schedule(). Defaults to 800. */
  delayMs?: number;
  /** Disables schedule() and saveNow() when false. Defaults to true. */
  enabled?: boolean;
}

export interface AutosaveControls {
  status: AutosaveStatus;
  error: string | null;
  schedule: () => void;
  saveNow: () => Promise<boolean>;
  flush: () => Promise<boolean>;
  retry: () => Promise<boolean>;
  reset: () => void;
}

const DEFAULT_ERROR = "Could not save changes.";

function parseOutcome(res: AutosaveResult): { ok: boolean; error: string | null } {
  if (res === false) return { ok: false, error: DEFAULT_ERROR };
  if (res && typeof res === "object" && "ok" in res && !res.ok) {
    const msg = typeof res.error === "string" && res.error.trim() ? res.error.trim() : DEFAULT_ERROR;
    return { ok: false, error: msg };
  }
  return { ok: true, error: null };
}

/**
 * Shared autosave hook for inline editing and map editors.
 *
 * Debounces typing via schedule(), saves discrete changes via saveNow(),
 * serializes in-flight requests, and flushes pending edits on blur or close.
 */
export function useAutosave(opts: UseAutosaveOptions): AutosaveControls {
  const { delayMs = 800, enabled = true } = opts;

  const [status, setStatus] = useState<AutosaveStatus>("idle");
  const [error, setError] = useState<string | null>(null);

  const statusRef = useRef<AutosaveStatus>("idle");
  const saveRef = useRef(opts.save);
  saveRef.current = opts.save;
  const validateRef = useRef(opts.validate);
  validateRef.current = opts.validate;
  const delayRef = useRef(delayMs);
  delayRef.current = delayMs;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const mountedRef = useRef(true);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const generationRef = useRef(0);
  const inFlightRef = useRef<Promise<boolean> | null>(null);
  const queuedRef = useRef(false);
  const queuedResolversRef = useRef<Array<(ok: boolean) => void>>([]);

  const setStatusSafe = useCallback((next: AutosaveStatus) => {
    statusRef.current = next;
    if (mountedRef.current) setStatus(next);
  }, []);

  const setErrorSafe = useCallback((next: string | null) => {
    if (mountedRef.current) setError(next);
  }, []);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearTimer();
      generationRef.current += 1;
      queuedRef.current = false;
      const resolvers = queuedResolversRef.current.splice(0);
      for (const resolve of resolvers) resolve(false);
    };
  }, [clearTimer]);

  const runLoop = useCallback(
    (initialResolvers: Array<(ok: boolean) => void>): Promise<boolean> => {
      const p = (async () => {
        let resolvers = initialResolvers;
        let lastOk = true;

        while (true) {
          const gen = generationRef.current;

          if (validateRef.current && !validateRef.current()) {
            clearTimer();
            if (mountedRef.current && gen === generationRef.current) {
              setStatusSafe("idle");
            }
            for (const r of resolvers) r(false);
            lastOk = false;
            break;
          }

          setStatusSafe("saving");
          setErrorSafe(null);

          let outcome: { ok: boolean; error: string | null };
          try {
            const res = await saveRef.current();
            outcome = parseOutcome(res);
          } catch (err) {
            const msg = err instanceof Error && err.message.trim() ? err.message.trim() : DEFAULT_ERROR;
            outcome = { ok: false, error: msg };
          }

          if (!mountedRef.current || gen !== generationRef.current) {
            for (const r of resolvers) r(false);
            lastOk = false;
            break;
          }

          for (const r of resolvers) r(outcome.ok);
          lastOk = outcome.ok;

          if (queuedRef.current) {
            queuedRef.current = false;
            resolvers = queuedResolversRef.current.splice(0);
            continue;
          }

          // A debounced schedule() ran while this request was in flight; leave status pending.
          if (timerRef.current !== null) {
            break;
          }

          if (outcome.ok) {
            setStatusSafe("saved");
            setErrorSafe(null);
          } else {
            setStatusSafe("error");
            setErrorSafe(outcome.error);
          }
          break;
        }

        return lastOk;
      })().finally(() => {
        if (inFlightRef.current === p) inFlightRef.current = null;
      });

      inFlightRef.current = p;
      return p;
    },
    [clearTimer, setErrorSafe, setStatusSafe],
  );

  const saveNow = useCallback((): Promise<boolean> => {
    if (!enabledRef.current) return Promise.resolve(true);
    clearTimer();

    if (validateRef.current && !validateRef.current()) {
      queuedRef.current = false;
      const pending = queuedResolversRef.current.splice(0);
      for (const r of pending) r(false);
      if (inFlightRef.current === null) setStatusSafe("idle");
      return Promise.resolve(false);
    }

    if (inFlightRef.current !== null) {
      queuedRef.current = true;
      return new Promise<boolean>((resolve) => {
        queuedResolversRef.current.push(resolve);
      });
    }

    return new Promise<boolean>((resolve) => {
      void runLoop([resolve]);
    });
  }, [clearTimer, runLoop, setStatusSafe]);

  const schedule = useCallback(() => {
    if (!enabledRef.current) return;
    clearTimer();
    setErrorSafe(null);
    setStatusSafe("pending");
    const gen = generationRef.current;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (!mountedRef.current || gen !== generationRef.current || !enabledRef.current) return;
      if (inFlightRef.current !== null) {
        queuedRef.current = true;
        return;
      }
      void runLoop([]);
    }, delayRef.current);
  }, [clearTimer, runLoop, setErrorSafe, setStatusSafe]);

  const flush = useCallback(async (): Promise<boolean> => {
    const gen = generationRef.current;
    const hadInFlight = inFlightRef.current !== null;
    let inFlightOk = true;
    if (inFlightRef.current !== null) {
      inFlightOk = await inFlightRef.current;
    }
    if (!mountedRef.current || gen !== generationRef.current) return true;
    if (!enabledRef.current) return true;

    if (validateRef.current && !validateRef.current()) {
      clearTimer();
      if (inFlightRef.current === null) setStatusSafe("idle");
      return false;
    }

    if (hadInFlight && !inFlightOk && timerRef.current === null && statusRef.current === "error") {
      return false;
    }

    if (timerRef.current !== null || statusRef.current === "pending" || statusRef.current === "error") {
      return saveNow();
    }

    return true;
  }, [clearTimer, saveNow]);

  const retry = useCallback(() => saveNow(), [saveNow]);

  const reset = useCallback(() => {
    clearTimer();
    generationRef.current += 1;
    queuedRef.current = false;
    const pending = queuedResolversRef.current.splice(0);
    for (const r of pending) r(false);
    inFlightRef.current = null;
    setStatusSafe("idle");
    setErrorSafe(null);
  }, [clearTimer, setErrorSafe, setStatusSafe]);

  return { status, error, schedule, saveNow, flush, retry, reset };
}
