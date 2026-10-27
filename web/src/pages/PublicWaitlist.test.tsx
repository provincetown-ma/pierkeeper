import { describe, it, expect, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import PublicWaitlist from "./PublicWaitlist";
import { renderWithProviders, screen } from "../test/renderWithProviders";
import { server, loggedOutMeHandler } from "../test/server";

beforeEach(() => server.use(loggedOutMeHandler,
  http.get("*/api/v1/public/waitlists", () => HttpResponse.json([{ id: "type-a", name: "Mooring", waitlistMode: "always" }])),
));
describe("Public waitlist", () => {
  it("shows the selected public fields and explicit units without signing in", async () => {
    server.use(http.get("*/api/v1/public/waitlist", ({ request }) => {
      expect(new URL(request.url).searchParams.get("permitTypeId")).toBe("type-a");
      return HttpResponse.json([{ position: 3, firstName: "Ada", lastName: "Mariner", town: "Example Town", vesselLengthFt: 28, vesselDraftFt: 4, vesselWeightLb: 9000, waitlistedAt: "2026-01-02T03:04:05Z", deferrals: 0 }]);
    }));
    renderWithProviders(<PublicWaitlist />);
    expect(await screen.findByText("Ada")).toBeInTheDocument();
    for (const label of ["Last name", "Town of residence", "Vessel length (ft)", "Vessel draft (ft)", "Vessel weight (lb)", "Waitlist entry (UTC)", "Deferrals", "Position 3"]) expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.getByText(/Jan 2, 2026/)).toHaveAttribute("dateTime", "2026-01-02T03:04:05Z");
    expect(screen.queryByText("Vessel name")).not.toBeInTheDocument();
  });
  it("distinguishes disabled publication from an empty list", async () => {
    server.use(http.get("*/api/v1/public/waitlist", () => new HttpResponse(null, { status: 404 })));
    renderWithProviders(<PublicWaitlist />);
    expect(await screen.findByText("Public waitlist information is not available.")).toBeInTheDocument();
    expect(screen.queryByText("No published entries.")).not.toBeInTheDocument();
  });
  it("shows missing historical values without inventing zero", async () => {
    server.use(http.get("*/api/v1/public/waitlist", () => HttpResponse.json([{ position: 1, firstName: null, lastName: null, town: null, vesselLengthFt: null, vesselDraftFt: null, vesselWeightLb: null, waitlistedAt: null, deferrals: null }])));
    renderWithProviders(<PublicWaitlist />);
    expect(await screen.findAllByText("Not published")).toHaveLength(8);
  });
  it("shows a load failure", async () => {
    server.use(http.get("*/api/v1/public/waitlist", () => new HttpResponse(null, { status: 500 })));
    renderWithProviders(<PublicWaitlist />);
    expect(await screen.findByRole("alert")).toHaveTextContent("could not be loaded");
  });
});
