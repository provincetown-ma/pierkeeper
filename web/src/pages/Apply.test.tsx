import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import Apply from "./Apply";
import { renderWithProviders, screen } from "../test/renderWithProviders";
import { server } from "../test/server";

// One active, non-mooring permit type with a single required text field. spatialMode
// "none" so there's no spot picker; the default /auth/me is an admin (logged in), so
// no email input shows — the required custom field is the validation target.
const aType = {
  id: "t1",
  name: "Kayak rack",
  slug: "kayak-rack",
  description: "Seasonal kayak storage.",
  priceCents: 5000,
  billingPeriod: "seasonal",
  spatialMode: "none",
  waitlistMode: "none",
  capacityMode: "unlimited",
  soldOut: false,
  state: "open",
  fields: [{ id: "f1", label: "Boat name", type: "text", required: true }],
  spots: [],
};

describe("Apply", () => {
  it("blocks submit with an inline error when a required field is empty", async () => {
    server.use(http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([aType])));

    const { user } = renderWithProviders(<Apply />, { route: "/apply", path: "/apply" });

    // Wait past the loading spinner for the type to render, then open its form.
    await screen.findByText("Kayak rack");
    await user.click(screen.getByRole("button", { name: /^apply$/i }));

    // Submit without filling the required "Boat name" field.
    await user.click(screen.getByRole("button", { name: /submit application/i }));

    expect(await screen.findByText("This field is required.")).toBeInTheDocument();
    expect(await screen.findByText("Please fix the highlighted fields.")).toBeInTheDocument();
  });

  it("submits and shows the success body when the required field is filled", async () => {
    server.use(
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([aType])),
      http.post("*/api/v1/applications", () =>
        HttpResponse.json({ id: "a1", status: "submitted" }, { status: 200 }),
      ),
    );

    const { user } = renderWithProviders(<Apply />, { route: "/apply", path: "/apply" });

    await screen.findByText("Kayak rack");
    await user.click(screen.getByRole("button", { name: /^apply$/i }));

    await user.type(document.getElementById("apply-field-f1") as HTMLInputElement, "Sea Otter");
    await user.click(screen.getByRole("button", { name: /submit application/i }));

    expect(
      await screen.findByText(/Application submitted — we'll email you as it's reviewed\./),
    ).toBeInTheDocument();
  });
});
