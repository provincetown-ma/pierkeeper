// prefersReducedMotion tells if the person asked the system for less motion. A browser without
// matchMedia (a test) counts as "no". The CSS of the pages has its own media query for the
// transitions; this function is for motion that code starts (the drift of the map).
export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
