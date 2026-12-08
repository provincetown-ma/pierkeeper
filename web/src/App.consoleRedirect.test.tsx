import { describe, it, expect } from "vitest";
import { Route, Routes, useLocation } from "react-router";
import { ConsoleIndex, RedirectAdminToConsole, RedirectLegacyAuthority } from "./App";
import { renderWithProviders, screen } from "./test/renderWithProviders";

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}${location.hash}`}</div>;
}

function mountAt(route: string, apex = false) {
  return renderWithProviders(
    <Routes>
      <Route path="/admin" element={<RedirectAdminToConsole />} />
      <Route path="/admin/*" element={<RedirectAdminToConsole />} />
      <Route path="/console/municipalities/:slug" element={<RedirectLegacyAuthority />} />
      <Route path="/console" element={apex ? <ConsoleIndex /> : <LocationProbe />} />
      <Route path="/console/*" element={<LocationProbe />} />
    </Routes>,
    { route, apex, town: apex ? null : undefined },
  );
}

describe("RedirectAdminToConsole", () => {
  it("redirects /admin to /console", async () => {
    mountAt("/admin");
    expect(await screen.findByTestId("location")).toHaveTextContent("/console");
  });

  it("redirects /admin/ to /console", async () => {
    mountAt("/admin/");
    expect(await screen.findByTestId("location")).toHaveTextContent("/console");
  });

  it("redirects nested /admin/* paths and preserves search and hash", async () => {
    mountAt("/admin/permits?tab=queue#section");
    expect(await screen.findByTestId("location")).toHaveTextContent("/console/permits?tab=queue#section");
  });

  it("redirects deep nested paths under /admin/*", async () => {
    mountAt("/admin/users/u-123");
    expect(await screen.findByTestId("location")).toHaveTextContent("/console/users/u-123");
  });

  it("redirects legacy /console/municipalities/:slug to /console/authorities/:slug", async () => {
    mountAt("/console/municipalities/provincetown-ma");
    expect(await screen.findByTestId("location")).toHaveTextContent("/console/authorities/provincetown-ma");
  });

  it("sends /console at apex to /console/authorities", async () => {
    mountAt("/console", true);
    expect(await screen.findByTestId("location")).toHaveTextContent("/console/authorities");
  });
});
