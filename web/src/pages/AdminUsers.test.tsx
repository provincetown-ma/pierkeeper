import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import AdminUsers from "./AdminUsers";
import { renderWithProviders, screen } from "../test/renderWithProviders";
import { server } from "../test/server";

// A minimal admin-user row (server list shape) for the GET /admin/users fixture.
const anAdmin = {
  id: "u1",
  email: "harbor@provincetown.example",
  role: "admin",
  status: "active",
  displayName: "Harbor Admin",
  emailVerified: true,
};

describe("AdminUsers", () => {
  it("creates an admin and flashes success", async () => {
    // The default identity is a tenant admin, so the page loads /admin/users on mount.
    server.use(http.get("*/api/v1/admin/users", () => HttpResponse.json([anAdmin])));

    const { user } = renderWithProviders(<AdminUsers />, {
      route: "/admin/users",
      path: "/admin/users",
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
      route: "/admin/users",
      path: "/admin/users",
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

  it("shows an inline email error on a 409 conflict", async () => {
    server.use(http.get("*/api/v1/admin/users", () => HttpResponse.json([anAdmin])));

    const { user } = renderWithProviders(<AdminUsers />, {
      route: "/admin/users",
      path: "/admin/users",
    });

    await screen.findByText("harbor@provincetown.example");

    server.use(http.post("*/api/v1/admin/users", () => new HttpResponse(null, { status: 409 })));

    await user.type(document.getElementById("au-email") as HTMLInputElement, "harbor@provincetown.example");
    await user.click(screen.getByRole("button", { name: /add admin/i }));

    expect(
      await screen.findByText("That email already has an account in this municipality."),
    ).toBeInTheDocument();
  });
});
