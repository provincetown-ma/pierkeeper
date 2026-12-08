import { describe, it, expect } from "vitest";
import { AdminBar } from "./AdminNav";
import { renderWithProviders, screen } from "../test/renderWithProviders";

// In the platform console there is no town, so "Exit admin" goes to the list of municipalities at
// /towns.
describe("AdminBar in the platform console", () => {
  it("Exit admin goes to /towns", async () => {
    renderWithProviders(<AdminBar drawerOpen={false} onToggleDrawer={() => {}} />, { apex: true, route: "/console/municipalities" });
    expect(await screen.findByRole("link", { name: "← Exit admin" })).toHaveAttribute("href", "/towns");
  });
});
