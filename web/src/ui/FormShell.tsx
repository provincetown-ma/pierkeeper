import type { FormEvent, ReactNode } from "react";

/**
 * A form wrapper that degrades to a <div> when embedded inside another form.
 *
 * HTML forbids nested <form> elements: the parser silently drops the inner one, so its
 * onSubmit never fires and its submit button posts the OUTER form instead. That is not a
 * theoretical problem — the vessel form inside the Apply form looked like it saved a boat
 * while actually submitting the application, and the policy form inside the vessel form
 * had the same defect. React renders the nesting happily and jsdom tolerates it, so this
 * class of bug survives unit tests and only shows up in a real browser.
 *
 * Embedded forms therefore render a <div> and submit via an explicit button onClick.
 */
export function FormShell({
  embedded,
  onSubmit,
  className,
  "aria-label": ariaLabel,
  children,
}: {
  embedded?: boolean;
  onSubmit: (e?: FormEvent) => void;
  className?: string;
  "aria-label"?: string;
  children: ReactNode;
}) {
  if (embedded) {
    return (
      <div role={ariaLabel ? "group" : undefined} aria-label={ariaLabel} className={className}>
        {children}
      </div>
    );
  }
  return (
    <form onSubmit={onSubmit} aria-label={ariaLabel} className={className}>
      {children}
    </form>
  );
}
