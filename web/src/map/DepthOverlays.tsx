import { useRef, type ReactNode } from "react";
import { useBottomSheetObstacle, useCornerObstacle } from "../lib/cornerInset";
import { depthRampGradient, INTERTIDAL_CROSSHATCH, DEPTH_BAND_M } from "./featureStyles";
import { metersToUnit, formatDepth, type DepthUnit } from "../lib/depthUnits";

// The depth overlays every harbor map with a depth survey draws (the raster rule: a map that
// colors the water by depth also says what the colors mean and what the depth is).

// DepthReadout shows the surveyed depth under the pointer (top-center, clear of the left action
// overlay + the two bottom legends). undefined depthM = not probed yet; null = off-coverage.
// Exported for unit testing (pure presentational; the mousemove/drag wiring is the jsdom carve-out).
// `compact` is for a small map (a panel in a page): smaller text at the top edge.
export function DepthReadout({ depthM, unit, compact = false }: { depthM: number | null | undefined; unit: DepthUnit; compact?: boolean }) {
  const body =
    depthM === undefined ? (
      <span className="text-slate-400">Tap the water to read depth</span>
    ) : depthM === null ? (
      <span className="text-slate-400">No depth data</span>
    ) : (
      <span className="font-semibold text-slate-800">{formatDepth(depthM, unit)}</span>
    );
  if (compact) {
    return (
      <div className="absolute top-2 left-1/2 -translate-x-1/2 z-30 rounded-lg bg-white/90 shadow-sm px-2 py-1 text-xs text-slate-600 pointer-events-none whitespace-nowrap">
        <span className="text-slate-500 mr-1.5">Depth at low tide:</span>
        {body}
      </div>
    );
  }
  return <FullDepthReadout body={body} />;
}

function FullDepthReadout({ body }: { body: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useBottomSheetObstacle(ref);
  // Bottom-left on mobile (registered as a bottom obstacle so Feedback clears it), top-center on desktop.
  return (
    <div ref={ref} className="depth-readout absolute bottom-6 md:bottom-auto md:top-4 left-3 md:left-1/2 md:-translate-x-1/2 z-20 max-w-[calc(100vw-1.5rem)] truncate rounded-xl bg-white/90 shadow-sm px-4 py-2 text-sm text-slate-600 pointer-events-none whitespace-nowrap">
      <span className="text-slate-500 mr-2">Depth at low tide:</span>
      {body}
    </div>
  );
}

// DepthLegend shows the color-by-depth ramp (warm shallow → blue deep). The spectrum is allocated
// NON-linearly across depth (server-side), so ticks mark where the 1–5 ft band ends (10%) and the
// 5–25 ft mooring band ends (95%) — most of the color lands on mooring depths. An intertidal
// crosshatch swatch matches the drying-area fill baked into tiles. Rendered only when a survey
// exists AND Depth is on. Bottom-right so it doesn't collide with the harbor legend; higher on a
// phone, where the depth readout sits at the bottom center and covered it.
// `compact` is for a small map (a panel in a page), where the full key covered the map and its
// controls: only the title and the scale with its three ticks, at the bottom left.
export function DepthLegend({ range, unit, compact = false }: { range: { minM: number; maxM: number } | null; unit: DepthUnit; compact?: boolean }) {
  const tick = (m: number) => `${Math.round(metersToUnit(m, unit))}`;
  if (compact) {
    return (
      <div
        aria-label={`Depth at low tide (${unit})`}
        className="absolute bottom-2 left-2 z-10 rounded-lg bg-white/90 shadow-sm px-2 py-1.5 text-[10px] text-slate-600 pointer-events-none"
      >
        <div className="font-medium text-slate-700 mb-1">Depth ({unit})</div>
        <div className="relative h-1.5 w-24 rounded-sm" style={{ background: depthRampGradient() }}>
          <span className="absolute top-0 h-full border-l border-slate-600/70" style={{ left: "10%" }} />
          <span className="absolute top-0 h-full border-l border-slate-600/70" style={{ left: "95%" }} />
        </div>
        <div className="relative h-3 w-24 mt-0.5 tabular-nums text-slate-500">
          <span className="absolute left-0">{tick(DEPTH_BAND_M.floor)}</span>
          <span className="absolute -translate-x-1/2" style={{ left: "10%" }}>{tick(DEPTH_BAND_M.mooringLo)}</span>
          <span className="absolute -translate-x-1/2" style={{ left: "95%" }}>{tick(DEPTH_BAND_M.mooringHi)}</span>
        </div>
      </div>
    );
  }
  return <FullDepthLegend range={range} unit={unit} tick={tick} />;
}

// The full key sits in the lower right corner. It registers itself, so the feedback button
// moves above it on a wide screen (lib/cornerInset.ts).
function FullDepthLegend({ range, unit, tick }: { range: { minM: number; maxM: number } | null; unit: DepthUnit; tick: (m: number) => string }) {
  const ref = useRef<HTMLDivElement>(null);
  useCornerObstacle(ref);
  return (
    <div ref={ref} data-corner-legend="" className="absolute bottom-32 md:bottom-6 right-4 z-10 rounded-xl bg-white/90 shadow-sm px-4 py-3 text-xs text-slate-600">
      <div className="font-medium text-slate-700 mb-1.5">Depth at low tide ({unit})</div>
      <div className="relative h-2 w-48 rounded-sm" style={{ background: depthRampGradient() }}>
        <span className="absolute top-0 h-full border-l border-slate-600/70" style={{ left: "10%" }} />
        <span className="absolute top-0 h-full border-l border-slate-600/70" style={{ left: "95%" }} />
      </div>
      {/* Only the three band ticks go on the scale. The deepest value at 100% sat 5% of the bar
          from the 25 tick, and the two numbers overlapped; it has its own line below. */}
      <div className="relative h-3.5 w-48 mt-0.5 text-[10px] tabular-nums text-slate-500">
        <span className="absolute left-0">{tick(DEPTH_BAND_M.floor)}</span>
        <span className="absolute -translate-x-1/2" style={{ left: "10%" }}>{tick(DEPTH_BAND_M.mooringLo)}</span>
        <span className="absolute -translate-x-1/2" style={{ left: "95%" }}>{tick(DEPTH_BAND_M.mooringHi)}</span>
      </div>
      <div className="text-[10px] text-slate-400 mt-1">most detail in the {tick(DEPTH_BAND_M.mooringLo)}–{tick(DEPTH_BAND_M.mooringHi)} {unit} mooring band</div>
      {range && (
        <div className="text-[10px] text-slate-500">Deepest surveyed: {tick(range.maxM)} {unit}</div>
      )}
      <div className="flex items-center gap-2 mt-2">
        <span className="inline-block h-3.5 w-6 rounded-xs border border-black/10" style={INTERTIDAL_CROSSHATCH} />
        <span>Intertidal — dries at low tide</span>
      </div>
    </div>
  );
}
