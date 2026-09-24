import { useEffect, useRef, useState } from "react";
import { Button } from "./Button";

/**
 * The Save control for a form that stays on the page after saving.
 *
 * A flash message is not enough on its own. It disappears, and it leaves the form looking
 * exactly as it did before, so the person cannot tell later whether their change was kept.
 *
 * This button answers that question at any time:
 *   - Nothing edited  -> disabled. There is nothing to save.
 *   - Saving          -> "Saving…", disabled, so nobody presses twice.
 *   - Just saved      -> "Saved ✓" for a moment, then back to disabled.
 *   - Edited again    -> enabled.
 *
 * Forms that create something (a new invoice, a new policy) should collapse instead, and
 * a single-form detail page should return to its list. See convention #18.
 */
export function SaveButton({
  dirty,
  busy,
  label = "Save",
  ...props
}: {
  /** True when the form differs from what was last saved. */
  dirty: boolean;
  /** True while the request is in flight. */
  busy?: boolean;
  label?: string;
} & Omit<React.ComponentProps<typeof Button>, "children" | "disabled">) {
  const [justSaved, setJustSaved] = useState(false);
  const wasDirty = useRef(false);

  useEffect(() => {
    if (dirty) {
      wasDirty.current = true;
      setJustSaved(false);
      return;
    }
    // Clean again after having been edited: the save succeeded.
    if (!wasDirty.current || busy) return;
    wasDirty.current = false;
    setJustSaved(true);
    const t = setTimeout(() => setJustSaved(false), 2500);
    return () => clearTimeout(t);
  }, [dirty, busy]);

  return (
    <Button {...props} type="submit" disabled={busy || !dirty}>
      {busy ? "Saving…" : justSaved ? "Saved ✓" : label}
    </Button>
  );
}
