import { describe, it, expect } from "vitest";

// The guard for "one harbor map" (docs/superpowers/specs/2026-10-23-one-harbor-map-design.md).
// It reads every source file and fails when:
//   - `new maplibregl.Map` appears outside map/useBaseMap.ts (ONE place creates a map);
//   - a runtime import of maplibre-gl appears outside map/ (`import type` is allowed), so pages
//     never add a source, a layer, a marker or a control themselves;
//   - terra-draw is imported outside map/useMapEditor.ts (ONE drawing controller);
//   - useBaseMap is used outside map/HarborMap.tsx (ONE component draws every map).
// And the guard for the ONE persistent map (docs/architecture/maps.md, "One map"): only
// map/MapFrame.tsx creates the big map and the towns on it; the pages that show it
// (pages/Harbor.tsx, pages/Region.tsx, pages/Landing.tsx) render no HarborMap and hand their options to the frame.
const sources = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

// Files not moved yet. Every step of the plan removed its files; it stays empty.
const NOT_MOVED_YET = new Set<string>([]);

const CREATE = /new\s+maplibregl\.Map\s*\(/;
const RUNTIME_MAPLIBRE = /^\s*import\s+(?!type\b)[^;]*?\bfrom\s+["']maplibre-gl["']/m;
const TERRA_DRAW = /from\s+["']terra-draw(-maplibre-gl-adapter)?["']/;

// The app's source files, as paths relative to src/ ("map/useBaseMap.ts"). Tests and the test
// harness are left out: they mock maplibre-gl by name.
function appFiles(): [string, string][] {
  return Object.entries(sources)
    .map(([path, text]) => [path.replace(/^\/src\//, ""), text] as [string, string])
    .filter(([path]) => !/\.test\.tsx?$/.test(path) && !path.startsWith("test/"));
}

describe("one harbor map", () => {
  it("reads the source files", () => {
    expect(appFiles().some(([p]) => p === "map/useBaseMap.ts")).toBe(true);
  });

  it("creates a map only in map/useBaseMap.ts", () => {
    const bad = appFiles().filter(([p, t]) => CREATE.test(t) && p !== "map/useBaseMap.ts" && !NOT_MOVED_YET.has(p));
    expect(bad.map(([p]) => p)).toEqual([]);
  });

  it("imports maplibre-gl at runtime only inside map/", () => {
    const bad = appFiles().filter(([p, t]) => RUNTIME_MAPLIBRE.test(t) && !p.startsWith("map/") && !NOT_MOVED_YET.has(p));
    expect(bad.map(([p]) => p)).toEqual([]);
  });

  it("imports terra-draw only in map/useMapEditor.ts", () => {
    const bad = appFiles().filter(([p, t]) => TERRA_DRAW.test(t) && p !== "map/useMapEditor.ts" && !NOT_MOVED_YET.has(p));
    expect(bad.map(([p]) => p)).toEqual([]);
  });

  it("draws every map through HarborMap (only it uses useBaseMap)", () => {
    const bad = appFiles().filter(([p, t]) => /from\s+["'][./]*(map\/)?useBaseMap["']/.test(t) && p !== "map/HarborMap.tsx");
    expect(bad.map(([p]) => p)).toEqual([]);
  });

  // Only the frame draws the towns on the one map. The editors, the pickers, the thumbs and the
  // apply maps never pass this prop.
  it("passes oneMap only from the frame", () => {
    const users = appFiles()
      .filter(([p, t]) => !p.startsWith("map/HarborMap") && /\boneMap=\{/.test(t))
      .map(([p]) => p)
      .sort();
    expect(users).toEqual(["map/MapFrame.tsx"]);
  });

  it("renders the big map (size \"full\" with oneMap) only in the frame", () => {
    const users = appFiles()
      .filter(([p, t]) => /<HarborMap\b/.test(t) && !p.startsWith("map/HarborMap") && /\bsize=["']full["']/.test(t.slice(t.search(/<HarborMap\b/))) && /\boneMap=/.test(t))
      .map(([p]) => p);
    expect(users).toEqual(["map/MapFrame.tsx"]);
  });

  it("makes the town home and the root map hand their options to the frame", () => {
    const files = new Map(appFiles());
    for (const page of ["pages/Harbor.tsx", "pages/Region.tsx", "pages/Landing.tsx"]) {
      const text = files.get(page) ?? "";
      expect(text, page).not.toMatch(/<HarborMap\b/);
      expect(text, page).not.toMatch(/import\s+\{[^}]*\bHarborMap\b[^}]*\}\s+from/);
      expect(text, page).toMatch(/\buseFrameMap\(/);
      expect(text, page).not.toMatch(/\b(currentTown|others)=\{/);
    }
  });

  it("mounts the frame above the router, in the context shell", () => {
    const shell = new Map(appFiles()).get("tenant/ContextShell.tsx") ?? "";
    expect(shell.indexOf("<FrameMapProvider>")).toBeGreaterThan(-1);
    expect(shell.indexOf("<FrameMapProvider>")).toBeLessThan(shell.indexOf("<BrowserRouter"));
  });

  it("lists only files that still need moving", () => {
    const files = new Map(appFiles());
    const stale = [...NOT_MOVED_YET].filter((p) => {
      const t = files.get(p);
      return t == null || (!CREATE.test(t) && !(RUNTIME_MAPLIBRE.test(t) && !p.startsWith("map/")) && !TERRA_DRAW.test(t));
    });
    expect(stale).toEqual([]);
  });
});
