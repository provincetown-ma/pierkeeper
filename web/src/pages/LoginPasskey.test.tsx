import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import userEvent from "@testing-library/user-event";
import Login from "./Login";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { defaultMe, server } from "../test/server";

// Passkeys on the sign-in page (#633). The browser API is a mock: @simplewebauthn/browser runs
// navigator.credentials, and window.PublicKeyCredential tells the page that passkeys work.
const browser = vi.hoisted(() => ({
  startAuthentication: vi.fn(),
  startRegistration: vi.fn(),
}));
vi.mock("@simplewebauthn/browser", () => browser);

const API = "*/api/v1";
const options = { challenge: "Y2hhbGxlbmdlLWNoYWxsZW5nZQ", rpId: "harbor.app", userVerification: "required" };
const assertion = { id: "cred-1", rawId: "cred-1", type: "public-key", response: { clientDataJSON: "e30" }, clientExtensionResults: {} };

function mount(initial = "/login?next=%2Fpermits%2FPV-1") {
  return renderWithProviders(<></>, {
    route: initial,
    routes: [
      { path: "/login", element: <Login /> },
      { path: "/permits/:key", element: <div>PERMIT PAGE</div> },
      { path: "/", element: <div>HOME PAGE</div> },
    ],
  });
}

beforeEach(() => {
  browser.startAuthentication.mockReset();
  browser.startRegistration.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Login with a passkey (#633)", () => {
  it("hides every passkey control when the browser has no passkeys", async () => {
    vi.stubGlobal("PublicKeyCredential", undefined);
    server.use(http.post(`${API}/auth/login`, () => HttpResponse.json({ twoFactorRequired: true, methods: ["passkey", "recovery"] }, { status: 202 })));
    mount("/login");
    await screen.findByLabelText(/email/i);
    expect(screen.queryByRole("button", { name: "Sign in with a passkey" })).toBeNull();

    await userEvent.type(screen.getByLabelText(/email/i), "bo@x.test");
    await userEvent.type(screen.getByLabelText(/password/i), "supersecret12");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "Two-step sign-in" })).toBeInTheDocument();
    // Only the recovery code is left: the passkey method is gone.
    expect(screen.queryByRole("radio", { name: "Passkey" })).toBeNull();
    expect(screen.getByLabelText(/^Recovery code/)).toBeInTheDocument();
  });

  it("signs in with only a passkey", async () => {
    vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});
    let finished: unknown = null;
    server.use(
      http.post(`${API}/auth/passkey/options`, () => HttpResponse.json({ options })),
      http.post(`${API}/auth/passkey`, async ({ request }) => {
        finished = await request.json();
        return HttpResponse.json(defaultMe);
      }),
    );
    browser.startAuthentication.mockResolvedValue(assertion);
    mount();
    await userEvent.click(await screen.findByRole("button", { name: "Sign in with a passkey" }));
    await waitFor(() => expect(screen.getByText("PERMIT PAGE")).toBeInTheDocument());
    expect(browser.startAuthentication).toHaveBeenCalledWith({ optionsJSON: options });
    expect(finished).toEqual({ credential: assertion });
  });

  it("shows the refusal of the server and stays on the page", async () => {
    vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});
    server.use(
      http.post(`${API}/auth/passkey/options`, () => HttpResponse.json({ options })),
      http.post(`${API}/auth/passkey`, () =>
        HttpResponse.json({ message: "We do not know this passkey. Sign in with your email and password.", field: "passkey" }, { status: 401 }),
      ),
    );
    browser.startAuthentication.mockResolvedValue(assertion);
    mount();
    await userEvent.click(await screen.findByRole("button", { name: "Sign in with a passkey" }));
    expect(await screen.findByText("We do not know this passkey. Sign in with your email and password.")).toBeInTheDocument();
    expect(screen.getByLabelText(/password/i)).toBeInTheDocument();
  });

  it("says so when the person cancels the passkey step", async () => {
    vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});
    let finishCalls = 0;
    server.use(
      http.post(`${API}/auth/passkey/options`, () => HttpResponse.json({ options })),
      http.post(`${API}/auth/passkey`, () => {
        finishCalls++;
        return HttpResponse.json(defaultMe);
      }),
    );
    browser.startAuthentication.mockRejectedValue(Object.assign(new Error("cancelled"), { name: "NotAllowedError" }));
    mount();
    await userEvent.click(await screen.findByRole("button", { name: "Sign in with a passkey" }));
    expect(await screen.findByText("The passkey step was cancelled or timed out. Try again.")).toBeInTheDocument();
    expect(finishCalls).toBe(0);
  });

  it("uses a passkey as the second step after the password", async () => {
    vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});
    let finished = 0;
    server.use(
      http.post(`${API}/auth/login`, () => HttpResponse.json({ twoFactorRequired: true, methods: ["passkey", "totp", "recovery"] }, { status: 202 })),
      http.post(`${API}/auth/two-factor/passkey/options`, () => HttpResponse.json({ options: { ...options, allowCredentials: [{ id: "cred-1", type: "public-key" }] } })),
      http.post(`${API}/auth/two-factor/passkey`, () => {
        finished++;
        return finished === 1
          ? HttpResponse.json({ message: "The passkey did not pass the check. Try again, or use another passkey.", field: "passkey" }, { status: 400 })
          : HttpResponse.json(defaultMe);
      }),
    );
    browser.startAuthentication.mockResolvedValue(assertion);
    mount();
    await userEvent.type(await screen.findByLabelText(/email/i), "bo@x.test");
    await userEvent.type(screen.getByLabelText(/password/i), "supersecret12");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("heading", { name: "Two-step sign-in" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Passkey" })).toBeChecked();
    expect(screen.queryByLabelText(/^Code/)).toBeNull();
    expect(document.querySelectorAll("form form")).toHaveLength(0);

    await userEvent.click(screen.getByRole("button", { name: "Use a passkey" }));
    expect(await screen.findByText("The passkey did not pass the check. Try again, or use another passkey.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Use a passkey" }));
    await waitFor(() => expect(screen.getByText("PERMIT PAGE")).toBeInTheDocument());
    expect(finished).toBe(2);
  });

  it("returns to the password form when the pending sign-in expired", async () => {
    vi.stubGlobal("PublicKeyCredential", function PublicKeyCredential() {});
    server.use(
      http.post(`${API}/auth/login`, () => HttpResponse.json({ twoFactorRequired: true, methods: ["passkey", "recovery"] }, { status: 202 })),
      http.post(`${API}/auth/two-factor/passkey/options`, () => new HttpResponse(null, { status: 401 })),
    );
    mount("/login");
    await userEvent.type(await screen.findByLabelText(/email/i), "bo@x.test");
    await userEvent.type(screen.getByLabelText(/password/i), "supersecret12");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    await userEvent.click(await screen.findByRole("button", { name: "Use a passkey" }));
    expect(await screen.findByLabelText(/password/i)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Two-step sign-in" })).toBeNull();
    expect(browser.startAuthentication).not.toHaveBeenCalled();
  });
});
