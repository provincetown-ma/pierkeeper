import { describe, it, expect } from "vitest";
import { AdminBar } from "./AdminNav";
import { renderWithProviders, screen } from "../test/renderWithProviders";

describe("AdminBar in the platform console", () => {
  it("Exit admin goes to /", async () => {
    renderWithProviders(<AdminBar drawerOpen={false} onToggleDrawer={() => {}} />, { apex: true, route: "/console/authorities" });
    expect(await screen.findByRole("link", { name: "← Exit admin" })).toHaveAttribute("href", "/");
  });
});
