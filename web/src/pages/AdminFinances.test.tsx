import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import AdminFinances from "./AdminFinances";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

const statusNotConnected = { configured: true, connected: false, chargesEnabled: false, detailsSubmitted: false };
const statusReady = { configured: true, connected: true, chargesEnabled: true, detailsSubmitted: true };
const defaultSettings = {
  convenienceFeeMode: "absorb",
  convenienceFeePercentBp: 290,
  convenienceFeeFixedCents: 30,
  convenienceFeeGlCodeId: null,
  convenienceFeeGlCode: null,
};

const glList = [
  { id: "gl-1", code: "4000-MOORING", description: "Mooring fees", active: true },
  { id: "gl-2", code: "4200-KAYAK", description: "", active: true },
];

function useHandlers(overrides: {
  status?: object;
  settings?: object;
  codes?: object[];
  onConnect?: () => void;
  onGLPost?: (body: { code: string; description?: string }) => void;
  onGLPut?: (id: string, body: Record<string, unknown>) => void;
  onSettingsPut?: (body: Record<string, unknown>) => void;
}) {
  server.use(
    http.get("*/api/v1/admin/finance/status", () => HttpResponse.json(overrides.status ?? statusNotConnected)),
    http.get("*/api/v1/admin/finance-settings", () => HttpResponse.json(overrides.settings ?? defaultSettings)),
    http.get("*/api/v1/admin/gl-codes", () => HttpResponse.json(overrides.codes ?? glList)),
    http.post("*/api/v1/admin/finance/connect", () => {
      overrides.onConnect?.();
      return HttpResponse.json({ url: "https://connect.stripe.example/onboard/acct_1" });
    }),
    http.post("*/api/v1/admin/gl-codes", async ({ request }) => {
      const body = (await request.json()) as { code: string; description?: string };
      overrides.onGLPost?.(body);
      return HttpResponse.json({ id: "gl-new", code: body.code, description: body.description ?? "", active: true });
    }),
    http.put("*/api/v1/admin/gl-codes/:id", async ({ params, request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      overrides.onGLPut?.(params.id as string, body);
      const base = glList.find((g) => g.id === params.id) ?? glList[0];
      return HttpResponse.json({ ...base, ...body });
    }),
    http.put("*/api/v1/admin/finance-settings", async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      overrides.onSettingsPut?.(body);
      return HttpResponse.json({ ...defaultSettings, ...body, convenienceFeeGlCode: "4300-CCFEE" });
    }),
  );
}

describe("AdminFinances", () => {
  it("renders the three sections with a Connect button when not yet connected", async () => {
    useHandlers({});
    renderWithProviders(<AdminFinances />, { route: "/admin/finances" });

    expect(await screen.findByRole("heading", { name: /online payments/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /gl codes/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /convenience fee/i })).toBeInTheDocument();

    // Registry rows render.
    expect(await screen.findByDisplayValue("Mooring fees")).toBeInTheDocument();
    expect(screen.getByText("4200-KAYAK")).toBeInTheDocument();

    // Not connected → the Connect CTA.
    expect(await screen.findByRole("button", { name: /connect bank account/i })).toBeInTheDocument();
  });

  it("starts Stripe onboarding: POSTs connect and navigates to the returned URL", async () => {
    let connected = false;
    useHandlers({ onConnect: () => (connected = true) });
    // jsdom's window.location.assign is read-only; spy via defineProperty.
    const assign = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      value: { ...originalLocation, assign },
      writable: true,
      configurable: true,
    });
    try {
      const { user } = renderWithProviders(<AdminFinances />, { route: "/admin/finances" });
      await user.click(await screen.findByRole("button", { name: /connect bank account/i }));
      await waitFor(() => expect(connected).toBe(true));
      await waitFor(() => expect(assign).toHaveBeenCalledWith("https://connect.stripe.example/onboard/acct_1"));
    } finally {
      Object.defineProperty(window, "location", { value: originalLocation, writable: true, configurable: true });
    }
  });

  it("shows 'not configured' with no Connect button when the server has no Stripe keys", async () => {
    useHandlers({ status: { configured: false, connected: false, chargesEnabled: false, detailsSubmitted: false } });
    renderWithProviders(<AdminFinances />, { route: "/admin/finances" });

    expect(await screen.findByText(/aren't configured on the server/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /connect bank account/i })).toBeNull();
  });

  it("shows ready-to-accept-payments once charges are enabled", async () => {
    useHandlers({ status: statusReady });
    renderWithProviders(<AdminFinances />, { route: "/admin/finances" });
    expect(await screen.findByText(/ready to accept payments/i)).toBeInTheDocument();
  });

  it("adds a GL code via the inline add row", async () => {
    let posted: { code: string; description?: string } | null = null;
    useHandlers({ onGLPost: (b) => (posted = b) });
    const { user } = renderWithProviders(<AdminFinances />, { route: "/admin/finances" });

    await screen.findByText("4200-KAYAK");
    await user.type(screen.getByPlaceholderText(/new code/i), "4300-DOCK");
    await user.type(screen.getByPlaceholderText("Description (optional)"), "Dock fees");
    await user.click(screen.getByRole("button", { name: /^add$/i }));

    expect(await screen.findByText("GL code added.")).toBeInTheDocument();
    expect(posted).toEqual({ code: "4300-DOCK", description: "Dock fees" });
  });

  it("toggles a GL code inactive via PUT", async () => {
    const puts: [string, Record<string, unknown>][] = [];
    useHandlers({ onGLPut: (id, b) => puts.push([id, b]) });
    const { user } = renderWithProviders(<AdminFinances />, { route: "/admin/finances" });

    await screen.findByText("4200-KAYAK");
    const toggles = screen.getAllByRole("checkbox", { name: /active/i });
    await user.click(toggles[0]);
    await waitFor(() => expect(puts).toContainEqual(["gl-1", { active: false }]));
  });

  it("saves a pass-through convenience fee with converted units", async () => {
    let saved: Record<string, unknown> | null = null;
    useHandlers({ onSettingsPut: (b) => (saved = b) });
    const { user } = renderWithProviders(<AdminFinances />, { route: "/admin/finances" });

    await screen.findByRole("heading", { name: /convenience fee/i });
    await user.click(screen.getByLabelText(/pass it through/i));

    // Percent + fixed prefill from the defaults (2.9% / $0.30); change them.
    const pct = screen.getByLabelText(/fee percent/i);
    await user.clear(pct);
    await user.type(pct, "3");
    const fixed = screen.getByLabelText(/fee fixed part/i);
    await user.clear(fixed);
    await user.type(fixed, "0.25");

    // Pick the fee's GL code through the combobox (create a new one).
    await user.type(document.getElementById("fin-feeGlCode") as HTMLInputElement, "4300-CCFEE");
    await user.click(await screen.findByRole("button", { name: /create "4300-CCFEE"/i }));

    await user.click(screen.getByRole("button", { name: /save convenience fee/i }));

    expect(await screen.findByText("Convenience fee saved.")).toBeInTheDocument();
    expect(saved).toMatchObject({
      convenienceFeeMode: "pass_through",
      convenienceFeePercentBp: 300,
      convenienceFeeFixedCents: 25,
      convenienceFeeGlCodeId: "gl-new",
    });
  });
});
