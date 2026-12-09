import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { renderWithProviders, screen, within, waitFor } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";
import { RequireSuperAdmin } from "../auth/guards";
import { registerShell, syncContextFromLocation } from "../tenant/context";
import PlatformPeople from "./PlatformPeople";

// The Accounts page (#315): every account, filters, pages, and the actions that help a person
// who cannot sign in.
const API = `${window.location.origin}/api/v1`;
const ops = { ...defaultMe, email: "ops@harbor.app", displayName: "Olive Ops", realm: "platform", role: "", isPlatformAdmin: true };
const OPS = "11111111-1111-1111-1111-111111111111";
const GUS = "33333333-3333-3333-3333-333333333333";
const LEE = "44444444-4444-4444-4444-444444444444";

const base = { status: "active", superUser: false, createdAt: "2026-01-01T00:00:00Z", hasPassword: true, emailVerified: true, locked: false, municipalities: [] };
const olive = { ...base, id: OPS, email: "ops@harbor.app", name: "Olive Ops", superUser: true };
const gus = { ...base, id: GUS, email: "gus@x.test", name: "Gus Guest", hasPassword: false, emailVerified: false };
const lee = {
  ...base, id: LEE, email: "lee@x.test", name: "Lee Locked", locked: true, lockedUntil: "2026-12-05T18:00:00Z",
  municipalities: [{ slug: "provincetown", name: "Provincetown" }, { slug: "truro", name: "Truro" }],
};
const page = (accounts: unknown[], total = accounts.length, p = 1) => ({ accounts, total, page: p, pageSize: 50 });
const render = (route = "/console/platform/people") =>
  renderWithProviders(<PlatformPeople />, { route, path: "/console/platform/people", apex: true });

