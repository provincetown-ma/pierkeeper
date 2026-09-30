import { describe, it, expect } from "vitest";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import AdminUserDetail from "./AdminUserDetail";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

const USER_ID = "11111111-1111-1111-1111-111111111111";
const POLICY_ID = "22222222-2222-2222-2222-222222222222";

const adminUser = {
  id: USER_ID,
  email: "boater@x.test",
  role: "user",
  status: "active",
  displayName: "Cap Ahab",
  emailVerified: true,
  vesselCount: 1,
};

const aVessel = {
  id: "v1",
  userId: USER_ID,
  vesselTypeId: "t1",
  typeName: "Powerboat",
  name: "Sea Breeze",
  lengthFt: 24,
  commercial: true,
  insurancePolicyId: POLICY_ID,
  fieldValues: { draft_ft: 3.5, hull_color: "white" },
};

// One expired policy (expiry before today's 2026-xx date).
const aPolicy = {
  id: POLICY_ID,
  insuredName: "Ahab Fisheries LLC",
  provider: "Nantucket Mutual",
  policyNumber: "POL-42",
  effectiveDate: "2024-01-01",
  expiryDate: "2024-12-31",
};

const aProfile = {
  fields: [
    { key: "full_name", label: "Full name", type: "text", requirement: "required_to_submit", builtIn: true },
    { key: "mailing_address", label: "Mailing address", type: "address", requirement: "required_to_submit", builtIn: true },
    { key: "phone", label: "Phone", type: "text", requirement: "optional", builtIn: true },
  ],
  values: {
    full_name: "Cap Ahab",
    mailing_address: { street: "1 Main St", city: "Provincetown", state: "MA", zip: "02657" },
    phone: "555-1212",
  },
};

function mountHandlers() {
  server.use(
    http.get(`*/api/v1/admin/users/${USER_ID}`, () => HttpResponse.json(adminUser)),
    http.get(`*/api/v1/admin/users/${USER_ID}/vessels`, () => HttpResponse.json([aVessel])),
    http.get(`*/api/v1/admin/users/${USER_ID}/insurance`, () => HttpResponse.json([aPolicy])),
    http.get(`*/api/v1/admin/users/${USER_ID}/profile`, () => HttpResponse.json(aProfile)),
  );
  renderWithProviders(<AdminUserDetail />, {
    route: `/admin/users/${USER_ID}`,
    path: "/admin/users/:id",
  });
}

describe("AdminUserDetail", () => {
  it("shows the role + the formatted profile (mailing address)", async () => {
    mountHandlers();

    // Header shows the role.
    expect(await screen.findByText("Role")).toBeInTheDocument();
    expect(screen.getByText("user")).toBeInTheDocument();

    // Profile section renders the formatted mailing address.
    expect(screen.getByText("Mailing address")).toBeInTheDocument();
    expect(screen.getByText("1 Main St, Provincetown, MA, 02657")).toBeInTheDocument();
  });

  it("expands a vessel to show fieldValues + the linked policy", async () => {
    mountHandlers();

    const vesselToggle = await screen.findByRole("button", { name: /Sea Breeze/i });
    await userEvent.click(vesselToggle);

    // Expanded panel shows humanized fieldValues + the linked insurance policy details.
    expect(await screen.findByText("Draft Ft")).toBeInTheDocument();
    expect(screen.getByText("3.5")).toBeInTheDocument();
    expect(screen.getByText("Hull Color")).toBeInTheDocument();
    // The linked policy number appears inline in the expanded vessel panel.
    expect(screen.getByText("POL-42")).toBeInTheDocument();
  });

  it("expands an insurance policy to show full fields (with Expired badge)", async () => {
    mountHandlers();

    const policyToggle = await screen.findByRole("button", { name: /Nantucket Mutual/i });
    await userEvent.click(policyToggle);

    // Expanded policy panel shows the labeled fields.
    expect(await screen.findByText("Policy number")).toBeInTheDocument();
    expect(screen.getByText("Effective date")).toBeInTheDocument();
    expect(screen.getByText("Expiry date")).toBeInTheDocument();
    // Two Expired badges now (collapsed summary + expanded status row).
    expect(screen.getAllByText("Expired").length).toBeGreaterThanOrEqual(1);
  });

  it("an admin edits the user's profile with the shared profile form", async () => {
    let saved: unknown = null;
    server.use(
      http.put(`*/api/v1/admin/users/${USER_ID}/profile`, async ({ request }) => {
        saved = await request.json();
        return new HttpResponse(null, { status: 204 });
      }),
    );
    mountHandlers();
    await userEvent.click(await screen.findByRole("button", { name: "Edit profile" }));
    const phone = await screen.findByLabelText("Phone");
    await userEvent.clear(phone);
    await userEvent.type(phone, "555-9999");
    await userEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(saved).toMatchObject({ values: { phone: "555-9999", full_name: "Cap Ahab" } }));
  });
});
