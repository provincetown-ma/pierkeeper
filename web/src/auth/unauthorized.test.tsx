import { beforeEach, describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { useLocation } from "react-router";
import MyVessels from "../pages/MyVessels";
import { RequireAuth } from "./guards";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";
import { stubLocation } from "../test/stubLocation";

// The app reads the signed-in state once, when it loads. The server session can end while
// the tab stays open: a sign-out elsewhere, or the idle timeout. Then the first request that
// answers 401 signs the app out too. Each guard then sends the person to the root /login at
// once. A guarded page does not show an empty list until the next save fails.
function LoginStub() {
  const { search } = useLocation();
  return <div>Sign in page {search}</div>;
}

let meCalls = 0;

describe("a 401 from the API signs the app out", () => {
  beforeEach(() => {
    meCalls = 0;
  });

  it("redirects a guarded page to /login?next= when a request answers 401", async () => {
    // This file runs in a town. The sign-in page is at the root, so the guard moves there with
    // LeaveFor. There is no ContextShell here, so switchContext falls back to a document load
    // that replaces the history entry. jsdom does not navigate, so the test captures replace.
    const { assign, replace } = stubLocation();
    server.use(
      // /auth/me says signed in when the app loads (the stale state). The data request answers
      // 401, and the check of /auth/me after it answers 401 too: the session is gone.
      http.get("*/api/v1/auth/me", () => {
        meCalls += 1;
        return meCalls === 1 ? HttpResponse.json(defaultMe) : new HttpResponse(null, { status: 401 });
      }),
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
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/login?next=%2Fprovincetown%2Faccount%2Fvessels"));
    expect(assign).not.toHaveBeenCalled();
    expect(screen.queryByText(/Sign in page/)).not.toBeInTheDocument();
  });

  it("keeps the person signed in when /auth/me still answers 200 (a town where they have no membership)", async () => {
    const { assign, replace } = stubLocation();
    server.use(
      http.get("*/api/v1/vessel-types", () => HttpResponse.json([])),
      http.get("*/api/v1/insurance-policies/mine", () => HttpResponse.json([])),
      // A signed-in person with no membership here: this endpoint answers 401, /auth/me answers 200.
      http.get("*/api/v1/vessels/mine", () => HttpResponse.text("authentication required", { status: 401 })),
      http.get("*/api/v1/auth/me", () => {
        meCalls += 1;
        return HttpResponse.json(defaultMe);
      }),
    );
    renderWithProviders(<MyVessels />, {
      route: "/account/vessels",
      routes: [
        { path: "/account/vessels", element: <RequireAuth><MyVessels /></RequireAuth> },
        { path: "/login", element: <LoginStub /> },
      ],
    });
    // The app loads /auth/me once, then checks it again after the 401.
    await waitFor(() => expect(meCalls).toBe(2));
    expect(assign).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    expect(screen.queryByText(/Sign in page/)).not.toBeInTheDocument();
  });

  it("leaves the app alone when /auth/me itself answers 401 (nobody is signed in)", async () => {
    server.use(http.get("*/api/v1/auth/me", () => new HttpResponse(null, { status: 401 })));
    renderWithProviders(<div>Public page</div>, { route: "/", path: "/" });
    expect(await screen.findByText("Public page")).toBeInTheDocument();
  });
});
