import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import MyProfile from "./MyProfile";
import { renderWithProviders, screen, within } from "../test/renderWithProviders";
import { server } from "../test/server";

// Passkeys in My profile (#633). The browser API is a mock: @simplewebauthn/browser runs
// navigator.credentials, and window.PublicKeyCredential tells the page that passkeys work.
const browser = vi.hoisted(() => ({
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));
vi.mock("@simplewebauthn/browser", () => browser);

const profile = { fields: [], values: {} as Record<string, unknown> };
const passkeyFactor = { id: "p1", kind: "passkey", label: "My laptop", createdAt: "2026-12-01T00:00:00Z", lastUsedAt: null };
const off = { factors: [], recoveryCodesLeft: 0, sessionStrength: "none", recentCheck: false, checkMethods: [] };
const on = { factors: [passkeyFactor], recoveryCodesLeft: 10, sessionStrength: "strong", recentCheck: true, checkMethods: ["passkey", "recovery"] };
const createOptions = { challenge: "Y2hhbGxlbmdlLWNoYWxsZW5nZQ", rp: { id: "harbor.app", name: "PierKeeper" }, user: { id: "dXNlcg", name: "jo@x.test", displayName: "Jo" } };
const getOptions = { challenge: "Y2hhbGxlbmdlLWNoYWxsZW5nZQ", rpId: "harbor.app", userVerification: "required" };
const attestation = { id: "cred-1", rawId: "cred-1", type: "public-key", response: { clientDataJSON: "e30", attestationObject: "o2M" }, clientExtensionResults: {} };
const assertion = { id: "cred-1", rawId: "cred-1", type: "public-key", response: { clientDataJSON: "e30" }, clientExtensionResults: {} };

beforeEach(() => {
  browser.startAuthentication.mockReset();
  browser.startRegistration.mockReset();
  vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function mount() {
  return renderWithProviders(<MyProfile />, { route: "/account/profile", path: "/account/profile" });
}

describe("MyProfile passkeys (#633)", () => {
  it("confirms the password, then adds a passkey with a name and shows the recovery codes", async () => {
    let checked = false;
    let added: { credential?: unknown; label?: string } | null = null;
    server.use(
      http.get("*/api/v1/me/profile", () => HttpResponse.json(profile)),
      http.get("*/api/v1/me/two-factor", () => HttpResponse.json(off)),
      http.post("*/api/v1/me/two-factor/password-check", () => {
        checked = true;
        return HttpResponse.json({ ...off, recentCheck: true });
      }),
      http.post("*/api/v1/me/two-factor/passkey/setup", () =>
        checked
          ? HttpResponse.json({ options: createOptions })
          : HttpResponse.json({ message: "Confirm it is you before you change two-factor sign-in.", field: "recentCheck" }, { status: 403 }),
      ),
      http.post("*/api/v1/me/two-factor/passkey", async ({ request }) => {
        added = (await request.json()) as { credential?: unknown; label?: string };
        return HttpResponse.json({ status: on, recoveryCodes: ["AAAAA-BBBBB", "CCCCC-DDDDD"] });
      }),
    );
    browser.startRegistration.mockResolvedValue(attestation);
    const { user } = mount();

    expect(await screen.findByText("Two-factor sign-in is off.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add a passkey" }));
    await user.type(screen.getByLabelText("Name (optional)"), "My laptop");
    await user.click(screen.getByRole("button", { name: "Create the passkey" }));

    // The server asks for a recent check: the card asks for the password in place.
    expect(await screen.findByText("Confirm it is you to add a passkey.")).toBeInTheDocument();
    expect(browser.startRegistration).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText(/^Password/), "correcthorse12");
    await user.click(screen.getByRole("button", { name: "Confirm" }));

    // The form shows again with the name: the browser needs a new click to make a passkey.
    const form = await screen.findByRole("form", { name: "Add a passkey" });
    expect(within(form).getByLabelText("Name (optional)")).toHaveValue("My laptop");
    expect(document.querySelectorAll("form form")).toHaveLength(0);
    await user.click(within(form).getByRole("button", { name: "Create the passkey" }));

    const codes = await screen.findByRole("region", { name: "Your recovery codes" });
    expect(within(codes).getByText("AAAAA-BBBBB")).toBeInTheDocument();
    expect(browser.startRegistration).toHaveBeenCalledWith({ optionsJSON: createOptions });
    expect(added).toEqual({ credential: attestation, label: "My laptop" });
    const list = screen.getByRole("list", { name: "Your second factors" });
    expect(within(list).getByText("My laptop")).toBeInTheDocument();
    expect(within(list).getByText(/^Passkey · added/)).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Add a passkey" })).toBeNull();
  });

  it("shows the refusal of the server in the passkey form", async () => {
    server.use(
      http.get("*/api/v1/me/profile", () => HttpResponse.json(profile)),
      http.get("*/api/v1/me/two-factor", () => HttpResponse.json({ ...off, recentCheck: true })),
      http.post("*/api/v1/me/two-factor/passkey/setup", () => HttpResponse.json({ options: createOptions })),
      http.post("*/api/v1/me/two-factor/passkey", () =>
        HttpResponse.json({ message: "The passkey did not pass the check. Try again, or use another passkey.", field: "passkey" }, { status: 400 }),
      ),
    );
    browser.startRegistration.mockResolvedValue(attestation);
    const { user } = mount();
    await user.click(await screen.findByRole("button", { name: "Add a passkey" }));
    await user.click(screen.getByRole("button", { name: "Create the passkey" }));
    const form = screen.getByRole("form", { name: "Add a passkey" });
    expect(await within(form).findByText("The passkey did not pass the check. Try again, or use another passkey.")).toBeInTheDocument();
  });

  it("confirms with a passkey before it removes a factor", async () => {
    let checked = false;
    let removed = false;
    server.use(
      http.get("*/api/v1/me/profile", () => HttpResponse.json(profile)),
      http.get("*/api/v1/me/two-factor", () => HttpResponse.json({ ...on, recentCheck: false })),
      http.post("*/api/v1/me/two-factor/passkey/check/options", () => HttpResponse.json({ options: getOptions })),
      http.post("*/api/v1/me/two-factor/passkey/check", async ({ request }) => {
        const body = (await request.json()) as { credential?: unknown };
        checked = JSON.stringify(body.credential) === JSON.stringify(assertion);
        return HttpResponse.json({ ...on, recentCheck: true });
      }),
      http.delete("*/api/v1/me/two-factor/factors/:id", () => {
        if (!checked) {
          return HttpResponse.json({ message: "Confirm it is you before you change two-factor sign-in.", field: "recentCheck" }, { status: 403 });
        }
        removed = true;
        return HttpResponse.json(off);
      }),
    );
    browser.startAuthentication.mockResolvedValue(assertion);
    const { user } = mount();

    const list = await screen.findByRole("list", { name: "Your second factors" });
    await user.click(within(list).getByRole("button", { name: "Remove" }));
    await user.click(within(list).getByRole("button", { name: "Remove My laptop" }));
    expect(await screen.findByText("Confirm it is you to remove My laptop.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Passkey" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Use a passkey" }));
    expect(await screen.findByText("Two-factor sign-in is off.")).toBeInTheDocument();
    expect(browser.startAuthentication).toHaveBeenCalledWith({ optionsJSON: getOptions });
    expect(removed).toBe(true);
  });

  it("hides the passkey controls when the browser has no passkeys", async () => {
    vi.stubGlobal("PublicKeyCredential", undefined);
    server.use(
      http.get("*/api/v1/me/profile", () => HttpResponse.json(profile)),
      http.get("*/api/v1/me/two-factor", () => HttpResponse.json(off)),
    );
    mount();
    expect(await screen.findByRole("button", { name: "Add an authenticator app" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add a passkey" })).toBeNull();
  });
});
