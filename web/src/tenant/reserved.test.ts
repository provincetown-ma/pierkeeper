/// <reference types="vite/client" />
import { describe, it, expect } from "vitest";
import go from "../../../backend/internal/tenancy/reserved.go?raw";
import slugGo from "../../../backend/internal/slug/slug.go?raw";
import resolverGo from "../../../backend/internal/tenancy/resolver.go?raw";
import { RESERVED } from "./reserved";
import { SLUG, MAX_SLUG_LEN } from "./base";

// The browser's rules must equal the server's. The test imports the Go files as text with
// Vite's "?raw" (under jsdom, import.meta.url is not a file URL, so node:fs cannot find them).
describe("reserved first segments", () => {
  it("equals the Go list", () => {
    const start = go.indexOf("var Reserved = []string{");
    expect(start).toBeGreaterThanOrEqual(0);
    const body = go.slice(start, go.indexOf("}", start));
    const fromGo = [...body.matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
    expect(fromGo.length).toBeGreaterThan(10);
    expect([...RESERVED].sort()).toEqual(fromGo);
  });
});

describe("the slug rule", () => {
  it("equals the Go regexp (backend/internal/slug/slug.go)", () => {
    const m = slugGo.match(/var re = regexp\.MustCompile\(`([^`]+)`\)/);
    expect(m).not.toBeNull();
    expect(SLUG.source).toBe(m![1]);
  });
  it("has the Go maxSlugLen (backend/internal/tenancy/resolver.go)", () => {
    const m = resolverGo.match(/maxSlugLen\s*=\s*(\d+)/);
    expect(m).not.toBeNull();
    expect(MAX_SLUG_LEN).toBe(Number(m![1]));
  });
});
