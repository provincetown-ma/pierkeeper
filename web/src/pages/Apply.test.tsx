import { describe, it, expect, beforeEach, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { act } from "@testing-library/react";
import Apply from "./Apply";
import type { InventoryNode } from "@harbor/core";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server, loggedOutMeHandler } from "../test/server";

vi.mock("maplibre-gl", async () => (await import("../test/maplibreMock")).maplibreModule);
import { mapMock } from "../test/maplibreMock";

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

function node(p: Partial<InventoryNode> & { id: string }): InventoryNode {
  return { parentId: null, rootId: "beach", kind: "unit", name: p.id, code: "", slug: "", position: 0, active: true, traits: {}, openCount: 0, totalCount: 0, sharesLocation: false, capacity: 1, unlimited: false, heldCount: 0, ...p };
}
// An inventory permit: Town Beach → Rack 1 (Slot 1 taken, Slot 2 open) and Rack 2 (Slot 3 open).
const slots = {
  ...kayak,
  id: "t4",
  name: "Kayak slot",
  slug: "kayak",
  spatialMode: "inventory",
  fields: [],
  inventory: {
    traitDefs: [],
    nodes: [
      node({ id: "beach", kind: "group", name: "Town Beach" }),
      node({ id: "r1", parentId: "beach", kind: "group", name: "Rack 1", position: 0 }),
      node({ id: "r2", parentId: "beach", kind: "group", name: "Rack 2", position: 1 }),
      node({ id: "s1", parentId: "r1", name: "Slot 1", position: 0, status: "taken" }),
      node({ id: "s2", parentId: "r1", name: "Slot 2", position: 1, status: "open" }),
      node({ id: "s3", parentId: "r2", name: "Slot 3", status: "open" }),
    ],
  },
};

// A second inventory permit, with its own tree.
const docks = {
  ...slots,
  id: "t5",
  name: "Dock slip",
  slug: "dock-slip",
  inventory: {
    traitDefs: [],
    nodes: [node({ id: "pier", rootId: "pier", kind: "group", name: "Pier" }), node({ id: "d1", parentId: "pier", rootId: "pier", name: "Slip 1", status: "open" })],
  },
};

let posted: Record<string, unknown> | null = null;

