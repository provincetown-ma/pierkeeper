import { describe, it, expect, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import Harbor from "./Harbor";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";

// The overlay nav renders independently of the map; /map is failed so MapView
// (a MapLibre map jsdom can't render) never mounts, and we assert on the menu.
beforeEach(() => {
  server.use(
    http.get("*/api/v1/map", () => new HttpResponse(null, { status: 500 })),
    http.get("*/api/v1/admin/applications/open-count", () => HttpResponse.json({ count: 3 })),
    http.get("*/api/v1/admin/permits/pending-count", () => HttpResponse.json({ count: 2 })),
  );
});

describe("Harbor admin nav", () => {
  it("organizes admin links into intent groups with the open-count badge", async () => {
    renderWithProviders(<Harbor />);

    // Intent headings.
    expect(await screen.findByText("Operations")).toBeInTheDocument();
    expect(screen.getByText("Records")).toBeInTheDocument();
    expect(screen.getByText("Setup")).toBeInTheDocument();
    expect(screen.getByText("My account")).toBeInTheDocument();

    // A representative link per group resolves to the right route.
    expect(screen.getByRole("link", { name: /Review applications/ })).toHaveAttribute("href", "/admin/applications");
    expect(screen.getByRole("link", { name: "Users" })).toHaveAttribute("href", "/admin/users");
    expect(screen.getByRole("link", { name: "Permit types" })).toHaveAttribute("href", "/admin/permit-types");
    expect(screen.getByRole("link", { name: "Applicant fields" })).toHaveAttribute("href", "/admin/profile-fields");
    expect(screen.getByRole("link", { name: "Harbor Settings" })).toHaveAttribute("href", "/admin/harbor");

    // The open-applications count badges the Review link (fetched after mount).
    expect(await screen.findByText("3")).toBeInTheDocument();

    // The pending-permit-number count badges the Permits link.
    expect(screen.getByRole("link", { name: /Permits/ })).toHaveAttribute("href", "/admin/permits");
    expect(await screen.findByText("2")).toBeInTheDocument();
  });

  it("renders the public status legend incl. the 'Expired – reserved' swatch (slice 3b)", async () => {
    renderWithProviders(<Harbor />);
    // The legend is always rendered (independent of the map). expired_reserved is public
    // (a held spot); the fully-hidden expired/removed/derelict statuses are NOT in the legend.
    expect(await screen.findByText("Expired – reserved")).toBeInTheDocument();
    expect(screen.getByText("Available")).toBeInTheDocument();
    expect(screen.getByText("Restricted area")).toBeInTheDocument();
    expect(screen.queryByText("Derelict")).not.toBeInTheDocument();
    expect(screen.queryByText("Removed")).not.toBeInTheDocument();
  });

  it("hides the admin groups from a non-admin boater but keeps My account", async () => {
    server.use(http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "user" })));
    renderWithProviders(<Harbor />);

    expect(await screen.findByText("My account")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "My vessels" })).toHaveAttribute("href", "/account/vessels");
    // No admin grouping/links.
    await waitFor(() => expect(screen.queryByText("Setup")).not.toBeInTheDocument());
    expect(screen.queryByRole("link", { name: "Permit types" })).not.toBeInTheDocument();
  });
});
