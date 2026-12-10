import { afterEach, describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { renderWithProviders, screen, within } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";
import { TwoFactorGate } from "./TwoFactorGate";

// The two-factor step of the layout (#634) accepts a passkey as a strong check (#633).
const browser = vi.hoisted(() => ({ startAuthentication: vi.fn(), startRegistration: vi.fn() }));
vi.mock("@simplewebauthn/browser", () => browser);
afterEach(() => vi.unstubAllGlobals());

const passkey = { id: "p1", kind: "passkey", label: "Laptop", createdAt: "2026-12-01T00:00:00Z", lastUsedAt: null };
const assertion = { id: "cred-1", rawId: "cred-1", type: "public-key", response: { clientDataJSON: "e30" }, clientExtensionResults: {} };

describe("TwoFactorGate with a passkey (#633)", () => {
  it("offers the passkey for a strong need and shows the page after the check", async () => {
    vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});
    browser.startAuthentication.mockResolvedValue(assertion);
    let checked = false;
    const sent: unknown[] = [];
    server.use(
      http.get("*/api/v1/auth/me", () =>
        HttpResponse.json({ ...defaultMe, twoFactor: { required: "strong", session: checked ? "strong" : "none" } }),
      ),
      http.get("*/api/v1/me/two-factor", () =>
        HttpResponse.json({
          factors: [passkey], recoveryCodesLeft: 10, sessionStrength: "none", requiredStrength: "strong",
          recentCheck: false, checkMethods: ["passkey", "recovery"],
        }),
      ),
      http.post("*/api/v1/me/two-factor/passkey/check/options", () =>
        HttpResponse.json({ options: { challenge: "Y2hhbGxlbmdl", rpId: "harbor.app", userVerification: "required" } }),
      ),
      http.post("*/api/v1/me/two-factor/passkey/check", async ({ request }) => {
        sent.push(await request.json());
        checked = true;
        return HttpResponse.json({ recentCheck: true });
      }),
    );
    const { user } = renderWithProviders(
      <TwoFactorGate>
        <p>The page</p>
      </TwoFactorGate>,
    );
    const step = await screen.findByRole("region", { name: "Two-step check" });
    await user.click(await within(step).findByRole("button", { name: "Use a passkey" }));
    expect(await screen.findByText("The page")).toBeInTheDocument();
    expect(sent).toEqual([{ credential: assertion }]);
  });
});
