import type { AnchorHTMLAttributes, MouseEvent } from "react";
import { switchContext } from "./context";

type Props = AnchorHTMLAttributes<HTMLAnchorElement> & { href: string };

// ContextLink is a link to a page of another context (another town, or the root), with the full
// address ("/gloucester/apply", "/login?next=…"). It is a real anchor, so a new tab, a copied
// link and a modified click work as with any link. A plain click moves with switchContext, so
// the page does not load again (tenant/context.ts).
export function ContextLink({ href, onClick, target, ...rest }: Props) {
  function click(e: MouseEvent<HTMLAnchorElement>) {
    onClick?.(e);
    if (e.defaultPrevented || !plainClick(e) || (target && target !== "_self")) return;
    e.preventDefault();
    switchContext(href);
  }
  return <a {...rest} href={href} target={target} onClick={click} />;
}

// plainClick is true for a click with the main button and no modifier key. Ctrl, Cmd, Shift,
// Alt and the middle button keep the browser's own action (a new tab or a new window).
function plainClick(e: MouseEvent): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}
