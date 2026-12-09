import { describe, it, expect } from "vitest";
import { AdminBar } from "./AdminNav";
import { renderWithProviders, screen, within } from "../test/renderWithProviders";

// In the root Console, "Return to chart" (×) navigates back to the Region chart at /.
describe("AdminBar in the platform console", () => {
  it("renders the PierKeeper Console badge and returns to / when clicking Return to chart", async () => {
    const { user } = renderWithProviders(<div />, {
      apex: true,
      route: "/console/authorities",
      routes: [
        { path: "/console/authorities", element: <AdminBar drawerOpen={false} onToggleDrawer={() => {}} /> },
        { path: "/", element: <h1>Region chart</h1> },
      ],
    });
    const bar = await screen.findByRole("navigation", { name: "Admin" });
    expect(within(bar).getByText("PierKeeper")).toBeInTheDocument();
    expect(within(bar).getByText("Console")).toBeInTheDocument();
    expect(within(bar).queryByRole("link", { name: /Issue a permit/ })).toBeNull();

    await user.click(within(bar).getByRole("button", { name: "Return to chart" }));
    expect(await screen.findByRole("heading", { name: "Region chart" })).toBeInTheDocument();
  });
});
