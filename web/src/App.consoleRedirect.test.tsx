import { describe, it, expect } from "vitest";
import { Route, Routes, useLocation } from "react-router";
import { RedirectAdminToConsole } from "./App";
import { renderWithProviders, screen } from "./test/renderWithProviders";

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}${location.hash}`}</div>;
}

function mountAt(route: string) {
  return renderWithProviders(
    <Routes>
      <Route path="/admin" element={<RedirectAdminToConsole />} />
      <Route path="/admin/*" element={<RedirectAdminToConsole />} />
      <Route path="/console" element={<LocationProbe />} />
      <Route path="/console/*" element={<LocationProbe />} />
    </Routes>,
    { route },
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
});
