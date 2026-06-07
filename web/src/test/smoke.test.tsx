import { describe, it, expect } from "vitest";
import Login from "../pages/Login";
import { renderWithProviders, screen } from "./renderWithProviders";

// Smoke test for the harness itself: proves the real providers mount, the MSW
// defaults answer GET /tenant + GET /auth/me, and jsdom + RTL render a page.
describe("test harness", () => {
  it("renders the Login page via the real providers", async () => {
    renderWithProviders(<Login />, { route: "/login" });

    // TenantThemeProvider renders null until /tenant resolves, so wait for the
    // heading rather than asserting synchronously. AuthShell renders an <h1>.
    const heading = await screen.findByRole("heading", { name: /sign in/i });
    expect(heading).toBeInTheDocument();
  });
});