describe("accounts", () => {
  it("lists every account with its municipalities and state, and filters and pages through the address", async () => {
    const seen: string[] = [];
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json(ops)),
      http.get(`${API}/admin/platform/people`, ({ request }) => {
        const u = new URL(request.url);
        seen.push(u.search);
        if (u.searchParams.get("filter") === "locked") return HttpResponse.json(page([lee]));
        return HttpResponse.json(page([olive, gus, lee], 120, Number(u.searchParams.get("page") ?? 1)));
      }),
    );
    const { user } = render();
    expect(await screen.findByText("Every account")).toBeInTheDocument();
    const leeRow = (await screen.findByText("Lee Locked")).closest("li")!;
    expect(within(leeRow).getByText("Provincetown, Truro")).toBeInTheDocument();
    expect(within(leeRow).getByText("Locked")).toBeInTheDocument();
    const gusRow = screen.getByText("Gus Guest").closest("li")!;
    expect(within(gusRow).getByText("No password yet")).toBeInTheDocument();
    expect(within(gusRow).getByText("Email not verified")).toBeInTheDocument();
    await user.click(within(gusRow).getByRole("button", { name: /^Manage/ }));
    expect(within(gusRow).queryByRole("button", { name: "Unlock" })).not.toBeInTheDocument();

    expect(screen.getByText("Page 1 of 3")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Page 2 of 3")).toBeInTheDocument();
    expect(seen).toContain("?page=2");

    await user.click(screen.getByRole("radio", { name: "Locked" }));
    expect(await screen.findByText("(1)")).toBeInTheDocument();
    expect(seen).toContain("?filter=locked");
    expect(screen.queryByText("Gus Guest")).not.toBeInTheDocument();
  });

  it("asks before it sends the set-password email to an account with no password", async () => {
    let sent = false;
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json(ops)),
      http.get(`${API}/admin/platform/people`, () => HttpResponse.json(page([gus]))),
      http.post(`${API}/admin/platform/people/${GUS}/password-email`, () => {
        sent = true;
        return HttpResponse.json(gus);
      }),
    );
    const { user } = render();
    const row = (await screen.findByText("Gus Guest")).closest("li")!;
    await user.click(within(row).getByRole("button", { name: /^Manage/ }));
    await user.click(within(row).getByRole("button", { name: "Send password email" }));
    expect(within(row).getByText(/Send a set-password email to gus@x.test\?/)).toBeInTheDocument();
    await user.click(within(row).getByRole("button", { name: "Send the email" }));
    expect(await screen.findByText("PierKeeper sent a set-password email to gus@x.test.")).toBeInTheDocument();
    expect(sent).toBe(true);
  });

  it("sets a password typed two times, and shows the server's field error", async () => {
    const bodies: unknown[] = [];
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json(ops)),
      http.get(`${API}/admin/platform/people`, () => HttpResponse.json(page([lee]))),
      http.put(`${API}/admin/platform/people/${LEE}/password`, async ({ request }) => {
        const b = (await request.json()) as { password: string };
        bodies.push(b);
        if (b.password === "tooshort12") return HttpResponse.json({ message: "Use at least 10 characters.", field: "password" }, { status: 400 });
        return HttpResponse.json({ ...lee, locked: false });
      }),
    );
    const { user } = render();
    const row = (await screen.findByText("Lee Locked")).closest("li")!;
    await user.click(within(row).getByRole("button", { name: /^Manage/ }));
    await user.click(within(row).getByRole("button", { name: "Set password" }));
    const form = within(row).getByRole("form", { name: "Set password" });
    expect(document.querySelectorAll("form form")).toHaveLength(0);

    // Two different entries: the page refuses before it asks the server.
    await user.type(within(form).getByLabelText(/^New password/), "firstpass123");
    await user.type(within(form).getByLabelText(/^Type it again/), "otherpass123");
    await user.click(within(form).getByRole("button", { name: "Set the password" }));
    expect(within(form).getByText("The two passwords are not the same. Type the same password two times.")).toBeInTheDocument();
    expect(bodies).toHaveLength(0);

    // The server's refusal shows under its field.
    await user.clear(within(form).getByLabelText(/^New password/));
    await user.clear(within(form).getByLabelText(/^Type it again/));
    await user.type(within(form).getByLabelText(/^New password/), "tooshort12");
    await user.type(within(form).getByLabelText(/^Type it again/), "tooshort12");
    await user.click(within(form).getByRole("button", { name: "Set the password" }));
    expect(await within(form).findByText("Use at least 10 characters.")).toBeInTheDocument();

    await user.clear(within(form).getByLabelText(/^New password/));
    await user.clear(within(form).getByLabelText(/^Type it again/));
    await user.type(within(form).getByLabelText(/^New password/), "goodpassword1");
    await user.type(within(form).getByLabelText(/^Type it again/), "goodpassword1");
    await user.click(within(form).getByRole("button", { name: "Set the password" }));
    expect(await screen.findByText(/Lee Locked's password changed\. Their sessions ended\./)).toBeInTheDocument();
    expect(bodies[bodies.length - 1]).toEqual({ password: "goodpassword1", confirmPassword: "goodpassword1" });
    expect(within(row).queryByRole("form", { name: "Set password" })).not.toBeInTheDocument();
  });

  it("unlocks an account and signs a person out everywhere after a confirm", async () => {
    let current: Record<string, unknown> = { ...lee };
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json(ops)),
      http.get(`${API}/admin/platform/people`, () => HttpResponse.json(page([current]))),
      http.post(`${API}/admin/platform/people/${LEE}/unlock`, () => {
        current = { ...current, locked: false, lockedUntil: undefined };
        return HttpResponse.json(current);
      }),
      http.post(`${API}/admin/platform/people/${LEE}/sign-out`, () => HttpResponse.json(current)),
    );
    const { user } = render();
    const row = (await screen.findByText("Lee Locked")).closest("li")!;
    await user.click(within(row).getByRole("button", { name: /^Manage/ }));
    await user.click(within(row).getByRole("button", { name: "Unlock" }));
    expect(within(row).getByText(/The lock after five failed sign-ins ends now/)).toBeInTheDocument();
    await user.click(within(within(row).getByRole("group", { name: "Confirm" })).getByRole("button", { name: "Unlock" }));
    expect(await screen.findByText("Lee Locked can sign in again.")).toBeInTheDocument();
    expect(within(row).queryByText("Locked")).not.toBeInTheDocument();

    await user.click(within(row).getByRole("button", { name: /^Manage/ }));
    await user.click(within(row).getByRole("button", { name: "Sign out everywhere" }));
    await user.click(within(within(row).getByRole("group", { name: "Confirm" })).getByRole("button", { name: "Sign out everywhere" }));
    expect(await screen.findByText("Lee Locked is signed out everywhere.")).toBeInTheDocument();
  });

  it("lets a super user set their own password and keeps this session", async () => {
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json(ops)),
      http.get(`${API}/admin/platform/people`, () => HttpResponse.json(page([olive]))),
      http.put(`${API}/admin/platform/people/${OPS}/password`, () => HttpResponse.json(olive)),
      http.post(`${API}/admin/platform/people/${OPS}/sign-out`, () => HttpResponse.json(olive)),
    );
    const { user } = render("/console/platform/people?filter=super_users");
    const row = (await screen.findByText("Olive Ops")).closest("li")!;
    expect(screen.getByRole("radio", { name: "Super users" })).toHaveAttribute("aria-checked", "true");
    await user.click(within(row).getByRole("button", { name: /^Manage/ }));
    await user.click(within(row).getByRole("button", { name: "Set my password" }));
    const form = within(row).getByRole("form", { name: "Set password" });
    await user.type(within(form).getByLabelText(/^New password/), "mynewpassword");
    await user.type(within(form).getByLabelText(/^Type it again/), "mynewpassword");
    await user.click(within(form).getByRole("button", { name: "Set the password" }));
    expect(await screen.findByText("Your password changed. Your other sessions ended. PierKeeper sent you an email that says so.")).toBeInTheDocument();

    await user.click(within(row).getByRole("button", { name: /^Manage/ }));
    await user.click(within(row).getByRole("button", { name: "Sign out everywhere" }));
    expect(within(row).getByText("Sign out everywhere? Your other sessions end. This session stays open.")).toBeInTheDocument();
    await user.click(within(within(row).getByRole("group", { name: "Confirm" })).getByRole("button", { name: "Sign out everywhere" }));
    expect(await screen.findByText("Your other sessions ended. This session stays open.")).toBeInTheDocument();
  });

  it("lets a super user sign in as active, deactivated, or phone-only non-super users, and blocks super users", async () => {
    const PAT = "55555555-5555-5555-5555-555555555555";
    const BLOCKED = "66666666-6666-6666-6666-666666666666";
    const pat = { ...base, id: PAT, email: "", phone: "+15085550199", name: "Pat Phone", hasPassword: false, emailVerified: false };
    const blocked = { ...base, id: BLOCKED, email: "blocked@x.test", name: "Bob Blocked", status: "deactivated" as const };
    let impersonatedIds: string[] = [];
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json(ops)),
      http.get(`${API}/auth/memberships`, () => HttpResponse.json([])),
      http.get(`${API}/admin/platform/people`, () => HttpResponse.json({ accounts: [olive, gus, pat, blocked], total: 4, page: 1, pageSize: 50 })),
      http.post(`${API}/admin/platform/people/:id/impersonate`, ({ params }) => {
        const id = String(params.id);
        impersonatedIds.push(id);
        return HttpResponse.json({
          ...defaultMe,
          email: id === PAT ? "" : "gus@x.test",
          displayName: id === PAT ? "Pat Phone" : "Gus Guest",
          isPlatformAdmin: false,
          impersonation: {
            impersonatorId: OPS,
            impersonatorName: "Olive Ops",
            targetName: id === PAT ? "Pat Phone" : "Gus Guest",
            expiresAt: "2026-12-09T18:00:00Z",
          },
        });
      }),
    );

    const { user } = renderWithProviders(<PlatformPeople />, {
      route: "/console/platform/people",
      apex: true,
      routes: [
        { path: "/console/platform/people", element: <PlatformPeople /> },
        { path: "/", element: <h1>Landing page</h1> },
      ],
    });

    const oliveRow = (await screen.findByText("Olive Ops")).closest("li")!;
    await user.click(within(oliveRow).getByRole("button", { name: /^Manage/ }));
    expect(within(oliveRow).getByRole("button", { name: "Sign in as" })).toBeDisabled();
    expect(within(oliveRow).getByText("You cannot sign in as a super user.")).toBeInTheDocument();

    const blockedRow = screen.getByText("Bob Blocked").closest("li")!;
    await user.click(within(blockedRow).getByRole("button", { name: /^Manage/ }));
    expect(within(blockedRow).getByRole("button", { name: "Sign in as" })).toBeEnabled();

    const patRow = screen.getByText("Pat Phone").closest("li")!;
    await user.click(within(patRow).getByRole("button", { name: /^Manage/ }));
    await user.click(within(patRow).getByRole("button", { name: "Sign in as" }));
    expect(within(patRow).getByText(/This account has no email, so no email is sent/)).toBeInTheDocument();
    await user.click(within(within(patRow).getByRole("group", { name: "Confirm" })).getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "Landing page" })).toBeInTheDocument();
    expect(impersonatedIds).toEqual([PAT]);
  });

  it("shows the refusal message when sign-in-as fails", async () => {
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json(ops)),
      http.get(`${API}/admin/platform/people`, () => HttpResponse.json({ accounts: [gus], total: 1, page: 1, pageSize: 50 })),
      http.post(`${API}/admin/platform/people/${GUS}/impersonate`, () =>
        HttpResponse.json({ message: "You cannot sign in as a super user." }, { status: 403 }),
      ),
    );
    const { user } = render();
    const row = (await screen.findByText("Gus Guest")).closest("li")!;
    await user.click(within(row).getByRole("button", { name: /^Manage/ }));
    await user.click(within(row).getByRole("button", { name: "Sign in as" }));
    expect(within(row).getByText(/PierKeeper sends an email notice to gus@x.test/)).toBeInTheDocument();
    await user.click(within(within(row).getByRole("group", { name: "Confirm" })).getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("You cannot sign in as a super user.")).toBeInTheDocument();
  });

  it("redirects to the person's town landing page without premature RequireSuperAdmin fallback to /", async () => {
    const orig = window.location.pathname;
    const unregister = registerShell();
    let impersonated = false;
    try {
      server.use(
        http.get(`${API}/auth/me`, () =>
          HttpResponse.json(
            impersonated
              ? {
                  ...defaultMe,
                  email: "gus@x.test",
                  displayName: "Gus Guest",
                  isPlatformAdmin: false,
                  impersonation: {
                    impersonatorId: OPS,
                    impersonatorName: "Olive Ops",
                    targetName: "Gus Guest",
                    expiresAt: "2026-12-09T18:00:00Z",
                  },
                }
              : ops,
          ),
        ),
        http.get(`${API}/auth/memberships`, () =>
          HttpResponse.json({
            identity: { displayName: "Gus Guest", email: "gus@x.test" },
            isPlatformAdmin: false,
            municipalities: [
              { tenantId: "00000000-0000-0000-0000-00000000000a", slug: "ptown", name: "Provincetown Harbor", role: "user", hasActivity: true },
            ],
          }),
        ),
        http.get(`${API}/admin/platform/people`, () => HttpResponse.json({ accounts: [gus], total: 1, page: 1, pageSize: 50 })),
        http.post(`${API}/admin/platform/people/${GUS}/impersonate`, () => {
          impersonated = true;
          return HttpResponse.json({
            ...defaultMe,
            email: "gus@x.test",
            displayName: "Gus Guest",
            isPlatformAdmin: false,
            impersonation: {
              impersonatorId: OPS,
              impersonatorName: "Olive Ops",
              targetName: "Gus Guest",
              expiresAt: "2026-12-09T18:00:00Z",
            },
          });
        }),
      );

      const { user } = renderWithProviders(<PlatformPeople />, {
        route: "/console/platform/people",
        apex: true,
        routes: [
          { path: "/console/platform/people", element: <RequireSuperAdmin><PlatformPeople /></RequireSuperAdmin> },
          { path: "/", element: <h1>Premature root redirect</h1> },
        ],
      });

      const row = (await screen.findByText("Gus Guest")).closest("li")!;
      await user.click(within(row).getByRole("button", { name: /^Manage/ }));
      await user.click(within(row).getByRole("button", { name: "Sign in as" }));
      await user.click(within(within(row).getByRole("group", { name: "Confirm" })).getByRole("button", { name: "Sign in" }));

      await waitFor(() => expect(window.location.pathname).toBe("/ptown"));
      expect(screen.queryByRole("heading", { name: "Premature root redirect" })).toBeNull();
    } finally {
      unregister();
      window.history.replaceState(null, "", orig);
      syncContextFromLocation();
    }
  });
});
