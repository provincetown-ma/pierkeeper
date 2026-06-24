import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import AdminConsole from "./AdminConsole";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

// A submitted non-mooring application — the single terminal Approve model: the queue
// row exposes Approve (grants directly), Waitlist, Reject — and NO "Start review" gate.
const submittedApp = {
  id: "a1",
  kind: "",
  status: "submitted",
  reference: "2026-0001",
  applicantEmail: "jane@example.com",
  applicantName: "Jane Boater",
  permitTypeName: "Kayak rack",
  fieldValues: {},
};

const permitTypes = [{ id: "t1", name: "Kayak rack", fields: [] }];

function mount(apps: unknown[] = [submittedApp], onGrant?: (id: string) => void) {
  server.use(
    http.get("*/api/v1/admin/applications", () => HttpResponse.json(apps)),
    http.get("*/api/v1/admin/permit-types", () => HttpResponse.json(permitTypes)),
    http.get("*/api/v1/admin/permits", () => HttpResponse.json([])),
    http.get("*/api/v1/admin/permits/pending-count", () => HttpResponse.json({ count: 0 })),
    http.get("*/api/v1/admin/charges", () => HttpResponse.json([])),
    http.get("*/api/v1/admin/waitlist", () => HttpResponse.json([])),
    http.post("*/api/v1/admin/applications/:id/grant", ({ params }) => {
      onGrant?.(params.id as string);
      return new HttpResponse(null, { status: 204 });
    }),
  );
  // The console defaults to the Queue tab at /admin/permits.
  return renderWithProviders(<AdminConsole />, { route: "/admin/permits", path: "/admin/permits" });
}

describe("AdminConsole — Queue tab", () => {
  it("a submitted row shows Approve (no Start review), Waitlist, Reject", async () => {
    mount();
    await screen.findByText("Jane Boater");
    expect(screen.getByRole("button", { name: /^approve$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^waitlist$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^reject$/i })).toBeInTheDocument();
    // The Start-review gate is gone.
    expect(screen.queryByRole("button", { name: /start review/i })).not.toBeInTheDocument();
  });

  it("Approve reveals a permit-number input; Grant POSTs /grant with it (never /approve)", async () => {
    let grantedId: string | null = null;
    let sentPermit: string | null = null;
    let approveHit = false;
    const { user } = mount([submittedApp]);
    // Registered after mount so these take precedence over mount's default grant handler.
    server.use(
      http.post("*/api/v1/admin/applications/:id/approve", () => {
        approveHit = true;
        return new HttpResponse(null, { status: 204 });
      }),
      http.post("*/api/v1/admin/applications/:id/grant", async ({ params, request }) => {
        grantedId = params.id as string;
        const body = (await request.json()) as { permitNumber?: string };
        sentPermit = body.permitNumber ?? null;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    await screen.findByText("Jane Boater");

    // Approve reveals the permit-number input; Grant is disabled until it's filled.
    await user.click(screen.getByRole("button", { name: /^approve$/i }));
    const input = await screen.findByPlaceholderText(/permit number/i);
    expect(screen.getByRole("button", { name: /^grant$/i })).toBeDisabled();
    await user.type(input, "P-2026-1");
    await user.click(screen.getByRole("button", { name: /^grant$/i }));

    await waitFor(() => expect(grantedId).toBe("a1"));
    expect(sentPermit).toBe("P-2026-1");
    expect(approveHit).toBe(false);
  });

  it("links the row to the detail/workspace", async () => {
    mount();
    const open = await screen.findByRole("link", { name: /open/i });
    expect(open).toHaveAttribute("href", "/admin/applications/a1");
  });

  it("switches to the Permits tab and shows the registry", async () => {
    const { user } = mount();
    await screen.findByText("Jane Boater"); // queue loaded
    await user.click(screen.getByRole("button", { name: /^permits$/i }));
    // PermitsRegistry self-loads /admin/permits ([]) → its search box renders.
    expect(await screen.findByPlaceholderText(/search permit/i)).toBeInTheDocument();
  });
});
