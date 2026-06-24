import { describe, it, expect, vi, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";
import { PermitsRegistry } from "./AdminPermits";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

// Four permits spanning statuses/years/holders/numbers: one conditional, one granted
// from an application (carries applicationId).
const permits = [
  {
    id: "p1",
    permitTypeId: "t1",
    permitTypeName: "Mooring permit",
    permitNumber: "MOOR-1",
    status: "active",
    periodStart: "2026-04-01",
    periodEnd: "2026-10-01",
    fieldValues: {},
    spotLabel: null,
    mooringId: null,
    conditional: false,
    holderUserId: "u1",
    holderEmail: "jane@x.test",
    holderName: "Jane Doe",
    applicationId: "a1",
  },
  {
    id: "p2",
    permitTypeId: "t2",
    permitTypeName: "Kayak rack",
    permitNumber: "KAYAK-7",
    status: "active",
    periodStart: "2025-05-01",
    periodEnd: "2025-09-01",
    fieldValues: {},
    spotLabel: "Slot 3",
    mooringId: null,
    conditional: true,
    holderUserId: "u2",
    holderEmail: "sam@x.test",
    holderName: null,
    applicationId: null,
  },
  {
    id: "p3",
    permitTypeId: "t1",
    permitTypeName: "Mooring permit",
    permitNumber: "MOOR-9",
    status: "revoked",
    periodStart: "2024-04-01",
    periodEnd: "2024-10-01",
    fieldValues: {},
    spotLabel: null,
    mooringId: null,
    conditional: false,
    holderUserId: "u3",
    holderEmail: "pat@x.test",
    holderName: "Pat Smith",
    applicationId: null,
  },
  // p4: a boater-accepted grant pending the HM's number (empty permitNumber, active).
  {
    id: "p4",
    permitTypeId: "t2",
    permitTypeName: "Kayak rack",
    permitNumber: "",
    status: "active",
    periodStart: "2026-05-01",
    periodEnd: "2026-09-01",
    fieldValues: {},
    spotLabel: "Slot 9",
    mooringId: null,
    conditional: false,
    holderUserId: "u4",
    holderEmail: "lee@x.test",
    holderName: "Lee Waitlist",
    applicationId: "a4",
  },
];

function mockList() {
  server.use(http.get("*/api/v1/admin/permits", () => HttpResponse.json(permits)));
}

describe("AdminPermits", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("lists every permit; links holder to the user page and shows View application", async () => {
    mockList();
    renderWithProviders(<PermitsRegistry />, { route: "/admin/permits", path: "/admin/permits" });

    expect(await screen.findByText("MOOR-1")).toBeInTheDocument();
    expect(screen.getByText("KAYAK-7")).toBeInTheDocument();
    expect(screen.getByText("MOOR-9")).toBeInTheDocument();

    // Holder links to /admin/users/{id}.
    const holderLink = screen.getByRole("link", { name: "Jane Doe" });
    expect(holderLink).toHaveAttribute("href", "/admin/users/u1");

    // View application links for the permits that carry an applicationId (p1 → a1, p4 → a4).
    const appLinks = screen.getAllByRole("link", { name: /View application/i });
    expect(appLinks).toHaveLength(2);
    expect(appLinks.map((l) => l.getAttribute("href"))).toEqual(
      expect.arrayContaining(["/admin/applications/a1", "/admin/applications/a4"]),
    );
  });

  it("search filters by permit number and by person name (case-insensitive)", async () => {
    mockList();
    const user = userEvent.setup();
    renderWithProviders(<PermitsRegistry />, { route: "/admin/permits", path: "/admin/permits" });
    await screen.findByText("MOOR-1");

    const search = screen.getByLabelText("Search permits");

    await user.type(search, "kayak-7");
    await waitFor(() => expect(screen.queryByText("MOOR-1")).not.toBeInTheDocument());
    expect(screen.getByText("KAYAK-7")).toBeInTheDocument();

    await user.clear(search);
    await user.type(search, "pat smith");
    await waitFor(() => expect(screen.getByText("MOOR-9")).toBeInTheDocument());
    expect(screen.queryByText("KAYAK-7")).not.toBeInTheDocument();
  });

  it("Status filter narrows to active and to conditional", async () => {
    mockList();
    const user = userEvent.setup();
    renderWithProviders(<PermitsRegistry />, { route: "/admin/permits", path: "/admin/permits" });
    await screen.findByText("MOOR-1");

    // Active → the two active permits, not the revoked one.
    await user.click(screen.getByRole("button", { name: "active" }));
    await waitFor(() => expect(screen.queryByText("MOOR-9")).not.toBeInTheDocument());
    expect(screen.getByText("MOOR-1")).toBeInTheDocument();
    expect(screen.getByText("KAYAK-7")).toBeInTheDocument();

    // Conditional → only the conditional permit (KAYAK-7).
    await user.click(screen.getByRole("button", { name: "conditional" }));
    await waitFor(() => expect(screen.queryByText("MOOR-1")).not.toBeInTheDocument());
    expect(screen.getByText("KAYAK-7")).toBeInTheDocument();
  });

  it("Year filter narrows to permits in that year", async () => {
    mockList();
    const user = userEvent.setup();
    renderWithProviders(<PermitsRegistry />, { route: "/admin/permits", path: "/admin/permits" });
    await screen.findByText("MOOR-1");

    await user.selectOptions(screen.getByLabelText("Filter by year"), "2024");
    await waitFor(() => expect(screen.queryByText("MOOR-1")).not.toBeInTheDocument());
    expect(screen.getByText("MOOR-9")).toBeInTheDocument();
    expect(screen.queryByText("KAYAK-7")).not.toBeInTheDocument();
  });

  it("revoke confirms then POSTs to the revoke endpoint", async () => {
    mockList();
    let revoked = "";
    server.use(
      http.post("*/api/v1/admin/permits/:id/revoke", ({ params }) => {
        revoked = params.id as string;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    renderWithProviders(<PermitsRegistry />, { route: "/admin/permits", path: "/admin/permits" });
    await screen.findByText("MOOR-1");

    // Active permits have a Revoke button; click the first.
    const revokeButtons = screen.getAllByRole("button", { name: "Revoke" });
    await user.click(revokeButtons[0]);

    await waitFor(() => expect(revoked).toBe("p1"));
  });

  it("shows a Pending # badge and an Assign # control that POSTs assign-number", async () => {
    let assigned: { id: string; permitNumber: string } | null = null;
    server.use(
      http.get("*/api/v1/admin/permits", () => HttpResponse.json(permits)),
      http.post("*/api/v1/admin/permits/:id/assign-number", async ({ params, request }) => {
        const body = (await request.json()) as { permitNumber: string };
        assigned = { id: params.id as string, permitNumber: body.permitNumber };
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const user = userEvent.setup();
    renderWithProviders(<PermitsRegistry />, { route: "/admin/permits", path: "/admin/permits" });
    await screen.findByText("MOOR-1");

    // The numberless permit shows the Pending # badge (and never a "Permit " label).
    expect(screen.getByText("Pending #")).toBeInTheDocument();

    // Fill the inline Assign # input for the pending permit and submit.
    const input = screen.getByLabelText(/Assign permit number for Kayak rack/i);
    await user.type(input, "KAYAK-99");
    await user.click(screen.getByRole("button", { name: "Assign #" }));

    await waitFor(() => expect(assigned).toEqual({ id: "p4", permitNumber: "KAYAK-99" }));
  });
});
