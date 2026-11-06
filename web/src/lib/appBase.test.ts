import { describe, it, expect } from "vitest";
import { appBase, apiPath, apiUrl, absoluteUrl } from "./appBase";

const sources = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
// Line comments are removed first, so a comment may name an endpoint. A "//" inside a string
// ("https://...") is kept: a trailing comment counts only after whitespace.
const stripComments = (t: string) => t.replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/\s.*$/gm, "");
const app = () =>
  Object.entries(sources)
    .map(([p, t]) => [p.replace(/^\/src\//, ""), stripComments(t)] as const)
    .filter(([p]) => !/\.test\.tsx?$/.test(p) && !p.startsWith("test/"));

// The ONLY files that may read location.origin, location.host or location.protocol.
const ORIGIN_ALLOWED = new Set(["lib/appBase.ts", "lib/errorReporter.ts"]);
// The ONLY files that may spell "/api/v1": the builders, the two API clients, and the error
// reporter (it reports to the root on purpose). Everything else goes through apiPath/apiUrl,
// so a link, an image or a fetch in a town never lands on the root API (RequireTenant → 404).
const API_LITERAL_ALLOWED = new Set(["lib/appBase.ts", "lib/errorReporter.ts", "auth/csrf.ts", "tenant/TenantThemeProvider.tsx"]);

describe("appBase", () => {
  it("is the origin plus the town's base path (jsdom runs at /provincetown/)", () => {
    expect(appBase()).toBe(`${window.location.origin}/provincetown`);
    expect(apiPath("/documents/x")).toBe("/provincetown/api/v1/documents/x");
    expect(apiUrl("/map/depth-tiles/1/2/3.png")).toBe(`${window.location.origin}/provincetown/api/v1/map/depth-tiles/1/2/3.png`);
    expect(absoluteUrl("/provincetown/api/v1/me/photo")).toBe(`${window.location.origin}/provincetown/api/v1/me/photo`);
  });
  it("is the only place that reads the origin", () => {
    const bad = app().filter(([p, t]) => /\blocation\.(origin|host|protocol)\b/.test(t) && !ORIGIN_ALLOWED.has(p)).map(([p]) => p);
    expect(bad).toEqual([]);
  });
  it("is the only place that spells /api/v1", () => {
    const bad = app().filter(([p, t]) => /\/api\/v1\b/.test(t) && !API_LITERAL_ALLOWED.has(p)).map(([p]) => p);
    expect(bad).toEqual([]);
  });
});
