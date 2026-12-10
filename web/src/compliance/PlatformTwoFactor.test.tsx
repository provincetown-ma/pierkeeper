import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";
import PlatformTwoFactor from "./PlatformTwoFactor";

const PTOWN = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const TRURO = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const towns = [
  { tenantId: PTOWN, slug: "provincetown", name: "Provincetown", employees: true, customers: false },
  { tenantId: TRURO, slug: "truro", name: "Truro", employees: false, customers: false },
];
const render = () =>
  renderWithProviders(<PlatformTwoFactor />, { route: "/console/platform/two-factor", path: "/console/platform/two-factor", apex: true });

describe("PlatformTwoFactor (#635)", () => {
  it("lists every town and saves one town's switch at once, with Retry after a failure", async () => {
    const saved: { id: string; body: unknown }[] = [];
    let fail = false;
    server.use(
      http.get("*/api/v1/admin/platform/two-factor", () => HttpResponse.json(towns)),
      http.put("*/api/v1/admin/platform/two-factor/:id", async ({ request, params }) => {
        const body = (await request.json()) as Record<string, boolean>;
        saved.push({ id: String(params.id), body });
        if (fail) return HttpResponse.json({ message: "Server error." }, { status: 500 });
        const town = towns.find((t) => t.tenantId === params.id)!;
        return HttpResponse.json({ ...town, ...body });
      }),
    );

    for (const width of [1440, 390]) {
      window.innerWidth = width;
      window.dispatchEvent(new Event("resize"));
      const { unmount } = render();
      const row = await screen.findByRole("listitem", { name: "Provincetown" });
      expect(within(row).getByRole("checkbox", { name: "Staff" })).toBeChecked();
      unmount();
    }

    const { user } = render();
    expect(await screen.findByRole("heading", { name: "Two-factor sign-in", level: 1 })).toBeInTheDocument();
    expect(document.title).toContain("Two-factor sign-in");
    const truro = await screen.findByRole("listitem", { name: "Truro" });
    expect(within(truro).getByText("/truro")).toBeInTheDocument();

    await user.click(within(truro).getByRole("checkbox", { name: "Customers" }));
    expect(await within(truro).findByText("Saved ✓")).toBeInTheDocument();
    expect(saved.at(-1)).toEqual({ id: TRURO, body: { employees: false, customers: true } });
    // The other town shows no save state.
    expect(within(screen.getByRole("listitem", { name: "Provincetown" })).queryByText("Saved ✓")).not.toBeInTheDocument();

    fail = true;
    await user.click(within(truro).getByRole("checkbox", { name: "Staff" }));
    expect(await within(truro).findByRole("button", { name: "Retry" })).toBeInTheDocument();
    fail = false;
    await user.click(within(truro).getByRole("button", { name: "Retry" }));
    expect(await within(truro).findByText("Saved ✓")).toBeInTheDocument();
    await waitFor(() => expect(saved.at(-1)).toEqual({ id: TRURO, body: { employees: true, customers: true } }));
  });

  it("offers Retry when the towns cannot load", async () => {
    let calls = 0;
    server.use(
      http.get("*/api/v1/admin/platform/two-factor", () => {
        calls++;
        return calls === 1 ? HttpResponse.json({ message: "down" }, { status: 500 }) : HttpResponse.json(towns);
      }),
    );
    const { user } = render();
    await user.click(await screen.findByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("listitem", { name: "Truro" })).toBeInTheDocument();
  });
});
