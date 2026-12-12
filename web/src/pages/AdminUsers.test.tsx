import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import AdminUsers from "./AdminUsers";
import PersonPage from "../people/PersonPage";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";

// A minimal admin-user row (server list shape) for the GET /admin/users fixture.
const anAdmin = {
  id: "u1",
  email: "harbor@provincetown.example",
  role: "admin",
  status: "active",
  displayName: "Harbor Admin",
  emailVerified: true,
  vesselCount: 0,
};

// A boater (role=user) with vessels, for the directory filter + count tests.
const aBoater = {
  id: "u3",
  email: "boater@provincetown.example",
  role: "user",
  status: "active",
  displayName: "Boater Bob",
  emailVerified: true,
  vesselCount: 2,
};

describe("AdminUsers at the root", () => {
  it("asks for a town slug because there is no town context, not because of the realm", async () => {
    server.use(http.get("*/api/v1/admin/users", () => HttpResponse.json([])));
    renderWithProviders(<AdminUsers />, { apex: true, route: "/console/users", path: "/console/users" });
    expect(await screen.findByLabelText(/Municipality/i)).toBeInTheDocument();
  });
});

describe("AdminUsers", () => {
  it("creates an admin and flashes success", async () => {
    // The default identity is a tenant admin, so the page loads /admin/users on mount.
    server.use(http.get("*/api/v1/admin/users", () => HttpResponse.json([anAdmin])));

    const { user } = renderWithProviders(<AdminUsers />, {
      route: "/console/users",
      path: "/console/users",
    });

    // The existing admin row renders.
    await screen.findByText("harbor@provincetown.example");

    // POST returns the created (unclaimed) admin with a real JSON body.
    const created = { ...anAdmin, id: "u2", email: "newadmin@provincetown.example", emailVerified: false };
    server.use(
      http.post("*/api/v1/admin/users", () => HttpResponse.json(created, { status: 200 })),
      http.get("*/api/v1/admin/users", () => HttpResponse.json([anAdmin, created])),
    );

    await user.type(document.getElementById("au-email") as HTMLInputElement, "newadmin@provincetown.example");
    await user.click(screen.getByRole("button", { name: /add admin/i }));

    expect(
      await screen.findByText("Admin created — a set-password link was emailed."),
    ).toBeInTheDocument();
    expect(await screen.findByText("newadmin@provincetown.example")).toBeInTheDocument();
  });

  it("shows inline validation for an invalid email and blocks the call", async () => {
    server.use(http.get("*/api/v1/admin/users", () => HttpResponse.json([anAdmin])));

    const { user } = renderWithProviders(<AdminUsers />, {
      route: "/console/users",
      path: "/console/users",
    });

    await screen.findByText("harbor@provincetown.example");

    // The TextField uses inputMode="email" (not type=email), so there's no native
    // validity constraint to fight: a value that's syntactically invalid for our
    // EMAIL_RE (no @) is accepted by the field and rejected by our handler.
    await user.type(document.getElementById("au-email") as HTMLInputElement, "not-an-email");
    await user.click(screen.getByRole("button", { name: /add admin/i }));

    expect(await screen.findByText("Enter a valid email address.")).toBeInTheDocument();
    expect(await screen.findByText("Please fix the highlighted fields.")).toBeInTheDocument();
  });

  it("asks before it blocks and names the towns where the block applies", async () => {
    let blocked = 0;
    server.use(
      http.get("*/api/v1/admin/users", () => HttpResponse.json([aBoater])),
      http.get("*/api/v1/auth/memberships", () =>
        HttpResponse.json({
          identity: { displayName: "", email: "" },
          isPlatformAdmin: false,
          municipalities: [
            { tenantId: "t1", slug: "ptown", name: "Provincetown", role: "admin", hasActivity: true },
            { tenantId: "t2", slug: "glou", name: "Gloucester", role: "admin", hasActivity: false },
            { tenantId: "t3", slug: "bos", name: "Boston", role: "user", hasActivity: true },
          ],
        })),
      http.post("*/api/v1/admin/users/u3/deactivate", () => { blocked++; return new HttpResponse(null, { status: 204 }); }),
    );
    const { user } = renderWithProviders(<AdminUsers />, { route: "/console/users", path: "/console/users" });
    await user.click(await screen.findByRole("button", { name: "Block in my towns" }));
    const dialog = await screen.findByRole("dialog", { name: "Block in my towns" });
    expect(await within(dialog).findByText("Provincetown, Gloucester")).toBeInTheDocument();
    expect(within(dialog).queryByText(/Boston/)).not.toBeInTheDocument();
    expect(within(dialog).getByText(/cannot apply, buy or message/)).toBeInTheDocument();
    expect(blocked).toBe(0);
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(blocked).toBe(0);
    await user.click(screen.getByRole("button", { name: "Block in my towns" }));
    const again = await screen.findByRole("dialog", { name: "Block in my towns" });
    await within(again).findByText("Provincetown, Gloucester");
    await user.click(within(again).getByRole("button", { name: "Block" }));
    await waitFor(() => expect(blocked).toBe(1));
  });

  it("shows an inline email error on a 409 conflict", async () => {
    server.use(http.get("*/api/v1/admin/users", () => HttpResponse.json([anAdmin])));

    const { user } = renderWithProviders(<AdminUsers />, {
      route: "/console/users",
      path: "/console/users",
    });

    await screen.findByText("harbor@provincetown.example");

    server.use(http.post("*/api/v1/admin/users", () => new HttpResponse(null, { status: 409 })));

    await user.type(document.getElementById("au-email") as HTMLInputElement, "harbor@provincetown.example");
    await user.click(screen.getByRole("button", { name: /add admin/i }));

    expect(
      await screen.findByText("That person already has admin access here."),
    ).toBeInTheDocument();
  });

  it("navigates from a list row to the user detail view and reactivates", async () => {
    // A deactivated user (u2) in the list alongside the active one.
    const deactivated = {
      id: "u2",
      email: "former@provincetown.example",
      role: "admin",
      status: "deactivated",
      displayName: null,
      emailVerified: true,
    };

    // Stateful detail status: starts "deactivated", flips to "active" after reactivate.
    let u2Status = "deactivated";
    let reactivateCalled = false;
    server.use(
      http.get("*/api/v1/admin/users", () => HttpResponse.json([anAdmin, deactivated])),
      http.get("*/api/v1/admin/users/u2", () =>
        HttpResponse.json({ ...deactivated, status: u2Status }),
      ),
      http.get("*/api/v1/admin/users/u2/vessels", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/users/u2/insurance", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/users/u2/profile", () => HttpResponse.json({ fields: [], values: {} })),
      http.post("*/api/v1/admin/users/u2/reactivate", () => {
        reactivateCalled = true;
        u2Status = "active";
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const { user } = renderWithProviders(<AdminUsers />, {
      route: "/console/users",
      routes: [
        { path: "/console/users", element: <AdminUsers /> },
        { path: "/console/users/:id", element: <PersonPage mode="admin" /> },
      ],
    });

    // (a) Row → view: click the deactivated user's row, land on its detail.
    const row = await screen.findByText("former@provincetown.example");
    await user.click(row);
    expect((await screen.findAllByText(/blocked/i)).length).toBeGreaterThan(0);

    // (b) Reactivate: the deactivated detail shows a Reactivate button.
    await user.click(screen.getByRole("button", { name: /^unblock$/i }));

    // The POST fired, a success flash shows, and the refetch flips to active —
    // the Deactivate button now appears (status === "active").
    expect(reactivateCalled).toBe(true);
    expect(await screen.findByText("Unblocked.")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /block in my towns/i })).toBeInTheDocument();
  });

  it("filters the directory by role and shows vessel counts", async () => {
    // Capture the role query param so we can assert the Customers filter sends ?role=user.
    let lastRole: string | null = null;
    server.use(
      http.get("*/api/v1/admin/users", ({ request }) => {
        const role = new URL(request.url).searchParams.get("role");
        lastRole = role;
        // "user" → only the boater; otherwise both.
        const rows = role === "user" ? [aBoater] : [anAdmin, aBoater];
        return HttpResponse.json(rows);
      }),
    );

    const { user } = renderWithProviders(<AdminUsers />, {
      route: "/console/users",
      path: "/console/users",
    });

    // Default ("all"): both rows render, each with a vessel count.
    await screen.findByText("harbor@provincetown.example");
    expect(await screen.findByText("boater@provincetown.example")).toBeInTheDocument();
    expect(await screen.findByText(/2 vessels/)).toBeInTheDocument();
    expect(await screen.findByText(/0 vessels/)).toBeInTheDocument();

    // Switch to "Customers" → re-fetch with ?role=user, only the boater remains.
    await user.click(screen.getByRole("button", { name: /^customers$/i }));

    await screen.findByText("boater@provincetown.example");
    await waitFor(() => expect(lastRole).toBe("user"));
    expect(screen.queryByText("harbor@provincetown.example")).not.toBeInTheDocument();
  });

  it("shows a user's vessels on the detail view", async () => {
    const vessel = {
      id: "v1",
      vesselTypeId: "vt1",
      typeName: "Powerboat",
      name: "Sea Otter",
      lengthFt: 24,
      commercial: false,
      fieldValues: {},
    };
    server.use(
      http.get("*/api/v1/admin/users/u3", () => HttpResponse.json(aBoater)),
      http.get("*/api/v1/admin/users/u3/vessels", () => HttpResponse.json([vessel])),
      http.get("*/api/v1/admin/users/u3/insurance", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/users/u3/profile", () => HttpResponse.json({ fields: [], values: {} })),
    );

    renderWithProviders(<PersonPage mode="admin" />, {
      route: "/console/users/u3",
      path: "/console/users/:id",
    });

    expect(await screen.findByText("Sea Otter")).toBeInTheDocument();
    expect(await screen.findByText(/Powerboat/)).toBeInTheDocument();
  });

  it("changes a member's role from the dropdown, and never your own", async () => {
    const me = { ...anAdmin, id: "00000000-0000-0000-0000-000000000001", email: "admin@provincetown.example" };
    let put: { id: string; body: unknown } | null = null;
    server.use(
      http.get("*/api/v1/admin/users", () => HttpResponse.json([me, aBoater])),
      http.put("*/api/v1/admin/users/:id/role", async ({ params, request }) => {
        put = { id: params.id as string, body: await request.json() };
        return HttpResponse.json({ id: params.id, role: "admin" });
      }),
    );
    const { user } = renderWithProviders(<AdminUsers />, { route: "/console/users", path: "/console/users" });

    const boaterRole = await screen.findByRole("combobox", { name: "Role for boater@provincetown.example" });
    expect(boaterRole).toHaveDisplayValue("Customer");
    expect(screen.getByRole("combobox", { name: "Role for admin@provincetown.example" })).toBeDisabled();

    await user.selectOptions(boaterRole, "admin");
    expect(await screen.findByText("boater@provincetown.example is now Admin.")).toBeInTheDocument();
    expect(put).toEqual({ id: "u3", body: { role: "admin" } });
  });

  it("shows the server's reason when a role cannot change", async () => {
    const reason = "This is the last admin. Make another person an admin first.";
    server.use(
      http.get("*/api/v1/admin/users", () => HttpResponse.json([anAdmin])),
      http.put("*/api/v1/admin/users/:id/role", () => HttpResponse.json({ message: reason, field: "role" }, { status: 409 })),
    );
    const { user } = renderWithProviders(<AdminUsers />, { route: "/console/users", path: "/console/users" });

    await user.selectOptions(await screen.findByRole("combobox", { name: "Role for harbor@provincetown.example" }), "user");
    expect(await screen.findByText(reason)).toBeInTheDocument();
  });

  it("leads with the name and the photo, and keeps the email as the quieter line", async () => {
    server.use(
      http.get("*/api/v1/admin/users", () =>
        HttpResponse.json([{ ...anAdmin, photoUpdatedAt: "2026-10-17T12:00:00Z" }, { ...aBoater, displayName: null }]),
      ),
    );
    renderWithProviders(<AdminUsers />, { route: "/console/users", path: "/console/users" });
    const adminRow = await screen.findByRole("link", { name: /Harbor Admin/ });
    expect(adminRow).toHaveTextContent("harbor@provincetown.example");
    const img = screen.getByRole("img", { name: "Photo of Harbor Admin" });
    expect(img.getAttribute("src")).toContain(`/api/v1/admin/users/${anAdmin.id}/photo/image?size=thumb&v=`);
    // A person with no name is named by their email; no photo → initials.
    expect(screen.getByRole("link", { name: /boater@provincetown.example/ })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "No photo of boater@provincetown.example" })).toBeInTheDocument();
  });
});