beforeEach(() => {
  posted = null;
  mapMock.reset();
  server.use(
    http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([kayak, dock, closed, slots, docks])),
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

  it("picks a spot from the inventory tree and sends it", async () => {
    const { user } = renderWithProviders(<Apply />, {
      routes: [
        { path: "/apply", element: <Apply /> },
        { path: "/permits/:key", element: <p>Record page</p> },
      ],
      route: "/apply",
    });
    await user.click(await screen.findByRole("radio", { name: /Kayak slot/ }));
    expect(screen.getByText("Choose a spot.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit application" })).toBeDisabled();

    // The browser opens inside Town Beach; a taken slot cannot be chosen.
    await user.click(screen.getByRole("button", { name: /Rack 1 · 1 of 2 open/ }));
    const rows = screen.getAllByRole("listitem");
    const slot1 = rows.find((r) => within(r).queryByText("Slot 1"))!;
    expect(within(slot1).getByText("Taken")).toBeInTheDocument();
    expect(within(slot1).queryByRole("radio")).toBeNull();
    await user.click(screen.getByRole("radio", { name: "Slot 2" }));
    expect(screen.getByLabelText("Chosen spot")).toHaveTextContent("Town Beach › Rack 1 › Slot 2");

    await user.click(screen.getByRole("button", { name: "Submit application" }));
    expect(await screen.findByText("Record page")).toBeInTheDocument();
    expect(posted).toMatchObject({ permitTypeId: "t4", inventoryUnitId: "s2" });
  });

  it("opens with the spot from a What's available link chosen", async () => {
    renderWithProviders(<Apply />, { route: "/apply/kayak?unit=s2", path: "/apply/:slug" });
    expect(await screen.findByLabelText("Chosen spot")).toHaveTextContent("Town Beach › Rack 1 › Slot 2");
    expect(screen.getByRole("radio", { name: "Slot 2" })).toBeChecked();
    expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent("Town Beach › Rack 1");
    expect(screen.getByRole("button", { name: "Submit application" })).toBeEnabled();
  });

  it("shows the server's refusal of a spot taken a moment ago beside the spot picker", async () => {
    // After the refusal the apply read says Slot 2 is taken.
    let taken = false;
    const takenSlots = { ...slots, inventory: { ...slots.inventory, nodes: slots.inventory.nodes.map((n) => (n.id === "s2" ? { ...n, status: "taken" as const } : n)) } };
    server.use(
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([kayak, dock, closed, taken ? takenSlots : slots])),
      http.post("*/api/v1/applications", () => {
        taken = true;
        return HttpResponse.json({ message: "That spot was just taken. Choose another.", field: "inventoryUnitId" }, { status: 409 });
      }),
    );
    const { user } = renderWithProviders(<Apply />, { route: "/apply/kayak?unit=s2", path: "/apply/:slug" });
    await screen.findByLabelText("Chosen spot");
    await user.click(screen.getByRole("button", { name: "Submit application" }));
    const spot = screen.getByRole("group", { name: "Spot" });
    expect(await within(spot.parentElement!).findByRole("alert")).toHaveTextContent("That spot was just taken. Choose another.");
    expect(spot.className).toContain("ring-red-400");
    // The types are read again: Slot 2 now shows as taken, and the mark stays.
    await waitFor(() => {
      const slot2 = screen.getAllByRole("listitem").find((r) => within(r).queryByText("Slot 2"))!;
      expect(within(slot2).getByText("Taken")).toBeInTheDocument();
    });
    expect(screen.queryByRole("radio", { name: "Slot 2" })).toBeNull();
    expect(screen.getByRole("group", { name: "Spot" }).className).toContain("ring-red-400");
    expect(screen.getByText("Choose another spot.")).toBeInTheDocument();

    // Choosing another spot clears the mark.
    await user.click(screen.getByRole("button", { name: "Town Beach" }));
    await user.click(screen.getByRole("button", { name: /Rack 2/ }));
    await user.click(screen.getByRole("radio", { name: "Slot 3" }));
    expect(screen.getByRole("group", { name: "Spot" }).className).not.toContain("ring-red-400");
  });

  it("says when the spot in the link is no longer available", async () => {
    renderWithProviders(<Apply />, { route: "/apply/kayak?unit=s1", path: "/apply/:slug" });
    expect(await screen.findByText("That spot is no longer available. Choose another.")).toBeInTheDocument();
    expect(screen.queryByLabelText("Chosen spot")).toBeNull();
    expect(screen.getByText("Choose a spot.")).toBeInTheDocument();
  });

  it("says the same when the link names a spot not in the permit's tree", async () => {
    const { user } = renderWithProviders(<Apply />, { route: "/apply/kayak?unit=nope", path: "/apply/:slug" });
    expect(await screen.findByText("That spot is no longer available. Choose another.")).toBeInTheDocument();
    // Choosing a spot removes the note.
    await user.click(screen.getByRole("button", { name: /Rack 2/ }));
    await user.click(screen.getByRole("radio", { name: "Slot 3" }));
    expect(screen.queryByText("That spot is no longer available. Choose another.")).toBeNull();
  });

  it("drops the stale-link note when the person switches to another permit", async () => {
    const { user } = renderWithProviders(<Apply />, { route: "/apply/kayak?unit=s1", path: "/apply/:slug" });
    expect(await screen.findByText("That spot is no longer available. Choose another.")).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /Dock slip/ }));
    expect(await screen.findByRole("radio", { name: "Slip 1" })).toBeInTheDocument();
    expect(screen.queryByText("That spot is no longer available. Choose another.")).toBeNull();
  });

  it("renders Depth 2 frosted glass TaskShell and updates the 3-step eyebrow for inventory permits", async () => {
    const { container, user } = renderWithProviders(<Apply />, { route: "/apply", path: "/apply" });

    expect(await screen.findByRole("radio", { name: /Kayak slot/ })).toBeInTheDocument();
    expect(container.querySelector("main")).toHaveClass("tideline-surface", "tideline-type");
    expect(container.querySelector(".tideline-veil-task")).toBeInTheDocument();
    expect(container.querySelector(".tideline-glass-task")).toBeInTheDocument();
    expect(screen.getByTestId("tideline-chart-backdrop")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "← Back to harbor" })).toHaveAttribute("href", "/");
    expect(screen.getByText("Step 1 of 3 · Pick a permit")).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: /Kayak slot/ }));
    expect(screen.getByText("Step 2 of 3 · Pick a mooring or spot")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Rack 1 · 1 of 2 open/ }));
    await user.click(screen.getByRole("radio", { name: "Slot 2" }));
    expect(screen.getByText("Step 3 of 3 · Vessel and details")).toBeInTheDocument();
  });

  it("shows Step 2 of 3 for mooring permits until an existing mooring is chosen", async () => {
    const mooring = { ...kayak, id: "t6", name: "Town mooring", slug: "mooring", spatialMode: "mooring", fields: [] };
    server.use(
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([kayak, mooring])),
      http.get("*/api/v1/map", () =>
        HttpResponse.json({
          settings: {
            centerLng: -70.18,
            centerLat: 42.05,
            defaultZoom: 13,
            defaultReservedRadiusM: 12,
            ownershipVisibility: "public",
            mooringSwingAllowanceM: 5,
          },
          restrictedAreas: { type: "FeatureCollection", features: [] },
          mooringFields: { type: "FeatureCollection", features: [] },
          moorings: {
            type: "FeatureCollection",
            features: [
              {
                type: "Feature",
                geometry: { type: "Point", coordinates: [-70.18, 42.05] },
                properties: { id: "m1", label: "M-01", status: "available" },
              },
            ],
          },
        }),
      ),
    );

    const { user } = renderWithProviders(<Apply />, { route: "/apply", path: "/apply" });
    const mooringRadio = await screen.findByRole("radio", { name: /Town mooring/ });
    expect(screen.getByText("Step 1 of 3 · Pick a permit")).toBeInTheDocument();

    await user.click(mooringRadio);
    expect(screen.getByText("Step 2 of 3 · Pick a mooring or spot")).toBeInTheDocument();

    const select = await screen.findByRole("combobox", { name: "Existing mooring" });
    await user.selectOptions(select, "m1");
    expect(screen.getByText("Step 3 of 3 · Vessel and details")).toBeInTheDocument();
  });

  it("starts on Step 3 of 3 when a deep link preselects an open spot", async () => {
    renderWithProviders(<Apply />, { route: "/apply/kayak?unit=s2", path: "/apply/:slug" });
    expect(await screen.findByText("Step 3 of 3 · Vessel and details")).toBeInTheDocument();
  });

  it("surfaces standardConditions for a permit type on Apply and hides when empty", async () => {
    const kayakWithCond = { ...kayak, standardConditions: "Tie boat securely.\nLabel with name." };
    server.use(
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([kayakWithCond, dock])),
    );
    const { user } = renderWithProviders(<Apply />, { route: "/apply", path: "/apply" });
    await user.click(await screen.findByRole("radio", { name: /Kayak rack/ }));
    expect(screen.getByText("Standard conditions")).toBeInTheDocument();
    expect(screen.getByText(/Tie boat securely/)).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: /Dock space/ }));
    expect(screen.queryByText("Standard conditions")).not.toBeInTheDocument();
  });

  it("checks required boolean and document custom fields before allowing submit", async () => {
    const customPermit = {
      ...kayak,
      id: "t-req",
      name: "Safety permit",
      slug: "safety",
      fields: [
        { id: "f-agree", label: "Harbor rules", type: "boolean", requirement: "required_to_submit" },
        { id: "f-doc", label: "Insurance certificate", type: "document", requirement: "required_to_submit" },
      ],
    };
    server.use(
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([customPermit])),
      http.post("*/api/v1/documents", () => HttpResponse.json({ id: "doc-99", originalFilename: "ins.pdf" })),
      http.post("*/api/v1/documents/:id/check", () => HttpResponse.json({ status: "ok", warnings: [], suggestions: [] })),
    );
    const { user } = renderWithProviders(<Apply />, {
      routes: [
        { path: "/apply", element: <Apply /> },
        { path: "/permits/:key", element: <p>Record page</p> },
      ],
      route: "/apply",
    });

    await user.click(await screen.findByRole("radio", { name: /Safety permit/ }));
    expect(screen.getByText("Confirm Harbor rules.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit application" })).toBeDisabled();

    await user.click(screen.getByRole("checkbox", { name: /Harbor rules/ }));
    expect(screen.getByText("Upload Insurance certificate.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit application" })).toBeDisabled();

    const fileInput = screen.getByLabelText(/Insurance certificate/) as HTMLInputElement;
    await user.upload(fileInput, new File(["pdf"], "ins.pdf", { type: "application/pdf" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Submit application" })).toBeEnabled());

    await user.click(screen.getByRole("button", { name: "Submit application" }));
    expect(await screen.findByText("Record page")).toBeInTheDocument();
    expect(posted).toMatchObject({
      permitTypeId: "t-req",
      fieldValues: { "f-agree": true, "f-doc": "doc-99" },
    });
  });

  it("sends typed vesselLoaFt on new mooring preview and surfaces collision and 400 LOA errors inline", async () => {
    const mooring = { ...kayak, id: "t-moor", name: "Town mooring", slug: "mooring", spatialMode: "mooring", requiresVessel: true, fields: [] };
    const validateBodies: Array<Record<string, unknown>> = [];
    server.use(
      loggedOutMeHandler,
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([mooring])),
      http.get("*/api/v1/map", () =>
        HttpResponse.json({
          settings: { centerLng: -70.18, centerLat: 42.05, defaultZoom: 13, defaultReservedRadiusM: 12, ownershipVisibility: "public", mooringSwingAllowanceM: 5 },
          restrictedAreas: { type: "FeatureCollection", features: [] },
          mooringFields: { type: "FeatureCollection", features: [] },
          moorings: { type: "FeatureCollection", features: [] },
        }),
      ),
      http.post("*/api/v1/moorings/validate", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        validateBodies.push(body);
        if (typeof body.vesselLoaFt === "number" && body.vesselLoaFt > 1000) {
          return HttpResponse.json({ message: "Vessel length must be greater than 0 and at most 1000 ft.", field: "vesselLoaFt" }, { status: 400 });
        }
        return HttpResponse.json({
          valid: false,
          reasons: ["too_close_to_mooring"],
          message: "That location is not allowed: too close to another mooring.",
          field: "point",
          radiusM: 17.2,
        });
      }),
    );

    const { user } = renderWithProviders(<Apply />, { route: "/apply", path: "/apply" });
    await user.click(await screen.findByRole("radio", { name: /Town mooring/ }));
    await user.click(screen.getByRole("radio", { name: "New location" }));
    await user.type(screen.getByLabelText("Length (ft)"), "40");

    await waitFor(() => expect(mapMock.maps.length).toBeGreaterThan(0));
    act(() => {
      mapMock.last().fire("click", { lngLat: { lng: -70.18, lat: 42.05 }, point: { x: 10, y: 10 } });
    });

    await waitFor(() => expect(validateBodies.some((b) => b.vesselLoaFt === 40)).toBe(true));
    expect(await screen.findByRole("status", { name: "Placement" })).toHaveTextContent(
      "That location is not allowed: too close to another mooring.",
    );

    const loaInput = screen.getByLabelText("Length (ft)");
    await user.clear(loaInput);
    await user.type(loaInput, "1500");
    expect(await screen.findByRole("alert")).toHaveTextContent("at most 1000 ft");
    expect(loaInput.className).toContain("border-red-500");
  });

  it("highlights custom, profile, vessel, mooring, and point inputs inline from server 400 and 422 errors without generic fallbacks", async () => {
    const mooring = {
      ...kayak,
      id: "t-moor",
      name: "Town mooring",
      slug: "mooring",
      spatialMode: "mooring",
      requiresVessel: true,
      fields: [{ id: "f-note", label: "Boat registration", type: "text", requirement: "required_to_submit" }],
    };
    let mode: "custom" | "profile" | "vessel" | "mooring" | "point" = "custom";
    server.use(
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([mooring])),
      http.get("*/api/v1/map", () =>
        HttpResponse.json({
          settings: { centerLng: -70.18, centerLat: 42.05, defaultZoom: 13, defaultReservedRadiusM: 12, ownershipVisibility: "public", mooringSwingAllowanceM: 5 },
          restrictedAreas: { type: "FeatureCollection", features: [] },
          mooringFields: { type: "FeatureCollection", features: [] },
          moorings: {
            type: "FeatureCollection",
            features: [{ type: "Feature", geometry: { type: "Point", coordinates: [-70.18, 42.05] }, properties: { id: "m1", label: "M-01", status: "available" } }],
          },
        }),
      ),
      http.get("*/api/v1/vessels/mine", () =>
        HttpResponse.json([{ id: "v1", vesselTypeId: "vt", typeName: "Sailboat", name: "Sea Breeze", lengthFt: 28, commercial: false, fieldValues: {} }]),
      ),
      http.get("*/api/v1/me/profile", () =>
        HttpResponse.json({
          fields: [{ key: "phone", label: "Phone", type: "text", requirement: "required_to_submit", builtIn: true }],
          values: {},
        }),
      ),
      http.post("*/api/v1/moorings/validate", () => HttpResponse.json({ valid: true, reasons: [] })),
      http.post("*/api/v1/applications", () => {
        if (mode === "custom") return HttpResponse.json({ message: "Boat registration must not be blank.", field: "custom.f-note" }, { status: 400 });
        if (mode === "profile") return HttpResponse.json({ message: "Enter a 10-digit phone number, for example 508-555-0142.", field: "profile.phone" }, { status: 400 });
        if (mode === "vessel") return HttpResponse.json({ message: "Choose one of your saved vessels.", field: "vesselId" }, { status: 400 });
        if (mode === "mooring") return HttpResponse.json({ message: "That mooring is no longer available. Choose another.", field: "mooringId" }, { status: 409 });
        return HttpResponse.json({ valid: false, reasons: ["outside_mooring_field"], message: "That location is not allowed: outside the mooring fields.", field: "point" }, { status: 422 });
      }),
    );

    const { user } = renderWithProviders(<Apply />, { route: "/apply", path: "/apply" });
    await user.click(await screen.findByRole("radio", { name: /Town mooring/ }));
    await user.selectOptions(await screen.findByRole("combobox", { name: "Existing mooring" }), "m1");
    await user.type(screen.getByLabelText(/Boat registration/), "MA-1");
    await user.type(screen.getByLabelText(/Phone/), "508-555-0142");

    // 1. custom.* error highlights custom field inline.
    mode = "custom";
    await user.click(screen.getByRole("button", { name: "Submit application" }));
    expect(await screen.findAllByText("Boat registration must not be blank.")).not.toHaveLength(0);
    expect(screen.getByLabelText(/Boat registration/).className).toContain("border-red-400");
    expect(screen.queryByText(/Something went wrong|Couldn't send/)).not.toBeInTheDocument();

    // 2. profile.* error highlights profile input inline.
    mode = "profile";
    await user.type(screen.getByLabelText(/Boat registration/), "2");
    await user.click(screen.getByRole("button", { name: "Submit application" }));
    expect(await screen.findAllByText("Enter a 10-digit phone number, for example 508-555-0142.")).not.toHaveLength(0);
    expect(screen.getByLabelText(/Phone/).className).toContain("border-red-400");

    // 3. vesselId error highlights VesselPicker inline.
    mode = "vessel";
    await user.click(screen.getByRole("button", { name: "Submit application" }));
    expect(await screen.findAllByText("Choose one of your saved vessels.")).not.toHaveLength(0);
    expect(screen.getByRole("combobox", { name: /Boat/ }).className).toContain("border-red-400");

    // 4. mooringId error highlights Existing mooring select inline.
    mode = "mooring";
    await user.click(screen.getByRole("button", { name: "Submit application" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That mooring is no longer available. Choose another.");
    expect(screen.getByRole("combobox", { name: "Existing mooring" }).className).toContain("border-red-500");

    // 5. 422 placement error highlights point map container and shows readable message.
    mode = "point";
    await user.click(screen.getByRole("radio", { name: "New location" }));
    await waitFor(() => expect(mapMock.maps.length).toBeGreaterThan(0));
    act(() => {
      mapMock.last().fire("click", { lngLat: { lng: -70.18, lat: 42.05 }, point: { x: 10, y: 10 } });
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Submit application" })).toBeEnabled());
    await user.click(screen.getByRole("button", { name: "Submit application" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That location is not allowed: outside the mooring fields.");
    expect(screen.queryByText(/Something went wrong|Couldn't send/)).not.toBeInTheDocument();
  });
});
