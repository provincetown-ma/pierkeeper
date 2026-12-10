import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { renderWithProviders, screen, within } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";
import PlatformPeople from "./PlatformPeople";

// Issue #635: the console shows the kinds of factor and removes every factor of a person who
// lost them, with a reason.
const API = `${window.location.origin}/api/v1`;
const ops = { ...defaultMe, email: "ops@harbor.app", displayName: "Olive Ops", realm: "platform", role: "", isPlatformAdmin: true };
const GUS = "33333333-3333-3333-3333-333333333333";
const base = { status: "active", superUser: false, createdAt: "2026-01-01T00:00:00Z", hasPassword: true, emailVerified: true, locked: false, municipalities: [] };
const olive = { ...base, id: "11111111-1111-1111-1111-111111111111", email: "ops@harbor.app", name: "Olive Ops", superUser: true, twoFactorKinds: ["totp"] };
const gus = { ...base, id: GUS, email: "gus@x.test", name: "Gus Guest", twoFactorKinds: ["email", "totp"] };
const page = (accounts: unknown[]) => ({ accounts, total: accounts.length, page: 1, pageSize: 50 });
const render = () =>
  renderWithProviders(<PlatformPeople />, { route: "/console/platform/people", path: "/console/platform/people", apex: true });

describe("user accounts: two-factor", () => {
  it("shows the kinds and removes them after a reason; a short reason shows under the field", async () => {
    let current: Record<string, unknown> = { ...gus };
    const reasons: string[] = [];
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json(ops)),
      http.get(`${API}/admin/platform/people`, () => HttpResponse.json(page([olive, current]))),
      http.post(`${API}/admin/platform/people/${GUS}/two-factor/remove`, async ({ request }) => {
        const { reason } = (await request.json()) as { reason: string };
        reasons.push(reason);
        if (reason.trim().length < 5) {
          return HttpResponse.json({ message: "Write how you confirmed who this person is (5 to 500 characters).", field: "reason" }, { status: 400 });
        }
        current = { ...current, twoFactorKinds: [] };
        return HttpResponse.json(current);
      }),
    );
    const { user } = render();
    await user.click(await screen.findByRole("button", { name: "Gus Guest" }));
    const panel = await screen.findByRole("region", { name: "Manage Gus Guest" });
    expect(within(panel).getByText("Two-factor: Email codes, Authenticator app")).toBeInTheDocument();

    await user.click(within(panel).getByRole("button", { name: "Remove two-factor" }));
    const form = within(panel).getByRole("form", { name: "Remove two-factor" });
    expect(document.querySelectorAll("form form")).toHaveLength(0);
    const field = within(form).getByLabelText(/How you confirmed who this person is/);
    await user.type(field, "ok ");
    // The browser checks minLength first; send the form past it to see the server's refusal.
    field.removeAttribute("minLength");
    await user.click(within(form).getByRole("button", { name: "Remove two-factor" }));
    expect(await within(form).findByText(/5 to 500 characters/)).toBeInTheDocument();

    await user.clear(field);
    await user.type(field, "Called back at the number on file");
    await user.click(within(form).getByRole("button", { name: "Remove two-factor" }));
    expect(await screen.findByText(/Gus Guest's two-factor sign-in is removed/)).toBeInTheDocument();
    expect(reasons.at(-1)).toBe("Called back at the number on file");

    await user.click(await screen.findByRole("button", { name: "Gus Guest" }));
    const reopen = await screen.findByRole("region", { name: "Manage Gus Guest" });
    expect(within(reopen).getByText("No two-factor")).toBeInTheDocument();
    expect(within(reopen).queryByRole("button", { name: "Remove two-factor" })).not.toBeInTheDocument();
  });

  it("never lets a super user remove their own two-factor", async () => {
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json(ops)),
      http.get(`${API}/admin/platform/people`, () => HttpResponse.json(page([olive]))),
    );
    const { user } = render();
    await user.click(await screen.findByRole("button", { name: /^Olive Ops/ }));
    const panel = await screen.findByRole("region", { name: "Manage Olive Ops" });
    expect(within(panel).getByRole("button", { name: "Remove two-factor" })).toBeDisabled();
    expect(within(panel).getByText("Another super user must remove your two-factor sign-in.")).toBeInTheDocument();
  });
});
