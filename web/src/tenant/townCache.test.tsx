import { describe, it, expect } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { TenantThemeProvider, useTenant } from "./TenantThemeProvider";
import { AuthProvider, useAuth } from "../auth/AuthProvider";
import { cachedTenant, cachedViewer, preloadTown, rememberViewer, townIsCached } from "./townCache";
import { server, defaultMe, defaultTenant } from "../test/server";

// A change of town mounts the theme and the sign-in state again (tenant/ContextShell.tsx). With
// the last answers of the town they draw the page in the first frame: the page does not flash.
function Probe() {
  const tenant = useTenant();
  const { me, loading } = useAuth();
  return <p>{loading ? "loading" : `${tenant?.name} / ${me?.email ?? "nobody"}`}</p>;
}
const page = () => (
  <TenantThemeProvider>
    <AuthProvider>
      <Probe />
    </AuthProvider>
  </TenantThemeProvider>
);
const drawn = `${defaultTenant.name} / ${defaultMe.email}`;

describe("the town cache", () => {
  it("draws nothing while a town is read for the first time, and draws at once the next time", async () => {
    const first = render(page());
    expect(first.container).toBeEmptyDOMElement();
    expect(await screen.findByText(drawn)).toBeInTheDocument();
    first.unmount();
    // The same town again (Back, or a click on the map): the first frame has the page.
    render(page());
    expect(screen.getByText(drawn)).toBeInTheDocument();
  });

  it("reads the town and the viewer before a move, so the first frame has the page", async () => {
    expect(townIsCached("provincetown")).toBe(false);
    await preloadTown("provincetown");
    expect(townIsCached("provincetown")).toBe(true);
    expect(cachedTenant("provincetown")?.name).toBe(defaultTenant.name);
    render(page());
    expect(screen.getByText(drawn)).toBeInTheDocument();
    // The brand of the town is set before the first paint.
    expect(document.documentElement.style.getPropertyValue("--brand")).toBe(defaultTenant.theme.primaryColor);
  });

  it("reads the viewer again, and shows the new answer", async () => {
    await preloadTown("provincetown");
    server.use(http.get("*/provincetown/api/v1/auth/me", () => new HttpResponse(null, { status: 401 })));
    render(page());
    expect(screen.getByText(drawn)).toBeInTheDocument();
    expect(await screen.findByText(`${defaultTenant.name} / nobody`)).toBeInTheDocument();
    // Nobody is signed in now: the copies of every town for the old identity are gone.
    await waitFor(() => expect(cachedViewer("provincetown")).toBeNull());
  });

  it("drops the viewers of every town when the identity changes", () => {
    rememberViewer("provincetown", defaultMe);
    rememberViewer("truro", { ...defaultMe, role: "" });
    expect(cachedViewer("truro")?.role).toBe("");
    rememberViewer(null, null); // sign-out at the root
    expect(cachedViewer("provincetown")).toBeUndefined();
    expect(cachedViewer("truro")).toBeUndefined();
    expect(cachedViewer(null)).toBeNull();
  });

  it("keeps no copy of a read that failed, and the move still happens", async () => {
    server.use(
      http.get("*/truro/api/v1/tenant", () => new HttpResponse(null, { status: 500 })),
      http.get("*/truro/api/v1/auth/me", () => HttpResponse.error()),
    );
    await expect(preloadTown("truro")).resolves.toBeUndefined();
    expect(townIsCached("truro")).toBe(false);
    expect(cachedTenant("truro")).toBeNull();
    expect(cachedViewer("truro")).toBeUndefined();
  });
});
