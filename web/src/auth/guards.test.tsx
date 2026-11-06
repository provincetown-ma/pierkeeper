import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import { RequireAdmin } from "./guards";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { defaultMe, loggedOutMeHandler, server } from "../test/server";

// This file runs in the town project: jsdom is at http://localhost/provincetown/.
// jsdom does not navigate, so the test captures window.location.assign.
const realLocation = window.location;
let assignMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  assignMock = vi.fn();
  Object.defineProperty(window, "location", {
    value: { origin: realLocation.origin, href: realLocation.href, pathname: realLocation.pathname, search: "", protocol: realLocation.protocol, host: realLocation.host, assign: assignMock },
    writable: true,
    configurable: true,
  });
});

afterEach(() => {
  Object.defineProperty(window, "location", { value: realLocation, writable: true, configurable: true });
});

function mountAdmin() {
  renderWithProviders(<></>, {
    route: "/admin/harbor",
    routes: [
      { path: "/admin/harbor", element: <RequireAdmin><div>ADMIN PAGE</div></RequireAdmin> },
      { path: "/login", element: <div>TOWN LOGIN</div> },
      { path: "/", element: <div>TOWN HOME</div> },
    ],
  });
}

describe("the guards in a town", () => {
  it("send a signed-out visitor to the root sign-in with the town in next", async () => {
    server.use(loggedOutMeHandler);
    mountAdmin();
    await waitFor(() => expect(assignMock).toHaveBeenCalledWith("/login?next=%2Fprovincetown%2Fadmin%2Fharbor"));
    expect(screen.queryByText("TOWN LOGIN")).not.toBeInTheDocument();
    expect(screen.queryByText("ADMIN PAGE")).not.toBeInTheDocument();
  });

  it("send a signed-in person who is not an admin home inside the router", async () => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "user" })));
    mountAdmin();
    expect(await screen.findByText("TOWN HOME")).toBeInTheDocument();
    expect(assignMock).not.toHaveBeenCalled();
  });
});
