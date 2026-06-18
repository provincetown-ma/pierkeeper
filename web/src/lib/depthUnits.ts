// Depth display units. Everything is stored/computed in METERS server-side (the survey, the
// too-shallow check, depthRange, the safety margin); this is a DISPLAY-ONLY preference,
// **feet by default**, that the user can flip to meters. Persisted per-browser (localStorage)
// and synced across components in the tab via a custom event (and across tabs via `storage`).
import { useEffect, useState } from "react";

export type DepthUnit = "ft" | "m";

const KEY = "harbor.depthUnit";
const M_TO_FT = 3.28084;
const EVENT = "harbor:depthunit";

// loadDepthUnit reads the saved unit (default "ft"; best-effort, never throws).
export function loadDepthUnit(): DepthUnit {
  try {
    return localStorage.getItem(KEY) === "m" ? "m" : "ft";
  } catch {
    return "ft";
  }
}

// saveDepthUnit persists the choice and notifies listeners in this tab.
export function saveDepthUnit(u: DepthUnit): void {
  try {
    localStorage.setItem(KEY, u);
  } catch {
    /* storage unavailable — still works in-session */
  }
  try {
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* no window (SSR/tests without jsdom) */
  }
}

// metersToUnit / unitToMeters convert a depth between meters (canonical) and the display unit.
export function metersToUnit(m: number, u: DepthUnit): number {
  return u === "ft" ? m * M_TO_FT : m;
}
export function unitToMeters(v: number, u: DepthUnit): number {
  return u === "ft" ? v / M_TO_FT : v;
}

// formatDepth renders a meters value in the unit, e.g. "4.9 ft" / "1.5 m".
export function formatDepth(m: number, u: DepthUnit, digits = 1): string {
  return `${metersToUnit(m, u).toFixed(digits)} ${u}`;
}

// useDepthUnit is the reactive accessor: every component using it re-renders when the unit
// changes anywhere (the toggle on the depth legend updates all depth displays at once).
export function useDepthUnit(): [DepthUnit, (u: DepthUnit) => void] {
  const [unit, setUnit] = useState<DepthUnit>(loadDepthUnit);
  useEffect(() => {
    const sync = () => setUnit(loadDepthUnit());
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  return [unit, (u: DepthUnit) => { saveDepthUnit(u); setUnit(u); }];
}
