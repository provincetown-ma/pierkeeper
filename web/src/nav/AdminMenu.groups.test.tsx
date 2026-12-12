import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { AdminSidebar } from "./AdminNav";
import { renderWithProviders, screen, within } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";

// Platform, Compliance and Tracker groups also show inside a town console when the viewer is a superuser.
describe("the admin menu groups", () => {
  it("shows Platform, Compliance and Tracker to a super user at the root, and no town group", async () => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "", realm: "platform", isPlatformAdmin: true })));
    renderWithProviders(<AdminSidebar drawerOpen />, { apex: true, route: "/console/authorities" });
    const menu = await screen.findByRole("complementary", { name: "Admin pages" });
    expect(await within(menu).findByRole("heading", { name: "Platform" })).toBeInTheDocument();
    expect(within(menu).getByRole("heading", { name: "Compliance" })).toBeInTheDocument();
    // The tracker (#301, #491) is the last section, below Platform and Compliance.
    expect(within(menu).getByRole("heading", { name: "Tracker" })).toBeInTheDocument();
    expect(within(menu).getByRole("link", { name: "Items" })).toHaveAttribute("href", "/console/tracker");
    expect(within(menu).getByRole("link", { name: "Progress" })).toHaveAttribute("href", "/console/tracker/progress");
    const headings = within(menu).getAllByRole("heading").map((h) => h.textContent);
    expect(headings.slice(-3)).toEqual(["Platform", "Compliance", "Tracker"]);
    const trackerRegion = within(menu).getByRole("region", { name: "Tracker" });
    expect(within(trackerRegion).getAllByRole("link").map((l) => l.textContent)).toEqual(["Items", "Progress"]);
    expect(within(menu).getByRole("link", { name: "Authority" })).toBeInTheDocument();
    expect(within(menu).getByRole("link", { name: "User Accounts" })).toHaveAttribute("href", "/console/platform/people");
    expect(within(menu).queryByRole("heading", { name: "Helm Station" })).toBeNull();
    expect(within(menu).getByRole("region", { name: "Compliance" })).toHaveClass("border-tideline-line");
  });

  it("marks only Progress active on /console/tracker/progress and only Items active on /console/tracker and item pages", async () => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "", realm: "platform", isPlatformAdmin: true })));
    const first = renderWithProviders(<AdminSidebar drawerOpen />, { apex: true, route: "/console/tracker/progress" });
    const progressMenu = await screen.findByRole("complementary", { name: "Admin pages" });
    expect(await within(progressMenu).findByRole("link", { name: "Progress" })).toHaveAttribute("aria-current", "page");
    expect(within(progressMenu).getByRole("link", { name: "Items" })).not.toHaveAttribute("aria-current");
    first.unmount();

    const second = renderWithProviders(<AdminSidebar drawerOpen />, { apex: true, route: "/console/tracker/42" });
    const itemMenu = await screen.findByRole("complementary", { name: "Admin pages" });
    expect(await within(itemMenu).findByRole("link", { name: "Items" })).toHaveAttribute("aria-current", "page");
    expect(within(itemMenu).getByRole("link", { name: "Progress" })).not.toHaveAttribute("aria-current");
    second.unmount();
  });

  it("shows Platform, Compliance and Tracker in a town console to a superuser, and hides them from a regular town admin", async () => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "", isPlatformAdmin: true })));
    const first = renderWithProviders(<AdminSidebar drawerOpen />, { route: "/console/permits" });
    const menu = await screen.findByRole("complementary", { name: "Admin pages" });
    expect(await within(menu).findByRole("heading", { name: "Helm Station" })).toBeInTheDocument();
    expect(within(menu).getByRole("heading", { name: "Platform" })).toBeInTheDocument();
    expect(within(menu).getByRole("heading", { name: "Compliance" })).toBeInTheDocument();
    expect(within(menu).getByRole("heading", { name: "Tracker" })).toBeInTheDocument();
    first.unmount();

    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "admin", isPlatformAdmin: false })));
    renderWithProviders(<AdminSidebar drawerOpen />, { route: "/console/permits" });
    const townMenu = await screen.findByRole("complementary", { name: "Admin pages" });
    expect(await within(townMenu).findByRole("heading", { name: "Helm Station" })).toBeInTheDocument();
    expect(within(townMenu).queryByRole("heading", { name: "Platform" })).toBeNull();
    expect(within(townMenu).queryByRole("heading", { name: "Compliance" })).toBeNull();
    expect(within(townMenu).queryByRole("heading", { name: "Tracker" })).toBeNull();
  });
});
