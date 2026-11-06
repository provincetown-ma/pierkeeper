import { describe, it, expect, vi, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import { useLocation } from "react-router";
import MyVessels from "../pages/MyVessels";
import { RequireAuth } from "./guards";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

// The signed-in state is read once, when the app loads. When the server session ends while the
// tab stays open (a sign-out elsewhere, the idle timeout), the first request that answers 401
// must sign the app out too, so every guard redirects to the root /login at once — instead of a guarded
// page rendering an empty list and only the next save saying "authentication required".
function LoginStub() {
  const { search } = useLocation();
  return <div>Sign in page {search}</div>;
}

const realLocation = window.location;
afterEach(() => {
  Object.defineProperty(window, "location", { value: realLocation, writable: true, configurable: true });
});

describe("a 401 from the API signs the app out", () => {
  it("redirects a guarded page to /login?next= when a request answers 401", async () => {
    // This file runs in a town. The sign-in page is at the root, so the guard makes a document
    // load. jsdom does not navigate, so the test captures window.location.assign.
    const assign = vi.fn();
    Object.defineProperty(window, "location", {
      value: { origin: realLocation.origin, href: realLocation.href, pathname: realLocation.pathname, search: "", protocol: realLocation.protocol, host: realLocation.host, assign },
      writable: true,
      configurable: true,
    });
    server.use(
      // /auth/me still says signed in (the stale state); the data request proves otherwise.
      http.get("*/api/v1/vessel-types", () => HttpResponse.json([])),
      http.get("*/api/v1/insurance-policies/mine", () => HttpResponse.json([])),
      http.get("*/api/v1/vessels/mine", () => HttpResponse.text("authentication required", { status: 401 })),
    );
    renderWithProviders(<MyVessels />, {
      route: "/account/vessels",
      routes: [
        {
          path: "/account/vessels",
          element: (
            <RequireAuth>
              <MyVessels />
            </RequireAuth>
          ),
        },
        { path: "/login", element: <LoginStub /> },
      ],
    });
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/login?next=%2Fprovincetown%2Faccount%2Fvessels"));
    expect(screen.queryByText(/Sign in page/)).not.toBeInTheDocument();
  });

  it("leaves the app alone when /auth/me itself answers 401 (nobody is signed in)", async () => {
    server.use(http.get("*/api/v1/auth/me", () => new HttpResponse(null, { status: 401 })));
    renderWithProviders(<div>Public page</div>, { route: "/", path: "/" });
    expect(await screen.findByText("Public page")).toBeInTheDocument();
  });
});
