import { describe, it, expect, vi, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import { RequireAdmin, RequirePermission } from "./guards";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { defaultMe, loggedOutMeHandler, server } from "../test/server";
import { stubLocation } from "../test/stubLocation";

// This file runs in the town project: jsdom is at http://localhost/provincetown/.
// The guards move to the root sign-in with LeaveFor. There is no ContextShell here, so
// switchContext falls back to a document load that replaces the history entry. jsdom does not
// navigate, so the test captures window.location.assign and replace.
let assignMock: ReturnType<typeof vi.fn>;
let replaceMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  ({ assign: assignMock, replace: replaceMock } = stubLocation());
});

function mountAdmin() {
  renderWithProviders(<></>, {
    route: "/console/harbor",
    routes: [
      { path: "/console/harbor", element: <RequireAdmin><div>ADMIN PAGE</div></RequireAdmin> },
      { path: "/login", element: <div>TOWN LOGIN</div> },
      { path: "/", element: <div>TOWN HOME</div> },
    ],
  });
}

describe("the guards in a town", () => {
  it("send a signed-out visitor to the root sign-in with the town in next", async () => {
    server.use(loggedOutMeHandler);
    mountAdmin();
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith("/login?next=%2Fprovincetown%2Fconsole%2Fharbor"));
    expect(assignMock).not.toHaveBeenCalled();
    expect(screen.queryByText("TOWN LOGIN")).not.toBeInTheDocument();
    expect(screen.queryByText("ADMIN PAGE")).not.toBeInTheDocument();
  });

  it("send a signed-in person who is not an admin home inside the router", async () => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "user" })));
    mountAdmin();
    expect(await screen.findByText("TOWN HOME")).toBeInTheDocument();
    expect(assignMock).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it("lets a superuser into a town console without a local admin grant", async () => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "", isPlatformAdmin: true })));
    mountAdmin();
    expect(await screen.findByText("ADMIN PAGE")).toBeInTheDocument();
    expect(screen.queryByText("TOWN HOME")).not.toBeInTheDocument();
  });

  it("let in a super user who holds an admin grant in the town", async () => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "admin", isPlatformAdmin: true })));
    mountAdmin();
    expect(await screen.findByText("ADMIN PAGE")).toBeInTheDocument();
  });

  it("let in a town admin who is not a super user", async () => {
    mountAdmin();
    expect(await screen.findByText("ADMIN PAGE")).toBeInTheDocument();
  });

  it("lets a superuser into a permission page inside a town and redirects restricted admins to /console/permits", async () => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "", isPlatformAdmin: true })));
    renderWithProviders(<></>, {
      route: "/console/sell",
      routes: [
        { path: "/console/sell", element: <RequirePermission permission="sales.record"><div>SELL PAGE</div></RequirePermission> },
        { path: "/console/permits", element: <div>QUEUE</div> },
      ],
    });
    expect(await screen.findByText("SELL PAGE")).toBeInTheDocument();
    expect(screen.queryByText("QUEUE")).not.toBeInTheDocument();
  });

  it("sends a town admin without the permission to the permit queue", async () => {
    server.use(
      http.get("*/api/v1/auth/me", () =>
        HttpResponse.json({ ...defaultMe, role: "admin", isPlatformAdmin: false, permissions: [] }),
      ),
    );
    renderWithProviders(<></>, {
      route: "/console/sell",
      routes: [
        { path: "/console/sell", element: <RequirePermission permission="sales.record"><div>SELL PAGE</div></RequirePermission> },
        { path: "/console/permits", element: <div>QUEUE</div> },
      ],
    });
    expect(await screen.findByText("QUEUE")).toBeInTheDocument();
    expect(screen.queryByText("SELL PAGE")).not.toBeInTheDocument();
  });
});
