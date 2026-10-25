import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { server } from "./server";
import { testState } from "./testState";

// ── findBy* budget ─────────────────────────────────────────────────────────
// Testing Library waits 1000ms by default. These are integration tests: each one mounts a
// page with its real providers and waits on an MSW round-trip, and on a quiet machine the
// median already runs ~680ms with a p90 of ~1.4s. The suite therefore sat ON the default,
// and any load — a second suite, a database, a busy laptop — pushed a RANDOM subset over
// it. Failures moved between files run to run and every one passed when run alone, which
// is the signature of a budget that is too tight, not of broken pages.
//
// 5s costs nothing when a test passes: the wait ends as soon as the element appears. It
// only lengthens a genuine failure, which still fails, because an element that never
// renders never renders.
configure({ asyncUtilTimeout: 5000 });

// ── jsdom polyfills for map modules ────────────────────────────────────────
// maplibre-gl calls window.URL.createObjectURL at module-init (to spin up its
// web worker); jsdom doesn't implement it. Pages that import a map editor pull
// maplibre in transitively, so stub it (+ revoke) so those modules load.
if (typeof URL.createObjectURL !== "function") {
  URL.createObjectURL = () => "blob:mock";
  URL.revokeObjectURL = () => {};
}

// Node 26 defines its own global localStorage/sessionStorage, which are undefined unless Node
// starts with --localstorage-file. Vitest does not copy jsdom's storage over a global that
// already exists, so tests saw `undefined`. Put jsdom's storage back.
const jsdomWindow = (globalThis as { jsdom?: { window: Window } }).jsdom?.window;
for (const key of ["localStorage", "sessionStorage"] as const) {
  if (jsdomWindow && (globalThis as Record<string, unknown>)[key] == null) {
    Object.defineProperty(globalThis, key, { value: jsdomWindow[key], configurable: true, writable: true });
  }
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
// ── Unhandled requests: an error during a test, a warning after it ─────────
// During a test, a request with no handler is a bug in that test, so it fails loudly. After a
// test ends, a page can still send a late fire-and-forget read (a badge count, a refetch
// after navigation). No test is left to answer it, and failing the whole run for it made CI
// fail at random although every test passed. `testState.running` tells the two apart; the
// test server's last handler answers a late request with a 503, so it never reaches the network.
server.listen({
  // MSW 3 calls this with the unhandled network frame; an HTTP frame carries its Request.
  onUnhandledFrame({ frame, defaults }) {
    if (testState.running) {
      defaults.error();
      return;
    }
    const request = (frame.data as { request?: Request } | undefined)?.request;
    const what = request ? `${request.method} ${new URL(request.url).pathname}` : "(not an HTTP request)";
    console.warn(`[MSW] late request after its test ended (ignored): ${what}`);
  },
});

beforeEach(() => {
  testState.running = true;
});
afterEach(() => {
  testState.running = false;
  server.resetHandlers();
  cleanup();
});
// No afterAll(server.close()): a page can still send a late read after the file's last test,
// and a closed server lets it through to the real network (an unhandled "fetch failed"
// under load). Vitest gives every test file a fresh worker, so nothing outlives the file.
