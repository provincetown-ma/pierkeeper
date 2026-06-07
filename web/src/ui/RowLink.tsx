import { Link } from "react-router-dom";
import type { ReactNode } from "react";

/** A clickable full-row list item: the whole row navigates to `to`; `actions` (e.g. a Deactivate
 *  button) sit OUTSIDE the link so they don't trigger navigation. Keyboard-accessible (real Link). */
export function RowLink({ to, actions, children }: { to: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-center justify-between px-4 py-3 hover:bg-slate-50">
      <Link to={to} className="flex-1 min-w-0 block">{children}</Link>
      {actions && <div className="ml-3 shrink-0" onClick={(e) => e.stopPropagation()}>{actions}</div>}
    </li>
  );
}
