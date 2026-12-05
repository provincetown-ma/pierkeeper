import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { AdminSidebar } from "./AdminNav";
import { renderWithProviders, screen, within } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";

// The Platform, Compliance and Tracker groups belong to the root console. A town menu never shows them.
describe("the admin menu groups", () => {
  it("shows Platform and Compliance to a super user at the root, and no town group", async () => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "", realm: "platform", isPlatformAdmin: true })));
    renderWithProviders(<AdminSidebar drawerOpen />, { apex: true, route: "/admin/municipalities" });
    const menu = await screen.findByRole("complementary", { name: "Admin pages" });
    expect(await within(menu).findByRole("heading", { name: "Platform" })).toBeInTheDocument();
    expect(within(menu).getByRole("heading", { name: "Compliance" })).toBeInTheDocument();
    // The tracker (#301) is the last section, below Platform and Compliance.
    expect(within(menu).getByRole("heading", { name: "Tracker" })).toBeInTheDocument();
    expect(within(menu).getByRole("link", { name: "Items" })).toHaveAttribute("href", "/admin/tracker");
    const headings = within(menu).getAllByRole("heading").map((h) => h.textContent);
    expect(headings.slice(-3)).toEqual(["Platform", "Compliance", "Tracker"]);
    expect(within(menu).getByRole("link", { name: "Municipalities" })).toBeInTheDocument();
    expect(within(menu).queryByRole("heading", { name: "Helm Station" })).toBeNull();
  });

  it("shows neither group in a town, also to a super user who administers it", async () => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "admin", isPlatformAdmin: true })));
    renderWithProviders(<AdminSidebar drawerOpen />, { route: "/admin/permits" });
    const menu = await screen.findByRole("complementary", { name: "Admin pages" });
    expect(await within(menu).findByRole("heading", { name: "Helm Station" })).toBeInTheDocument();
    expect(within(menu).queryByRole("heading", { name: "Platform" })).toBeNull();
    expect(within(menu).queryByRole("heading", { name: "Compliance" })).toBeNull();
    expect(within(menu).queryByRole("heading", { name: "Tracker" })).toBeNull();
  });
});
