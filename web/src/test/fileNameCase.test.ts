import { describe, it, expect } from "vitest";

// macOS and Windows disks ignore case in file names; Linux does not. An import such as
// "./VesselHistory" tries VesselHistory.ts before VesselHistory.tsx, so with both
// VesselHistory.tsx and vesselHistory.ts in one folder, a Mac resolved the import to the wrong
// file and the type check failed there, while the Linux build passed (October 28, 2026).
// This guard fails when two source files would answer the same import path apart from case
// or extension.
const files = Object.keys(import.meta.glob("/src/**/*.{ts,tsx}"));

export function sameImportPath(paths: string[]): string[][] {
  const groups = new Map<string, string[]>();
  for (const path of paths) {
    const key = path.replace(/\.tsx?$/, "").toLowerCase();
    groups.set(key, [...(groups.get(key) ?? []), path]);
  }
  return [...groups.values()].filter((group) => group.length > 1);
}

describe("source file names", () => {
  it("reads the source files", () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it("finds two files that one import path would reach", () => {
    expect(sameImportPath(["/src/a/Foo.tsx", "/src/a/foo.ts", "/src/a/foo.test.ts"])).toEqual([["/src/a/Foo.tsx", "/src/a/foo.ts"]]);
  });

  it("has no two files that one import path would reach", () => {
    expect(sameImportPath(files)).toEqual([]);
  });
});
