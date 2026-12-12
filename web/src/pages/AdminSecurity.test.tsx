import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";
import AdminSecurity from "./AdminSecurity";

describe("AdminSecurity (#634)", () => {
  it("saves each switch at once, shows the save state, and retries after a failure", async () => {
    const bodies: unknown[] = [];
    let fail = false;
    server.use(
      http.get("*/api/v1/admin/two-factor/policy", () => HttpResponse.json({ employees: false, customers: false })),
      http.put("*/api/v1/admin/two-factor/policy", async ({ request }) => {
        const body = await request.json();
        bodies.push(body);
        if (fail) return HttpResponse.json({ message: "Server error." }, { status: 500 });
        return HttpResponse.json(body);
      }),
    );

    for (const width of [1440, 390]) {
      window.innerWidth = width;
      window.dispatchEvent(new Event("resize"));
      const { unmount } = renderWithProviders(<AdminSecurity />, { route: "/console/security", path: "/console/security" });
      expect(await screen.findByRole("checkbox", { name: /staff/ })).not.toBeChecked();
      expect(document.querySelectorAll("form form")).toHaveLength(0);
      unmount();
    }

    const { user } = renderWithProviders(<AdminSecurity />, { route: "/console/security", path: "/console/security" });
    const form = await screen.findByRole("form", { name: "Two-factor sign-in" });
    expect(document.title).toContain("Sign-in security");
    expect(screen.queryByText(/super user/i)).not.toBeInTheDocument();

    await user.click(within(form).getByRole("checkbox", { name: /staff/ }));
    expect(await within(form).findByText("Saved ✓")).toBeInTheDocument();
    expect(bodies.at(-1)).toEqual({ employees: true, customers: false });

    fail = true;
    await user.click(within(form).getByRole("checkbox", { name: /customers/ }));
    expect(await within(form).findByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(bodies.at(-1)).toEqual({ employees: true, customers: true });

    fail = false;
    await user.click(within(form).getByRole("button", { name: "Retry" }));
    expect(await within(form).findByText("Saved ✓")).toBeInTheDocument();
    await waitFor(() => expect(bodies).toHaveLength(3));
  });

  it("offers Retry when the policy cannot load", async () => {
    let calls = 0;
    server.use(
      http.get("*/api/v1/admin/two-factor/policy", () => {
        calls++;
        return calls === 1 ? HttpResponse.json({ message: "down" }, { status: 500 }) : HttpResponse.json({ employees: true, customers: false });
      }),
    );
    const { user } = renderWithProviders(<AdminSecurity />, { route: "/console/security", path: "/console/security" });
    await user.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("checkbox", { name: /staff/ })).toBeChecked();
  });
});
