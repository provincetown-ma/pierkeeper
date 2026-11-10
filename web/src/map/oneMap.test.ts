import { describe, it, expect } from "vitest";

// The guard for "one harbor map" (docs/superpowers/specs/2026-10-23-one-harbor-map-design.md).
// It reads every source file and fails when:
//   - `new maplibregl.Map` appears outside map/useBaseMap.ts (ONE place creates a map);
//   - a runtime import of maplibre-gl appears outside map/ (`import type` is allowed), so pages
//     never add a source, a layer, a marker or a control themselves;
//   - terra-draw is imported outside map/useMapEditor.ts (ONE drawing controller);
//   - useBaseMap is used outside map/HarborMap.tsx (ONE component draws every map).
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

  // Only a town's home map (and the root map) shows the other towns. The editors, the pickers,
  // the thumbs and the apply maps never pass these props.
  it("passes the props of the other towns only from the home map and the root map", () => {
    const users = appFiles()
      .filter(([p, t]) => !p.startsWith("map/HarborMap") && /\b(currentTown|others)=\{/.test(t))
      .map(([p]) => p)
      .sort();
    expect(users).toEqual(["pages/Harbor.tsx", "pages/Region.tsx"]);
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