// Issue #15: a town admin adds a person with a phone number, an email, or both.
describe("AdminUsers: New person", () => {
  const phoneOnly = {
    id: "p1",
    email: "",
    phone: "+15085550142",
    role: "user",
    status: "active",
    displayName: "Test Fisherman 15",
    emailVerified: false,
    vesselCount: 0,
  };
  const field = (label: RegExp | string) => screen.getByLabelText(label);

  it("shows the form with Name, Phone, Email and May buy on account", async () => {
    server.use(http.get("*/api/v1/admin/users", () => HttpResponse.json([aBoater])));
    renderWithProviders(<AdminUsers />, { route: "/console/users", path: "/console/users" });
    await screen.findByText("boater@provincetown.example");
    expect(screen.getByRole("heading", { name: "New person" })).toBeInTheDocument();
    for (const l of ["Name", "Phone", "Email"]) expect(field(l)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "May buy on account" })).not.toBeChecked();
    expect(screen.queryByLabelText(/Account limit/)).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /set a password/i })).not.toBeInTheDocument();
    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });

  it("refuses a name with no phone and no email, with no network call", async () => {
    let posted = 0;
    server.use(
      http.get("*/api/v1/admin/users", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/people", () => { posted++; return HttpResponse.json({}); }),
    );
    const { user } = renderWithProviders(<AdminUsers />, { route: "/console/users", path: "/console/users" });
    await user.type(await screen.findByLabelText("Name"), "Test Fisherman 15");
    await user.click(screen.getByRole("button", { name: "Add person" }));
    expect(await screen.findByText("Enter a phone number or an email address.")).toBeInTheDocument();
    expect(posted).toBe(0);
  });

  it("shows the server's phone error inline", async () => {
    server.use(
      http.get("*/api/v1/admin/users", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/people", () =>
        HttpResponse.json({ message: "Enter a 10-digit phone number, for example 508-555-0142.", field: "phone" }, { status: 400 })),
    );
    const { user } = renderWithProviders(<AdminUsers />, { route: "/console/users", path: "/console/users" });
    await user.type(await screen.findByLabelText("Name"), "Test Fisherman 15");
    await user.type(field("Phone"), "555-0142");
    await user.click(screen.getByRole("button", { name: "Add person" }));
    expect(await screen.findByText("Enter a 10-digit phone number, for example 508-555-0142.")).toBeInTheDocument();
  });

  it("adds a phone-only person on account, collapses the form and shows the person first", async () => {
    let body: unknown = null;
    let people: unknown[] = [aBoater];
    server.use(
      http.get("*/api/v1/admin/users", () => HttpResponse.json(people)),
      http.post("*/api/v1/admin/people", async ({ request }) => {
        body = await request.json();
        people = [aBoater, phoneOnly];
        return HttpResponse.json({ person: phoneOnly, existingAccount: false });
      }),
    );
    const { user } = renderWithProviders(<AdminUsers />, { route: "/console/users", path: "/console/users" });
    await user.type(await screen.findByLabelText("Name"), "Test Fisherman 15");
    await user.type(field("Phone"), "508-555-0142");
    await user.click(screen.getByRole("checkbox", { name: "May buy on account" }));
    await user.type(field(/Account limit/), "500");
    await user.click(screen.getByRole("button", { name: "Add person" }));

    expect(await screen.findByText("Added Test Fisherman 15.")).toBeInTheDocument();
    expect(body).toEqual({ displayName: "Test Fisherman 15", phone: "508-555-0142", accountAllowed: true, accountLimitCents: 50000 });
    // The form folds into a button; the new person is first, with the phone and "no sign-in yet".
    expect(screen.queryByLabelText("Name")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New person" })).toBeInTheDocument();
    const rows = screen.getAllByRole("link");
    expect(rows[0]).toHaveTextContent("Test Fisherman 15");
    expect(rows[0]).toHaveTextContent("(508) 555-0142");
    expect(rows[0]).toHaveTextContent("no sign-in yet");
  });

  it("offers a set-password link only when an email is typed, on by default", async () => {
    let body: Record<string, unknown> = {};
    server.use(
      http.get("*/api/v1/admin/users", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/people", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ person: { ...phoneOnly, displayName: "Email Person", email: "new@x.test" }, existingAccount: false });
      }),
    );
    const { user } = renderWithProviders(<AdminUsers />, { route: "/console/users", path: "/console/users" });
    await user.type(await screen.findByLabelText("Name"), "Email Person");
    await user.type(field("Email"), "new@x.test");
    const box = screen.getByRole("checkbox", { name: "Send a link to set a password" });
    expect(box).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Add person" }));
    await screen.findByText("Added Email Person.");
    expect(body).toEqual({ displayName: "Email Person", email: "new@x.test", sendSetPasswordLink: true });
  });

  it("names the person with the same phone and adds anyway on request", async () => {
    const bodies: Record<string, unknown>[] = [];
    server.use(
      http.get("*/api/v1/admin/users", () => HttpResponse.json([phoneOnly])),
      http.post("*/api/v1/admin/people", async ({ request }) => {
        const b = (await request.json()) as Record<string, unknown>;
        bodies.push(b);
        if (!b.allowDuplicatePhone) {
          return HttpResponse.json({
            message: "A person in this town already has this phone number: Test Fisherman 15. Open that person, or add this one anyway.",
            field: "phone",
          }, { status: 409 });
        }
        return HttpResponse.json({ person: { ...phoneOnly, id: "p2", displayName: "Test Fisherman 15 Wife" }, existingAccount: false });
      }),
    );
    const { user } = renderWithProviders(<AdminUsers />, { route: "/console/users", path: "/console/users" });
    await user.type(await screen.findByLabelText("Name"), "Test Fisherman 15 Wife");
    await user.type(field("Phone"), "508-555-0142");
    await user.click(screen.getByRole("button", { name: "Add person" }));
    expect(await screen.findByText(/already has this phone number: Test Fisherman 15\./)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add anyway" }));
    expect(await screen.findByText("Added Test Fisherman 15 Wife.")).toBeInTheDocument();
    expect(bodies[1]).toMatchObject({ allowDuplicatePhone: true });
  });

  it("says when the email already has an account", async () => {
    server.use(
      http.get("*/api/v1/admin/users", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/people", () => HttpResponse.json({ person: { ...phoneOnly, email: "old@x.test" }, existingAccount: true })),
    );
    const { user } = renderWithProviders(<AdminUsers />, { route: "/console/users", path: "/console/users" });
    await user.type(await screen.findByLabelText("Name"), "Old Account");
    await user.type(field("Email"), "old@x.test");
    await user.click(screen.getByRole("button", { name: "Add person" }));
    expect(await screen.findByText("This email already has an account. We added it to your town.")).toBeInTheDocument();
  });

  it("is hidden at the root, where the platform adds admins", async () => {
    server.use(http.get("*/api/v1/admin/users", () => HttpResponse.json([])));
    renderWithProviders(<AdminUsers />, { apex: true, route: "/console/users", path: "/console/users" });
    await screen.findByLabelText(/Municipality/i);
    expect(screen.queryByRole("heading", { name: "New person" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add person" })).not.toBeInTheDocument();
  });

  it("labels a person with no name and no email by the phone", async () => {
    server.use(http.get("*/api/v1/admin/users", () =>
      HttpResponse.json([{ ...phoneOnly, displayName: null }])));
    renderWithProviders(<AdminUsers />, { route: "/console/users", path: "/console/users" });
    expect(await screen.findByRole("link", { name: /\(508\) 555-0142/ })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: /Role for \(508\) 555-0142/ })).toBeInTheDocument();
  });
});

describe("AdminUsers two-factor kinds (#635)", () => {
  it("shows which kinds of second factor each person has, never a label", async () => {
    server.use(
      http.get("*/api/v1/admin/users", () =>
        HttpResponse.json([
          { ...anAdmin, twoFactorKinds: ["passkey", "totp"] },
          { ...aBoater, twoFactorKinds: [] },
        ]),
      ),
    );
    renderWithProviders(<AdminUsers />, { route: "/console/users", path: "/console/users" });
    expect(await screen.findByText(/Two-factor: Passkey, Authenticator app/)).toBeInTheDocument();
    expect(screen.getByText(/No two-factor/)).toBeInTheDocument();
  });
});
