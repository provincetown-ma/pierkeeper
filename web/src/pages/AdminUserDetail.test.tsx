import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import AdminUserDetail from "./AdminUserDetail";
import { renderWithProviders, screen } from "../test/renderWithProviders";
import { server } from "../test/server";

const USER_ID = "11111111-1111-1111-1111-111111111111";
const POLICY_ID = "22222222-2222-2222-2222-222222222222";

const adminUser = {
  id: USER_ID,
  email: "boater@x.test",
  role: "user",
  status: "active",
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
  fieldValues: {},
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

describe("AdminUserDetail", () => {
  it("shows the user's insurance policies (with Expired badge) and the vessel's linked policy", async () => {
    server.use(
      http.get(`*/api/v1/admin/users/${USER_ID}`, () => HttpResponse.json(adminUser)),
      http.get(`*/api/v1/admin/users/${USER_ID}/vessels`, () => HttpResponse.json([aVessel])),
      http.get(`*/api/v1/admin/users/${USER_ID}/insurance`, () => HttpResponse.json([aPolicy])),
    );

    renderWithProviders(<AdminUserDetail />, {
      route: `/admin/users/${USER_ID}`,
      path: "/admin/users/:id",
    });

    // Insurance section renders the policy + Expired pill.
    expect(await screen.findByText("Insurance policies")).toBeInTheDocument();
    expect(screen.getByText("Ahab Fisheries LLC")).toBeInTheDocument();
    expect(screen.getByText("Nantucket Mutual · POL-42")).toBeInTheDocument();
    expect(screen.getByText("Expired")).toBeInTheDocument();

    // The vessel card shows its linked insurance insuredName.
    expect(screen.getByText("Insurance: Ahab Fisheries LLC")).toBeInTheDocument();
  });
});
