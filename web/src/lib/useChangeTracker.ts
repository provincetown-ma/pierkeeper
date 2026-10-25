import { useRef } from "react";

/**
 * Tells an effect whether `value` changed since the effect last asked. Call the returned
 * function once per effect run.
 *
 * Use it when an effect runs for several reasons (the URL changed, a list finished loading)
 * but must act on only one of them. The permit-type and vessel-type builders close the form
 * only when the URL changes back to the list: closing it whenever their effect ran threw
 * away a "New" form that was opened before the list arrived.
 */
export function useChangeTracker<T>(value: T): () => boolean {
  const last = useRef(value);
  return () => {
    const changed = !Object.is(last.current, value);
    last.current = value;
    return changed;
  };
}
