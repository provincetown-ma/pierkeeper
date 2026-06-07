import type { ReactElement } from "react";
import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { FlashProvider } from "../flash/FlashProvider";
import { TenantThemeProvider } from "../tenant/TenantThemeProvider";
import { AuthProvider } from "../auth/AuthProvider";
import { server, apexTenantHandler } from "./server";

export { screen, waitFor, within } from "@testing-library/react";

type Options = {
  /** Initial router location (default "/"). */
  route?: string;
  /** If set, mount `ui` at this route path (so `useParams`/route matching work). */
  path?: string;
  /** Apex/platform context: GET /tenant resolves to no tenant (404). */
  apex?: boolean;
};

/**
 * Render a UI element inside the app's real providers, in App.tsx's order:
 *   FlashProvider → TenantThemeProvider → AuthProvider → Router.
 * Production's BrowserRouter is outermost (main.tsx), but these three providers
 * don't use router hooks, so a MemoryRouter inside is equivalent for tests.
 *
 * Both TenantThemeProvider and AuthProvider fetch on mount and render nothing
 * (tenant) / "loading" until resolved — tests should `await` a `findBy*` or
 * `waitFor` for the page content rather than asserting synchronously.
 */
export function renderWithProviders(ui: ReactElement, opts: Options = {}) {
  if (opts.apex) server.use(apexTenantHandler);

  const routed =
    opts.path !== undefined ? (
      <Routes>
        <Route path={opts.path} element={ui} />
      </Routes>
    ) : (
      ui
    );

  const node = (
    <FlashProvider>
      <TenantThemeProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={[opts.route ?? "/"]}>
            {routed}
          </MemoryRouter>
        </AuthProvider>
      </TenantThemeProvider>
    </FlashProvider>
  );

  return { ...render(node), user: userEvent.setup() };
}
