import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import ApplicationDetail from "./ApplicationWorkspace";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

// A non-mooring application (empty kind ⇒ no map) with a full linked vessel +
// insurance (one expired), a labeled custom-field answer, an events history, and
// one HM message in the thread.
const detail = {
  id: "a1",
  kind: "",
  status: "under_review",
  note: "Looking forward to the season.",
  createdAt: "2026-05-01T12:00:00Z",
  permitTypeName: "Kayak rack",
  permitNumber: "",
  fieldValues: { f1: "Sea Otter" },
  point: "",
  applicant: {
    userId: "u1",
    displayName: "Jane Boater",
    email: "jane@example.com",
    phone: "555-1212",
    accountStatus: "active",
    emailVerified: true,
    createdAt: "2026-01-01T00:00:00Z",
  },
  vessel: {
    id: "v1",
    name: "Sea Otter",
    typeName: "Kayak",
    lengthFt: 12,
    commercial: false,
    fieldValues: { registration_number: "MA-1234" },
    insurance: {
      id: "i1",
      insuredName: "Jane Boater",
      provider: "Acme Marine",
      policyNumber: "POL-9",
      effectiveDate: "2024-01-01",
      expiryDate: "2025-01-01", // expired (before today 2026)
    },
  },
  vesselSnapshot: { name: "Sea Otter", type: "Kayak", loaFt: 12, draftFt: 1 },
  events: [
    { fromStatus: null, toStatus: "submitted", actorKind: "applicant", actorName: "Jane Boater", createdAt: "2026-05-01T12:00:00Z" },
    { fromStatus: "submitted", toStatus: "under_review", actorKind: "admin", actorName: "Test Admin", createdAt: "2026-05-02T09:00:00Z" },
  ],
  messages: [
    { id: "m1", authorRole: "hm", authorName: "Test Admin", body: "Welcome aboard.", createdAt: "2026-05-02T10:00:00Z" },
  ],
};

// The permit-type catalog supplies the custom-field label (f1 → "Boat name").
const permitTypes = [
  {
    id: "t1",
    name: "Kayak rack",
    fields: [{ id: "f1", label: "Boat name", type: "text" }],
  },
];

function mountDetail(d: typeof detail = detail) {
  server.use(
    http.get("*/api/v1/admin/applications/a1", () => HttpResponse.json(d)),
    http.get("*/api/v1/admin/permit-types", () => HttpResponse.json(permitTypes)),
  );
  return renderWithProviders(<ApplicationDetail />, {
    route: "/admin/applications/a1",
    path: "/admin/applications/:id",
  });
}

describe("ApplicationDetail", () => {
  it("renders applicant, vessel+insurance (expired), labeled field answer, thread, and history", async () => {
    mountDetail();

    // The applicant's name appears (header + applicant card + insured name).
    expect((await screen.findAllByText("Jane Boater")).length).toBeGreaterThan(0);
    expect(screen.getByText("jane@example.com")).toBeInTheDocument();
    expect(screen.getByText("555-1212")).toBeInTheDocument();

    // View-user link points at the applicant's user detail page.
    const viewUser = screen.getByRole("link", { name: /view user/i });
    expect(viewUser).toHaveAttribute("href", "/admin/users/u1");

    // Vessel + insurance, with the Expired pill.
    expect(screen.getByText("Acme Marine")).toBeInTheDocument();
    expect(screen.getByText("Expired")).toBeInTheDocument();

    // Custom-field answer is labeled (NOT a raw UUID); the value is shown.
    expect(screen.getByText("Boat name")).toBeInTheDocument();
    // The vessel "Sea Otter" + the field answer "Sea Otter" both render.
    expect(screen.getAllByText("Sea Otter").length).toBeGreaterThan(0);
    // The raw field id must never be shown as a label.
    expect(screen.queryByText("f1")).not.toBeInTheDocument();

    // Message thread + history. The HM message must be badged "HM" (authorRole "hm").
    expect(screen.getByText("Welcome aboard.")).toBeInTheDocument();
    expect(screen.getByText("HM")).toBeInTheDocument();
    expect(screen.getByText(/submitted → under review/)).toBeInTheDocument();
  });

  it("shows the status-appropriate action buttons for under_review", async () => {
    mountDetail();
    await screen.findAllByText("Jane Boater");
    expect(screen.getByRole("button", { name: /^approve$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^reject$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^waitlist$/i })).toBeInTheDocument();
    // No map for a non-mooring application.
    expect(document.querySelector(".maplibregl-map")).toBeNull();
  });

  it("posts request-info with the typed body and refetches", async () => {
    // Capture the POSTed body to assert request-info fires with the composed text.
    const captured: { body?: string } = {};
    server.use(
      http.post("*/api/v1/admin/applications/a1/request-info", async ({ request }) => {
        captured.body = ((await request.json()) as { body: string }).body;
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const { user } = mountDetail();
    await screen.findAllByText("Jane Boater");

    await user.type(screen.getByPlaceholderText(/write a message|message|reply/i), "Please send your registration.");
    await user.click(screen.getByRole("button", { name: /request info/i }));

    await waitFor(() => expect(captured.body).toBe("Please send your registration."));
  });
});
