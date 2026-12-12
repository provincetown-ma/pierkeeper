import { useEffect, useRef, useState, type RefObject } from "react";
import type * as maplibregl from "maplibre-gl";
import { formatPointerCoords, normalizeLat, normalizeLng } from "./coordsFormat";

export type PointerCoords = { lat: number; lng: number };
export type CoordsCopyStatus = "copied" | "error" | null;

const COPY_NOTICE_MS = 2500;

function fallbackCopy(text: string): boolean {
  if (typeof document === "undefined" || typeof document.execCommand !== "function") {
    return false;
  }
  const el = document.createElement("textarea");
  el.value = text;
  el.setAttribute("readonly", "");
  el.style.position = "fixed";
  el.style.opacity = "0";
  el.style.pointerEvents = "none";
  document.body.appendChild(el);
  try {
    el.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.body.removeChild(el);
  }
}

async function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
  return fallbackCopy(text);
}

// Tracks live pointer coordinates on town harbor maps and copies both DD and DDM formats on
// right-click, unless right-click copy is disabled (for example while editing a polygon).
export function usePointerCoords(opts: {
  mapRef: RefObject<maplibregl.Map | null>;
  containerRef?: RefObject<HTMLDivElement | null>;
  ready: boolean;
  enabled: boolean;
  copyDisabled?: boolean;
}) {
  const { mapRef, containerRef, ready, enabled, copyDisabled = false } = opts;
  const [coords, setCoords] = useState<PointerCoords | null>(null);
  const [copyStatus, setCopyStatus] = useState<CoordsCopyStatus>(null);

  const copyDisabledRef = useRef(copyDisabled);
  copyDisabledRef.current = copyDisabled;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const timerRef = useRef<number | null>(null);
  const copySeqRef = useRef(0);

  useEffect(() => {
    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const map = mapRef.current;
    if (!map || !ready || !enabled) {
      clearTimer();
      setCoords(null);
      setCopyStatus(null);
      return;
    }

    const onMove = (ev: maplibregl.MapMouseEvent) => {
      const lngLat = ev?.lngLat;
      if (!lngLat || !Number.isFinite(lngLat.lat) || !Number.isFinite(lngLat.lng)) return;
      const lat = normalizeLat(lngLat.lat);
      const lng = normalizeLng(lngLat.lng);
      setCoords((prev) => (prev && prev.lat === lat && prev.lng === lng ? prev : { lat, lng }));
    };

    const onLeave = () => {
      setCoords(null);
    };

    const onContextMenu = (ev: maplibregl.MapMouseEvent) => {
      if (copyDisabledRef.current) return;
      ev?.originalEvent?.preventDefault?.();
      ev?.preventDefault?.();
      const lngLat = ev?.lngLat;
      if (!lngLat || !Number.isFinite(lngLat.lat) || !Number.isFinite(lngLat.lng)) return;
      const lat = normalizeLat(lngLat.lat);
      const lng = normalizeLng(lngLat.lng);
      const formatted = formatPointerCoords(lat, lng);
      if (!formatted) return;

      setCoords((prev) => (prev && prev.lat === lat && prev.lng === lng ? prev : { lat, lng }));
      const seq = ++copySeqRef.current;
      void copyText(formatted.clipboard).then((ok) => {
        if (!enabledRef.current || seq !== copySeqRef.current) return;
        clearTimer();
        setCopyStatus(ok ? "copied" : "error");
        timerRef.current = window.setTimeout(() => {
          if (seq === copySeqRef.current) setCopyStatus(null);
        }, COPY_NOTICE_MS);
      });
    };

    map.on("mousemove", onMove);
    map.on("mouseout", onLeave);
    map.on("contextmenu", onContextMenu);
    const container = containerRef?.current;
    container?.addEventListener("mouseleave", onLeave);

    return () => {
      copySeqRef.current += 1;
      clearTimer();
      map.off("mousemove", onMove);
      map.off("mouseout", onLeave);
      map.off("contextmenu", onContextMenu);
      container?.removeEventListener("mouseleave", onLeave);
    };
  }, [mapRef, containerRef, ready, enabled]);

  return { coords, copyStatus };
}
