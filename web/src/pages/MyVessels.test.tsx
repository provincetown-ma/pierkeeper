import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw/http";
import MyVessels from "./MyVessels";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

// Two seeded vessel types: a Powerboat (a required-always registration field + a
// commercial-only required select, with always-shown insurance that's required when
// commercial) and a minimal Kayak. The default /auth/me is logged in.
const powerboat = {
  id: "vt-power",
  name: "Powerboat",
  slug: "powerboat",
  insuranceShow: "always",
  insuranceRequired: "required_if_commercial",
  fields: [
    {
      key: "registration_number",
      label: "Registration #",
      type: "text",
      show: "always",
      requirement: "required_to_submit",
    },
    {
      key: "commercial_use",
      label: "Commercial use",
      type: "select",
      show: "commercial",
      requirement: "required_to_submit",
      options: ["fishing", "charter", "passenger", "rental", "other"],
    },
    { key: "year", label: "Year", type: "number", show: "always", requirement: "optional" },
  ],
};

const kayak = {
  id: "vt-kayak",
  name: "Kayak / Canoe / Paddleboard",
  slug: "kayak",
  insuranceShow: "always",
  insuranceRequired: "required_if_commercial",
  fields: [],
};

// `extra` handlers are registered FIRST so they take precedence over these defaults
// (MSW resolves the earliest matching runtime handler).
function mountHandlers(extra: Parameters<typeof server.use> = []) {
  server.use(
    ...extra,
    http.get("*/api/v1/vessel-types", () => HttpResponse.json([powerboat, kayak])),
    http.get("*/api/v1/vessels/mine", () => HttpResponse.json([])),
    http.get("*/api/v1/insurance-policies/mine", () => HttpResponse.json([])),
  );
}

describe("MyVessels", () => {
  it("adds a vessel: type select reveals fields, length is required, then it lists", async () => {
    const created = {
      id: "v1",
      vesselTypeId: "vt-power",
      typeName: "Powerboat",
      name: "Sea Otter",
      lengthFt: 22,
      commercial: false,
      fieldValues: { registration_number: "MA1234" },
    };
    // Empty until the POST succeeds, then the refetch returns the new vessel.
    let saved = false;
    mountHandlers([
      http.post("*/api/v1/vessels", () => {
        saved = true;
        return HttpResponse.json(created, { status: 200 });
      }),
      http.get("*/api/v1/vessels/mine", () =>
        HttpResponse.json(saved ? [created] : []),
      ),
    ]);

    const { user } = renderWithProviders(<MyVessels />, {
      route: "/account/vessels",
      routes: [
        { path: "/account/vessels", element: <MyVessels /> },
        { path: "/account/vessels/:id", element: <div>Vessel page</div> },
      ],
    });

    // Wait past the loading spinner.
    await screen.findByRole("button", { name: /add a vessel/i });
    await user.click(screen.getByRole("button", { name: /add a vessel/i }));

    // Pick the Powerboat type → its always-shown registration field appears.
    const typeSelect = (await screen.findByLabelText(/vessel type/i)) as HTMLSelectElement;
    await user.selectOptions(typeSelect, "vt-power");
    await waitFor(() =>
      expect(document.getElementById("vessel-field-registration_number")).not.toBeNull(),
    );

    // Submit with no length → inline error.
    await user.click(screen.getByRole("button", { name: /save vessel/i }));
    expect(await screen.findByText(/length .*required/i)).toBeInTheDocument();

    // Fill length + registration, then submit → POST fires → the new vessel's page opens,
    // so the person can add photos at once.
    await user.type(screen.getByLabelText(/length/i), "22");
    await user.type(
      document.getElementById("vessel-field-registration_number") as HTMLInputElement,
      "MA1234",
    );
    await user.click(screen.getByRole("button", { name: /save vessel/i }));

    await waitFor(() => expect(saved).toBe(true));
    expect(await screen.findByText("Vessel page")).toBeInTheDocument();
  });

  it("commercial reveals the conditional field + required insurance picker", async () => {
    mountHandlers();

    const { user } = renderWithProviders(<MyVessels />, {
      route: "/account/vessels",
      routes: [{ path: "/account/vessels", element: <MyVessels /> }],
    });

    await screen.findByRole("button", { name: /add a vessel/i });
    await user.click(screen.getByRole("button", { name: /add a vessel/i }));

    const typeSelect = (await screen.findByLabelText(/vessel type/i)) as HTMLSelectElement;
    await user.selectOptions(typeSelect, "vt-power");

    // Check "commercial" → the commercial_use field AND the insurance picker appear.
    await user.click(screen.getByLabelText(/used commercially/i));
    await waitFor(() =>
      expect(document.getElementById("vessel-field-commercial_use")).not.toBeNull(),
    );
    expect(await screen.findByLabelText(/insurance policy/i)).toBeInTheDocument();

    // Submit without filling them (and no length) → inline errors.
    await user.click(screen.getByRole("button", { name: /save vessel/i }));
    expect(await screen.findByText(/please fix the highlighted fields/i)).toBeInTheDocument();
    // Insurance is required (commercial + required_if_commercial) → its error shows.
    expect(await screen.findByText(/insurance .*required/i)).toBeInTheDocument();
  });

  it("lists each vessel as a link to its page, with its profile photo or a placeholder", async () => {
    const withPhoto = {
      id: "v9",
      vesselTypeId: "vt-power",
      typeName: "Powerboat",
      name: "Old Salt",
      lengthFt: 30,
      commercial: false,
      fieldValues: {},
      heroPhotoId: "p1",
    };
    const noPhoto = { ...withPhoto, id: "v10", name: "Lil Yak", typeName: "Kayak / Canoe / Paddleboard", heroPhotoId: null };
    mountHandlers([http.get("*/api/v1/vessels/mine", () => HttpResponse.json([withPhoto, noPhoto]))]);

    renderWithProviders(<MyVessels />, {
      route: "/account/vessels",
      routes: [{ path: "/account/vessels", element: <MyVessels /> }],
    });

    expect(await screen.findByRole("link", { name: /Old Salt/ })).toHaveAttribute("href", "/account/vessels/v9");
    expect(screen.getByRole("link", { name: /Lil Yak/ })).toHaveAttribute("href", "/account/vessels/v10");
    expect(screen.getByRole("img", { name: "Photo of Old Salt" }).getAttribute("src")).toContain(
      "/api/v1/vessels/v9/photos/p1/image?size=thumb",
    );
    expect(screen.getByRole("img", { name: "No photo of Lil Yak" })).toBeInTheDocument();
    // The details and the remove action live on the vessel page now.
    expect(screen.queryByRole("button", { name: /^edit$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^delete$/i })).not.toBeInTheDocument();
  });
});
