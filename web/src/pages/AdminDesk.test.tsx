import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import AdminDesk from "./AdminDesk";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

const SAMPLE_ITEMS = [
  {
    kind: "review",
    title: "Review the Mooring application from Pat Boater",
    detail: "Application 2026-0041",
    href: "/admin/permits/2026-0041",
    at: "2026-12-09T14:00:00Z",
    history: [{ at: "2026-12-09T14:00:00Z", summary: "Application 2026-0041 submitted by Pat Boater" }],
  },
  {
    kind: "vessel_message",
    title: "New message from Sam Skipper",
    detail: "About Sea Breeze",
    href: "/admin/vessels/v-1",
    at: "2026-12-09T15:00:00Z",
    history: [{ at: "2026-12-09T15:00:00Z", summary: "Unread message about Sea Breeze" }],
  },
  {
    kind: "paton_alert",
    title: "Inspect PATON alert: Channel Buoy 4",
    detail: "Channel Buoy 4 (LLNR-404)",
    href: "/console/patons/p-1",
    at: "2026-12-09T16:00:00Z",
    history: [{ at: "2026-12-09T16:00:00Z", summary: "Latest check: Off station — Drifted east" }],
  },
  {
    kind: "invoice_overdue",
    title: "Follow up on overdue invoice INV-2026-0009 ($40.00)",
    detail: "Pat Boater · $40.00 due",
    href: "/console/invoices/inv-1",
    at: "2026-11-01T12:00:00Z",
    history: [{ at: "2026-11-01T12:00:00Z", summary: "Issued Nov 1, 2026 · $40.00 unpaid" }],
  },
];

describe("AdminDesk", () => {
  it("shows Needs you count, all four categories with inline history, filters, and returns to live chart", async () => {
    server.use(
      http.get("*/api/v1/admin/action-items", () =>
        HttpResponse.json({ items: SAMPLE_ITEMS, count: 4 }),
      ),
    );
    const { user } = renderWithProviders(<></>, {
      route: "/console/desk",
      routes: [
        { path: "/console/desk", element: <AdminDesk /> },
        { path: "/", element: <div>LIVE CHART</div> },
      ],
    });

    expect(await screen.findByRole("heading", { name: "Needs you · 4" })).toBeInTheDocument();
    expect(screen.getByText("Application 2026-0041 submitted by Pat Boater")).toBeInTheDocument();
    expect(screen.getByText("Latest check: Off station — Drifted east")).toBeInTheDocument();
    expect(screen.getByText("Issued Nov 1, 2026 · $40.00 unpaid")).toBeInTheDocument();

    // Normalized /admin/ href -> /console/
    const openLinks = screen.getAllByRole("link", { name: "Open →" });
    expect(openLinks[0]).toHaveAttribute("href", "/console/permits/2026-0041");

    // Category filter chip narrows the list
    await user.click(screen.getByRole("button", { name: /PATON alerts · 1/i }));
    expect(screen.getByText("Inspect PATON alert: Channel Buoy 4")).toBeInTheDocument();
    expect(screen.queryByText("Review the Mooring application from Pat Boater")).toBeNull();

    // One-click return to live chart
    await user.click(screen.getByRole("button", { name: "Return to live chart" }));
    await waitFor(() => expect(screen.getByText("LIVE CHART")).toBeInTheDocument());
  });

  it("renders empty state and recovers from API error with Retry", async () => {
    let fail = true;
    server.use(
      http.get("*/api/v1/admin/action-items", () => {
        if (fail) {
          fail = false;
          return new HttpResponse(null, { status: 500 });
        }
        return HttpResponse.json({ items: [], count: 0 });
      }),
    );
    const { user } = renderWithProviders(<></>, {
      route: "/console/desk",
      routes: [{ path: "/console/desk", element: <AdminDesk /> }],
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(/Could not load your action items/i);
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Nothing needs you right now.")).toBeInTheDocument();
  });
});
