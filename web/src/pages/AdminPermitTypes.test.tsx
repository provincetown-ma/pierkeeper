import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import AdminPermitTypes from "./AdminPermitTypes";
import { renderWithProviders, screen } from "../test/renderWithProviders";
import { server } from "../test/server";

// A minimal valid PermitType (server read shape) for the list fixture.
const aPermitType = {
  id: "1",
  name: "Kayak rack",
  slug: "kayak-rack",
  description: "",
  priceCents: 12000,
  glCode: "4200-KAYAK",
  active: true,
  billingPeriod: "annual",
  spatialMode: "none",
  waitlistMode: "none",
  capacityMode: "unlimited",
  capacity: 0,
  waitlistAutoOffer: false,
  sold: 0,
  waitlistCount: 0,
  fields: [],
  spots: [],
};

// The page fetches GET /map on mount (for the editor center); answer it so MSW
// reports no unhandled requests.
const mapHandler = http.get("*/api/v1/map", () => HttpResponse.json({ settings: {} }));

// Fill the three required identity inputs with valid values.
async function fillRequired(user: ReturnType<typeof renderWithProviders>["user"]) {
  await user.type(document.getElementById("pt-name") as HTMLInputElement, "Dock slip");
  await user.type(document.getElementById("pt-glCode") as HTMLInputElement, "4300-DOCK");
  await user.type(document.getElementById("pt-priceDollars") as HTMLInputElement, "150");
}

describe("AdminPermitTypes", () => {
  it("shows field-level validation for an invalid slug", async () => {
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([aPermitType])),
      mapHandler,
    );

    const { user } = renderWithProviders(<AdminPermitTypes />, {
      route: "/admin/permit-types",
      path: "/admin/permit-types",
    });

    // List content renders.
    await screen.findByText("Kayak rack");

    // Open the builder.
    await user.click(screen.getByRole("button", { name: /new permit type/i }));

    // Valid required fields, but a syntactically invalid slug → a custom (not
    // native-required) validation failure the handler owns.
    await fillRequired(user);
    await user.type(document.getElementById("pt-slug") as HTMLInputElement, "Bad Slug!");

    await user.click(screen.getByRole("button", { name: /create permit type/i }));

    expect(
      await screen.findByText("Use lowercase letters, numbers, and hyphens."),
    ).toBeInTheDocument();
    expect(await screen.findByText("Please fix the highlighted fields.")).toBeInTheDocument();
  });

  it("flashes success when a permit type saves", async () => {
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/permit-types", () =>
        HttpResponse.json({ ...aPermitType, id: "2", slug: "dock-slip" }, { status: 200 }),
      ),
      mapHandler,
    );

    const { user } = renderWithProviders(<AdminPermitTypes />, {
      route: "/admin/permit-types",
      path: "/admin/permit-types",
    });

    await user.click(await screen.findByRole("button", { name: /new permit type/i }));
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: /create permit type/i }));

    expect(await screen.findByText("Permit type saved.")).toBeInTheDocument();
  });

  it("shows an inline slug error on a 409 conflict", async () => {
    server.use(
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json([])),
      http.post("*/api/v1/admin/permit-types", () => new HttpResponse(null, { status: 409 })),
      mapHandler,
    );

    const { user } = renderWithProviders(<AdminPermitTypes />, {
      route: "/admin/permit-types",
      path: "/admin/permit-types",
    });

    await user.click(await screen.findByRole("button", { name: /new permit type/i }));
    await fillRequired(user);
    await user.click(screen.getByRole("button", { name: /create permit type/i }));

    expect(
      await screen.findByText("That link is already taken — pick another."),
    ).toBeInTheDocument();
  });
});
