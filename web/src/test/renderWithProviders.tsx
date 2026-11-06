import type { ReactElement, ReactNode } from "react";
import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router";
import { FlashProvider } from "../flash/FlashProvider";
import { TenantThemeProvider } from "../tenant/TenantThemeProvider";
import { AuthProvider } from "../auth/AuthProvider";

export { screen, waitFor, within } from "@testing-library/react";

type Options = {
  /** Initial router location (default "/"). */
  route?: string;
  /** Router location state for the initial entry (e.g. { from: "/permits/P-1" }). */
  state?: unknown;
  /** If set, mount `ui` at this route path (so `useParams`/route matching work). */
  path?: string;
  /** Root/platform context: no town, so TenantThemeProvider sends no GET /tenant. */
  apex?: boolean;
  /**
   * When provided, render these routes instead of the single `ui`/`path` mode.
   * Each entry is `{ path, element }`. The `route` option still sets the
   * MemoryRouter's initial entry. Use this to test cross-route navigation
   * (e.g. list → detail) in a single render.
   */
  routes?: { path: string; element: ReactNode }[];
};

/**
 * Render a UI element inside the app's real providers. Production's order is
 *   FlashProvider → BrowserRouter (keyed by the town) → TenantThemeProvider → AuthProvider
 * (tenant/ContextShell.tsx, then App.tsx). Here the MemoryRouter is inside the two
 * providers. They use no router hooks, so the order is the same for these tests.
 *
 * Both TenantThemeProvider and AuthProvider fetch on mount and render nothing
 * (tenant) / "loading" until resolved — tests should `await` a `findBy*` or
 * `waitFor` for the page content rather than asserting synchronously.
 */
export function renderWithProviders(ui: ReactElement, opts: Options = {}) {
  let routed: ReactNode;
  if (opts.routes !== undefined) {
    // Multi-route mode: render all provided routes so cross-route navigation works.
    routed = (
      <Routes>
        {opts.routes.map((r) => (
          <Route key={r.path} path={r.path} element={r.element} />
        ))}
      </Routes>
    );
  } else if (opts.path !== undefined) {
    routed = (
      <Routes>
        <Route path={opts.path} element={ui} />
      </Routes>
    );
  } else {
    routed = ui;
  }

  const route = opts.route ?? "/";
  const [pathname, query] = route.split("?");
  const entry = opts.state === undefined ? route : { pathname, search: query ? `?${query}` : "", state: opts.state };

  const node = (
    <FlashProvider>
      <TenantThemeProvider slug={opts.apex ? null : undefined}>
        <AuthProvider>
          <MemoryRouter initialEntries={[entry]}>
            {routed}
          </MemoryRouter>
        </AuthProvider>
      </TenantThemeProvider>
    </FlashProvider>
  );

  return { ...render(node), user: userEvent.setup() };
}
