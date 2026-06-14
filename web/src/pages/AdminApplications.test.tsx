import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import AdminApplications from "./AdminApplications";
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
    http.get("*/api/v1/admin/charges", () => HttpResponse.json([])),
    http.get("*/api/v1/admin/waitlist", () => HttpResponse.json([])),
    http.post("*/api/v1/admin/applications/:id/grant", ({ params }) => {
      onGrant?.(params.id as string);
      return new HttpResponse(null, { status: 204 });
    }),
  );
  return renderWithProviders(<AdminApplications />, { route: "/admin/applications" });
}

describe("AdminApplications queue", () => {
  it("a submitted row shows Approve (no Start review), Waitlist, Reject", async () => {
    mount();
    await screen.findByText("Jane Boater");
    expect(screen.getByRole("button", { name: /^approve$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^waitlist$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^reject$/i })).toBeInTheDocument();
    // The Start-review gate is gone.
    expect(screen.queryByRole("button", { name: /start review/i })).not.toBeInTheDocument();
  });

  it("clicking Approve POSTs to /admin/applications/{id}/grant (not /approve)", async () => {
    let grantedId: string | null = null;
    let approveHit = false;
    server.use(
      http.post("*/api/v1/admin/applications/:id/approve", () => {
        approveHit = true;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = mount([submittedApp], (id) => {
      grantedId = id;
    });
    await screen.findByText("Jane Boater");
    await user.click(screen.getByRole("button", { name: /^approve$/i }));
    await waitFor(() => expect(grantedId).toBe("a1"));
    expect(approveHit).toBe(false);
  });

  it("links the row to the detail/workspace", async () => {
    mount();
    const open = await screen.findByRole("link", { name: /open/i });
    expect(open).toHaveAttribute("href", "/admin/applications/a1");
  });
});
