import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { ApplyPanel } from "./ApplyPanel";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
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
      http.get("*/api/v1/me/profile", () => HttpResponse.json({ fields: [], values: {} })),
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

    await user.click(screen.getByRole("button", { name: /submit application/i }));

    // Logged-in submit redirects to the application page; assert the POST body was sent.
    await waitFor(() => expect(body).toMatchObject({ vesselId: "v1" }));
  });

  it("anonymous: shows free-text vessel fields and submits without vesselId", async () => {
    let body: Record<string, unknown> | null = null;
    server.use(
      loggedOutMeHandler,
      http.get("*/api/v1/profile-fields", () => HttpResponse.json({ fields: [] })),
      http.post("*/api/v1/applications", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "a1", status: "submitted" }, { status: 200 });
      }),
    );

    const { user } = renderWithProviders(
      <ApplyPanel pick={pointPick} brand="#0ea5e9" onClose={() => {}} onVesselChange={vi.fn()} />,
    );

    // The free-text vessel fields + email are present; no vessel picker. With an empty profile
    // schema there are no required profile fields to collect (name comes from the profile schema
    // when the tenant requires it — here it doesn't).
    const emailInput = await screen.findByPlaceholderText("you@example.com");
    expect(screen.queryByLabelText(/choose a vessel/i)).not.toBeInTheDocument();

    await user.type(emailInput, "jane@example.com");
    await user.type(screen.getByPlaceholderText("Vessel name"), "Wanderer");
    await user.type(screen.getByPlaceholderText(/Vessel type/), "sailboat");
    await user.type(screen.getByPlaceholderText("Length overall (ft)"), "30");

    await user.click(screen.getByRole("button", { name: /submit application/i }));

    await screen.findByText(/Application submitted/i);
    expect(body).not.toHaveProperty("vesselId");
    expect(body).toMatchObject({ vessel: { name: "Wanderer", type: "sailboat", loaFt: 30 } });
  });

  it("logged-in: renders only the still-missing required profile field and posts it under profile", async () => {
    let body: Record<string, unknown> | null = null;
    server.use(
      http.get("*/api/v1/vessels/mine", () => HttpResponse.json(vessels)),
      // The tenant requires full_name + mailing_address; the user already has full_name.
      http.get("*/api/v1/me/profile", () =>
        HttpResponse.json({
          fields: [
            { key: "full_name", label: "Full name", type: "text", requirement: "required_to_submit", builtIn: true },
            { key: "mailing_address", label: "Mailing address", type: "address", requirement: "required_to_submit", builtIn: true },
          ],
          values: { full_name: "Test Admin" },
        }),
      ),
      http.post("*/api/v1/applications", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "a1", status: "submitted" }, { status: 200 });
      }),
    );

    const { user } = renderWithProviders(
      <ApplyPanel pick={pointPick} brand="#0ea5e9" onClose={() => {}} onVesselChange={vi.fn()} />,
    );

    // Only the missing "Mailing address" is asked (full_name already on file).
    await screen.findByText("Mailing address");
    expect(screen.queryByText("Full name")).not.toBeInTheDocument();

    await user.selectOptions(await screen.findByLabelText(/choose a vessel/i), "v1");
    await user.type(screen.getByLabelText("Street"), "1 Dock St");
    await user.type(screen.getByLabelText("City"), "Provincetown");
    await user.type(screen.getByLabelText("State"), "MA");
    await user.type(screen.getByLabelText("ZIP"), "02657");
    await user.click(screen.getByRole("button", { name: /submit application/i }));

    // Logged-in submit redirects to the application page; assert the posted profile body.
    await waitFor(() =>
      expect(body!.profile).toMatchObject({
        mailing_address: { street: "1 Dock St", city: "Provincetown", state: "MA", zip: "02657" },
      }),
    );
  });

  it("does not render a standalone phone input unless phone is a required profile field", async () => {
    server.use(
      http.get("*/api/v1/vessels/mine", () => HttpResponse.json(vessels)),
      http.get("*/api/v1/me/profile", () => HttpResponse.json({ fields: [], values: {} })),
    );

    renderWithProviders(
      <ApplyPanel pick={pointPick} brand="#0ea5e9" onClose={() => {}} onVesselChange={vi.fn()} />,
    );

    await screen.findByLabelText(/choose a vessel/i);
    expect(screen.queryByPlaceholderText("Phone number")).not.toBeInTheDocument();
  });

  it("too-shallow point: shows the blocking reason and the depth readout", async () => {
    server.use(
      loggedOutMeHandler,
      http.get("*/api/v1/profile-fields", () => HttpResponse.json({ fields: [] })),
    );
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
    // Depth shows in feet by default (1.9 m → 6.2 ft).
    expect(screen.getByText(/Shallowest in your swing: 6\.2 ft at low tide/i)).toBeInTheDocument();
  });
});
