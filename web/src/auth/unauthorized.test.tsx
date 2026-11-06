import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { useLocation } from "react-router";
import MyVessels from "../pages/MyVessels";
import { RequireAuth } from "./guards";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";
import { stubLocation } from "../test/stubLocation";

// The app reads the signed-in state once, when it loads. The server session can end while
// the tab stays open: a sign-out elsewhere, or the idle timeout. Then the first request that
// answers 401 signs the app out too. Each guard then sends the person to the root /login at
// once. A guarded page does not show an empty list until the next save fails.
function LoginStub() {
  const { search } = useLocation();
  return <div>Sign in page {search}</div>;
}

describe("a 401 from the API signs the app out", () => {
  it("redirects a guarded page to /login?next= when a request answers 401", async () => {
    // This file runs in a town. The sign-in page is at the root, so the guard makes a document
    // load. jsdom does not navigate, so the test captures window.location.assign.
    const { assign } = stubLocation();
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
