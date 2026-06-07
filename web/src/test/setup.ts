import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { server } from "./server";

// ── jsdom polyfills for map modules ────────────────────────────────────────
// maplibre-gl calls window.URL.createObjectURL at module-init (to spin up its
// web worker); jsdom doesn't implement it. Pages that import a map editor pull
// maplibre in transitively, so stub it (+ revoke) so those modules load.
if (typeof URL.createObjectURL !== "function") {
  URL.createObjectURL = () => "blob:mock";
  URL.revokeObjectURL = () => {};
}

// jsdom doesn't implement Element.scrollIntoView; pages call it to focus the
// first errored field. No-op it so those code paths don't throw under test.
if (typeof Element.prototype.scrollIntoView !== "function") {
  Element.prototype.scrollIntoView = () => {};
}

// ── Relative-URL shim ──────────────────────────────────────────────────────
// The app's API client uses a relative base ("/api/v1"). In a browser the
// global Request resolves a bare path against window.location; Node's undici
// Request (which Vitest's fetch uses) rejects it as "Invalid URL". Resolve
// relative request URLs against the jsdom origin so the client works unchanged.
const ORIGIN = window.location.origin;
const RealRequest = globalThis.Request;
class BaseAwareRequest extends RealRequest {
  constructor(input: RequestInfo | URL, init?: RequestInit) {
    if (typeof input === "string" && input.startsWith("/")) {
      input = ORIGIN + input;
    }
    super(input, init);
  }
}
globalThis.Request = BaseAwareRequest as unknown as typeof Request;

// ── MSW must patch fetch BEFORE app modules capture it ─────────────────────
// openapi-fetch captures `globalThis.fetch` at client-creation time (the
// default `baseFetch`). web/src/auth/csrf.ts and TenantThemeProvider create
// their clients at module-import, so MSW has to be listening before those
// modules evaluate. setupFiles run before the test module (and its app-module
// imports) load, so starting the server here at top level — not in beforeAll —
// guarantees the patched fetch is the one those clients capture.
server.listen({ onUnhandledRequest: "error" });

afterEach(() => {
  server.resetHandlers();
  cleanup();
});
afterAll(() => server.close());
