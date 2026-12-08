import type { AnchorHTMLAttributes, MouseEvent } from "react";

type Props = AnchorHTMLAttributes<HTMLAnchorElement> & { href: string };

/** Static stub for ContextLink that keeps navigation inside the mock shell over file://. */
export function ContextLink({ href, onClick, target, ...rest }: Props) {
  function click(e: MouseEvent<HTMLAnchorElement>) {
    onClick?.(e);
    if (e.defaultPrevented || (target && target !== "_self")) return;
    e.preventDefault();
    window.dispatchEvent(new CustomEvent("mock-navigate", { detail: { href } }));
  }
  return <a {...rest} href={`#${href}`} target={target} onClick={click} />;
}
