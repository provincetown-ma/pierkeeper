import { describe, it, expect, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import Apply from "./Apply";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server, loggedOutMeHandler } from "../test/server";

// The person's apply page is the shared quick form (PermitChoice + who you are + the fee).
const kayak = {
  id: "t1",
  name: "Kayak rack",
  slug: "kayak-rack",
  description: "Seasonal kayak storage.",
  priceCents: 5000,
  billingPeriod: "seasonal",
  spatialMode: "none",
  waitlistMode: "none",
  capacityMode: "unlimited",
  soldOut: false,
  state: "open",
  requiresVessel: false,
  pricingMode: "flat",
  fields: [
    { id: "f1", label: "Rack side", type: "text", requirement: "required_to_submit" },
    { id: "hm1", label: "Sticker color", type: "select", requirement: "required_to_submit", options: ["red"], hmAssigned: true },
  ],
  inventory: null,
};
const dock = { ...kayak, id: "t2", name: "Dock space", slug: "dock-space", state: "waitlist", fields: [] };
const closed = { ...kayak, id: "t3", name: "Dinghy dock", slug: "dinghy-dock", state: "closed", soldOut: true, fields: [] };

let posted: Record<string, unknown> | null = null;

beforeEach(() => {
  posted = null;
  server.use(
    http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([kayak, dock, closed])),
    http.get("*/api/v1/map", () => new HttpResponse(null, { status: 500 })),
    http.get("*/api/v1/vessel-types", () => HttpResponse.json([])),
    http.get("*/api/v1/me/profile", () => HttpResponse.json({ fields: [], values: {} })),
    http.get("*/api/v1/profile-fields", () => HttpResponse.json({ fields: [], builtInFields: [] })),
    http.get("*/api/v1/apply/permit-types/:id/quote", () => HttpResponse.json({ feeCents: 5000 })),
    http.post("*/api/v1/applications", async ({ request }) => {
      posted = (await request.json()) as Record<string, unknown>;
      return HttpResponse.json({ id: "app-1", status: posted.permitTypeId === "t2" ? "waitlisted" : "submitted" }, { status: 201 });
    }),
  );
});

describe("Apply", () => {
  it("sends a signed-in person's application and opens its record", async () => {
    const { user } = renderWithProviders(<Apply />, {
      routes: [
        { path: "/apply", element: <Apply /> },
        { path: "/permits/:key", element: <p>Record page</p> },
      ],
      route: "/apply",
    });
    await user.click(await screen.findByRole("radio", { name: /Kayak rack/ }));
    // A required answer is missing, so the form says what and cannot be sent.
    expect(screen.getByText("Fill in Rack side.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit application" })).toBeDisabled();
    // The harbormaster's field is a note, not an input.
    expect(screen.getByText("Sticker color: assigned by the harbormaster")).toBeInTheDocument();
    expect(await screen.findByText("$50.00")).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Rack side/), "Left");
    await user.click(screen.getByRole("button", { name: "Submit application" }));
    expect(await screen.findByText("Record page")).toBeInTheDocument();
    expect(posted).toMatchObject({ permitTypeId: "t1", fieldValues: { f1: "Left" } });
    expect(posted).not.toHaveProperty("applicant");
  });

  it("opens with the deep-linked permit chosen, and marks full and sold-out permits", async () => {
    renderWithProviders(<Apply />, { route: "/apply/dock-space", path: "/apply/:slug" });
    expect(await screen.findByRole("radio", { name: /Dock space/ })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText(/You'll join the waitlist/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Join the waitlist" })).toBeEnabled();
    expect(screen.getByRole("radio", { name: /Dinghy dock/ })).toBeDisabled();
  });

  it("says when a deep link names no available permit", async () => {
    renderWithProviders(<Apply />, { route: "/apply/nope", path: "/apply/:slug" });
    expect(await screen.findByText(/That permit isn't available/)).toBeInTheDocument();
  });

  it("asks a visitor for an email and confirms in place", async () => {
    server.use(loggedOutMeHandler);
    const { user } = renderWithProviders(<Apply />, { route: "/apply/dock-space", path: "/apply/:slug" });
    await screen.findByRole("radio", { name: /Dock space/, checked: true });
    await user.click(screen.getByRole("button", { name: "Join the waitlist" }));
    expect(await screen.findByText("Email is required.")).toBeInTheDocument();
    expect(posted).toBeNull();

    await user.type(screen.getByLabelText(/Email/), "sam@example.com");
    await user.click(screen.getByRole("button", { name: "Join the waitlist" }));
    const done = await screen.findByRole("status", { name: "Application sent" });
    expect(done).toHaveTextContent("You're on the waitlist.");
    await waitFor(() => expect(posted).toMatchObject({ permitTypeId: "t2", applicant: { email: "sam@example.com" } }));
  });
});
