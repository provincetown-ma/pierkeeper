import { vi } from "vitest";

// jsdom does not navigate, and its window.location.assign and replace cannot be spied on. A
// test that expects a document load calls stubLocation: it replaces window.location with a
// copy of the real one, with mock assign and replace functions. setup.ts calls
// restoreLocation after RTL's cleanup(), so the page unmounts before the real location
// comes back.
let saved: Location | null = null;

export function stubLocation(overrides: Partial<Location> = {}) {
  const real = saved ?? window.location;
  const assign = vi.fn();
  const replace = vi.fn();
  const copy = {
    href: real.href, origin: real.origin, protocol: real.protocol, host: real.host,
    hostname: real.hostname, port: real.port, pathname: real.pathname, search: real.search,
    hash: real.hash, assign, replace, reload: vi.fn(), toString: () => real.href,
    ...overrides,
  };
  saved = real;
  Object.defineProperty(window, "location", { value: copy, writable: true, configurable: true });
  return { assign, replace };
}

// restoreLocation puts the real window.location back. setup.ts calls it after each test.
export function restoreLocation() {
  if (!saved) return;
  Object.defineProperty(window, "location", { value: saved, writable: true, configurable: true });
  saved = null;
}
