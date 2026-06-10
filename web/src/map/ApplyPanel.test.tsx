import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { ApplyPanel } from "./ApplyPanel";
import { renderWithProviders, screen } from "../test/renderWithProviders";
import { server, loggedOutMeHandler } from "../test/server";

// A point pick (inside a mooring field, valid). The panel previews a "point" application;
// for a logged-in boater it offers a vessel picker, for an anonymous one the free-text fields.
const pointPick = { kind: "point" as const, lng: -70.18, lat: 41.05, valid: true };

const vessels = [
  { id: "v1", name: "Sea Otter", lengthFt: 40, typeName: "Sailboat", vesselTypeId: "t1", commercial: false, fieldValues: {} },
  { id: "v2", name: "Dinghy", lengthFt: 12, typeName: "Dinghy/Tender", vesselTypeId: "t2", commercial: false, fieldValues: {} },
];

describe("ApplyPanel", () => {
  it("logged-in: picks a vessel and submits with vesselId", async () => {
    let body: Record<string, unknown> | null = null;
    server.use(
      http.get("*/api/v1/vessels/mine", () => HttpResponse.json(vessels)),
      http.post("*/api/v1/applications", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "a1", status: "submitted" }, { status: 200 });
      }),
    );
    const onVesselChange = vi.fn();

    const { user } = renderWithProviders(
      <ApplyPanel pick={pointPick} brand="#0ea5e9" onClose={() => {}} onVesselChange={onVesselChange} />,
    );

    // Wait for the vessel picker to populate, then select the first vessel.
    const select = await screen.findByLabelText(/vessel/i);
    expect(screen.getByRole("option", { name: "Sea Otter (40 ft)" })).toBeInTheDocument();
    await user.selectOptions(select, "v1");
    expect(onVesselChange).toHaveBeenCalledWith("v1", 40);

    await user.type(screen.getByPlaceholderText("Phone number"), "555-1234");
    await user.click(screen.getByRole("button", { name: /submit application/i }));

    await screen.findByText(/Application submitted/i);
    expect(body).toMatchObject({ vesselId: "v1" });
  });

  it("anonymous: shows free-text vessel fields and submits without vesselId", async () => {
    let body: Record<string, unknown> | null = null;
    server.use(
      loggedOutMeHandler,
      http.post("*/api/v1/applications", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "a1", status: "submitted" }, { status: 200 });
      }),
    );

    const { user } = renderWithProviders(
      <ApplyPanel pick={pointPick} brand="#0ea5e9" onClose={() => {}} onVesselChange={vi.fn()} />,
    );

    // The free-text vessel fields + email are present; no vessel picker.
    const fullName = await screen.findByPlaceholderText("Full name");
    expect(screen.queryByLabelText(/choose a vessel/i)).not.toBeInTheDocument();

    await user.type(fullName, "Jane Boater");
    await user.type(screen.getByPlaceholderText("you@example.com"), "jane@example.com");
    await user.type(screen.getByPlaceholderText("Phone number"), "555-1234");
    await user.type(screen.getByPlaceholderText("Vessel name"), "Wanderer");
    await user.type(screen.getByPlaceholderText(/Vessel type/), "sailboat");
    await user.type(screen.getByPlaceholderText("Length overall (ft)"), "30");

    await user.click(screen.getByRole("button", { name: /submit application/i }));

    await screen.findByText(/Application submitted/i);
    expect(body).not.toHaveProperty("vesselId");
    expect(body).toMatchObject({ vessel: { name: "Wanderer", type: "sailboat", loaFt: 30 } });
  });

  it("too-shallow point: shows the blocking reason and the depth readout", async () => {
    server.use(loggedOutMeHandler);
    const shallowPick = {
      kind: "point" as const,
      lng: -70.18,
      lat: 41.05,
      valid: false,
      reasons: ["too_shallow"],
      minDepthM: 1.9,
    };

    renderWithProviders(
      <ApplyPanel pick={shallowPick} brand="#0ea5e9" onClose={() => {}} onVesselChange={vi.fn()} />,
    );

    await screen.findByText(/Too shallow for your boat's draft/i);
    expect(screen.getByText(/Shallowest in your swing: 1\.9 m at low tide/i)).toBeInTheDocument();
  });
});
