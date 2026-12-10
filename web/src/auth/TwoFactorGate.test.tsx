import { describe, it, expect } from "vitest";
import { useEffect, useState } from "react";
import { http, HttpResponse } from "msw";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";
import { api } from "./csrf";
import { TwoFactorGate } from "./TwoFactorGate";

const totpFactor = { id: "f1", kind: "totp", label: "My phone", createdAt: "2026-12-01T00:00:00Z", lastUsedAt: null };
const needStrong = { required: "strong", session: "none" };

function Page() {
  return <p>The page</p>;
}

// A page that loads data. Its request answers 403 two_factor when the policy changed.
function LoadingPage() {
  const [text, setText] = useState("loading");
  useEffect(() => {
    void api.GET("/me/account").then(({ response }) => setText(response.ok ? "loaded" : "refused"));
  }, []);
  return <p>{text}</p>;
}

describe("TwoFactorGate (#634)", () => {
  it("asks for a strong factor in place, then shows the page", async () => {
    let checked = false;
    server.use(
      http.get("*/api/v1/auth/me", () =>
        HttpResponse.json({ ...defaultMe, twoFactor: checked ? { required: "strong", session: "strong" } : needStrong }),
      ),
      http.get("*/api/v1/me/two-factor", () =>
        HttpResponse.json({
          factors: [totpFactor, { ...totpFactor, id: "f2", kind: "email", label: "Email codes" }],
          recoveryCodesLeft: 10,
          sessionStrength: "none",
          requiredStrength: "strong",
          recentCheck: false,
          checkMethods: ["totp", "email", "recovery"],
        }),
      ),
      http.post("*/api/v1/me/two-factor/check", async ({ request }) => {
        const body = (await request.json()) as { method: string; code: string };
        if (body.code !== "123456") {
          return HttpResponse.json({ message: "That code is not correct or has expired.", field: "code" }, { status: 400 });
        }
        checked = true;
        return HttpResponse.json({});
      }),
    );
    const { user } = renderWithProviders(
      <TwoFactorGate>
        <Page />
      </TwoFactorGate>,
    );

    const step = await screen.findByRole("region", { name: "Two-step check" });
    expect(screen.queryByText("The page")).toBeNull();
    expect(within(step).getByText(/This town requires staff/)).toBeInTheDocument();
    // Email codes are weak: the step does not offer them for a strong need.
    expect(within(step).queryByRole("radio", { name: "Email code" })).toBeNull();
    expect(await within(step).findByRole("radio", { name: "Authenticator app" })).toBeChecked();

    await user.type(within(step).getByLabelText(/^Code/), "000000");
    await user.click(within(step).getByRole("button", { name: "Continue" }));
    expect(await within(step).findByText("That code is not correct or has expired.")).toBeInTheDocument();
    await user.clear(within(step).getByLabelText(/^Code/));
    await user.type(within(step).getByLabelText(/^Code/), "123456");
    await user.click(within(step).getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("The page")).toBeInTheDocument();
  });

  it("shows the setup when no factor is strong enough, and keeps the recovery codes in view", async () => {
    let added = false;
    const on = {
      factors: [totpFactor],
      recoveryCodesLeft: 10,
      sessionStrength: "strong",
      requiredStrength: "strong",
      recentCheck: true,
      checkMethods: ["totp", "recovery"],
    };
    const off = { factors: [], recoveryCodesLeft: 0, sessionStrength: "none", requiredStrength: "strong", recentCheck: true, checkMethods: [] };
    server.use(
      http.get("*/api/v1/auth/me", () =>
        HttpResponse.json({ ...defaultMe, isPlatformAdmin: true, twoFactor: added ? { required: "strong", session: "strong" } : needStrong }),
      ),
      http.get("*/api/v1/me/two-factor", () => HttpResponse.json(added ? on : off)),
      http.post("*/api/v1/me/two-factor/totp/setup", () =>
        HttpResponse.json({ secret: "JBSWY3DPEHPK3PXP", otpauthUrl: "otpauth://totp/PierKeeper", qrCode: "data:image/png;base64,AAAA" }),
      ),
      http.post("*/api/v1/me/two-factor/totp", () => {
        added = true;
        return HttpResponse.json({ status: on, recoveryCodes: ["AAAAA-BBBBB"] });
      }),
    );
    const { user } = renderWithProviders(
      <TwoFactorGate>
        <Page />
      </TwoFactorGate>,
    );

    const step = await screen.findByRole("region", { name: "Two-step check" });
    expect(within(step).getByText(/Super users must use/)).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Add an authenticator app" }));
    await user.type(await screen.findByLabelText(/^Code/), "123456");
    await user.click(screen.getByRole("button", { name: "Add authenticator" }));

    // The codes stay on the page until the person continues.
    const codes = await screen.findByRole("region", { name: "Your recovery codes" });
    expect(within(codes).getByText("AAAAA-BBBBB")).toBeInTheDocument();
    expect(screen.queryByText("The page")).toBeNull();
    await user.click(await within(step).findByRole("button", { name: "Continue" }));
    expect(await screen.findByText("The page")).toBeInTheDocument();
    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });

  it("shows the step when a request answers 403 two_factor after the policy changed", async () => {
    let policyOn = false;
    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, twoFactor: policyOn ? needStrong : { required: "none", session: "none" } })),
      http.get("*/api/v1/me/account", () => {
        policyOn = true;
        return HttpResponse.json({ message: "This town requires staff to confirm it is them.", field: "two_factor" }, { status: 403 });
      }),
    );
    renderWithProviders(
      <TwoFactorGate>
        <LoadingPage />
      </TwoFactorGate>,
    );
    expect(await screen.findByRole("region", { name: "Two-step check" })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("refused")).toBeNull());
  });
});
