/// <reference types="vite/client" />
import { describe, it, expect } from "vitest";
import go from "../../../backend/internal/tenancy/reserved.go?raw";
import { RESERVED } from "./reserved";

// The browser's list must equal the server's (backend/internal/tenancy/reserved.go). The test
// imports the Go file as text with Vite's "?raw" (under jsdom, import.meta.url is not a file
// URL, so node:fs cannot find it).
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
