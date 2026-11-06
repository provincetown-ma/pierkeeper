import { describe, it, expect } from "vitest";
import { appBase, apiPath, apiUrl, absoluteUrl } from "./appBase";
import { syncContextFromLocation } from "../tenant/context";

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
// The ONLY files that may spell "/api/v1": the builders, the API clients (auth/csrf.ts), and the error
// reporter (it reports to the root on purpose). Everything else goes through apiPath/apiUrl,
// so a link, an image or a fetch in a town never lands on the root API (RequireTenant → 404).
const API_LITERAL_ALLOWED = new Set(["lib/appBase.ts", "lib/errorReporter.ts", "auth/csrf.ts"]);
// The ONLY files that read the page's path to find the town. Every other file asks
// tenant/context.ts at call time, so a change of town never leaves a stale town behind.
const PATH_ALLOWED = new Set(["tenant/context.ts", "lib/errorReporter.ts", "permitform/ApplyQuickForm.tsx"]);

// The ONLY files that may write href="/..." (use <Link to> or appBase() for a page of the town):
//   auth/guards.tsx      LeaveFor moves a visitor to the ROOT login on purpose (switchContext).
//   pages/Landing.tsx    the product pictures are static assets, which live at the root.
//   pages/ChooseMunicipality.tsx, pages/Municipalities.tsx, pages/Municipality.tsx
//                        links to ANOTHER town ("/<slug>"), through ContextLink: a plain click
//                        moves with switchContext, and the full address keeps a new tab correct.
//   tenant/NoSuchMunicipality.tsx  the ContextLink to the root page "/" on purpose.
const HREF_ROOT_ALLOWED = new Set([
  "auth/guards.tsx",
  "pages/Landing.tsx",
  "pages/ChooseMunicipality.tsx",
  "pages/Municipalities.tsx",
  "pages/Municipality.tsx",
  "tenant/NoSuchMunicipality.tsx",
]);
// The ONLY file with a PLAIN <a> to a root-relative address: the static pictures of Landing. A
// link to another context is a ContextLink, so a click does not load the page again.
const PLAIN_ANCHOR_ROOT_ALLOWED = new Set(["pages/Landing.tsx"]);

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
  it("reads the town from the path only in tenant/context.ts", () => {
    const bad = app().filter(([p, t]) => /window\.location\.pathname/.test(t) && !PATH_ALLOWED.has(p)).map(([p]) => p);
    expect(bad).toEqual([]);
  });
  // The ONLY file that creates an API client: one client per context, all with the CSRF middleware.
  it("creates API clients only in auth/csrf.ts", () => {
    const bad = app().filter(([p, t]) => /createApiClient\(/.test(t) && p !== "auth/csrf.ts").map(([p]) => p);
    expect(bad).toEqual([]);
  });
  it("follows a change of context at call time", () => {
    window.history.pushState(null, "", "/gloucester/apply");
    syncContextFromLocation();
    expect(appBase()).toBe(`${window.location.origin}/gloucester`);
    expect(apiPath("/documents/x")).toBe("/gloucester/api/v1/documents/x");
    window.history.pushState(null, "", "/towns");
    syncContextFromLocation();
    expect(apiPath("/x")).toBe("/api/v1/x");
  });
  it("has no root-relative href in a page file (a plain anchor ignores the router's basename)", () => {
    const bad = app()
      .filter(([p, t]) => p.endsWith(".tsx") && /href=("\/|\{`\/)/.test(t) && !HREF_ROOT_ALLOWED.has(p))
      .map(([p]) => p);
    expect(bad).toEqual([]);
  });
  it("links to another context only through ContextLink (a plain anchor loads the page again)", () => {
    const bad = app()
      .filter(([p, t]) => p.endsWith(".tsx") && /<a\b[^>]*\shref=("\/|\{`\/)/.test(t) && !PLAIN_ANCHOR_ROOT_ALLOWED.has(p))
      .map(([p]) => p);
    expect(bad).toEqual([]);
  });
});
