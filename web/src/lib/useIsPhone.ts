import { useEffect, useState } from "react";

const DEFAULT_PHONE_BREAKPOINT_PX = 768;

function readIsPhone(breakpoint: number): boolean {
  if (typeof window === "undefined") return false;
  if (typeof window.matchMedia === "function" && window.matchMedia(`(max-width: ${breakpoint - 1}px)`).matches) {
    return true;
  }
  if (typeof window.innerWidth === "number" && window.innerWidth > 0) {
    return window.innerWidth < breakpoint;
  }
  return false;
}

/** Report whether the viewport is narrower than `breakpoint` px (768 px by default). */
export function useIsPhone(breakpoint = DEFAULT_PHONE_BREAKPOINT_PX): boolean {
  const [isPhone, setIsPhone] = useState(() => readIsPhone(breakpoint));

  useEffect(() => {
    const sync = () => setIsPhone(readIsPhone(breakpoint));
    sync();

    window.addEventListener("resize", sync);
    const media = typeof window.matchMedia === "function"
      ? window.matchMedia(`(max-width: ${breakpoint - 1}px)`)
      : null;
    media?.addEventListener?.("change", sync);

    return () => {
      window.removeEventListener("resize", sync);
      media?.removeEventListener?.("change", sync);
    };
  }, [breakpoint]);

  return isPhone;
}
