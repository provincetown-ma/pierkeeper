import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import AdminVesselTypes from "./AdminVesselTypes";
import { renderWithProviders, screen } from "../test/renderWithProviders";
import { server } from "../test/server";

// A built-in Powerboat type with two fields (one built-in registration field, one
// custom engine field) + insurance settings.
const powerboat = {
  id: "1",
  name: "Powerboat",
  slug: "powerboat",
  position: 0,
  builtIn: true,
  active: true,
  insuranceShow: "always",
  insuranceRequired: "required_if_commercial",
  vesselCount: 2,
  fields: [
    {
      key: "registration_number",
      label: "Registration number",
      type: "text",
      show: "always",
      requirement: "required_to_submit",
      builtIn: true,
    },
    {
      key: "engine_make",
      label: "Engine make",
      type: "text",
      show: "always",
      requirement: "optional",
      builtIn: false,
    },
  ],
};

const tallShip = {
  id: "2",
  name: "Tall ship",
  slug: "tall-ship",
  position: 1,
  builtIn: false,
  active: true,
  insuranceShow: "commercial",
  insuranceRequired: "optional",
  vesselCount: 0,
  fields: [],
};

const catalog = {
  types: [powerboat, tallShip],
  builtInFields: [
    { key: "color", label: "Color", type: "text" },
    { key: "beam_ft", label: "Beam (ft)", type: "number" },
  ],
};

const detailRoutes = [
  { path: "/console/vessel-types", element: <AdminVesselTypes /> },
  { path: "/console/vessel-types/:slug", element: <AdminVesselTypes /> },
];

function listHandler() {
  return http.get("*/api/v1/admin/vessel-types", () => HttpResponse.json(catalog));
}
function bySlugHandler() {
  return http.get("*/api/v1/admin/vessel-types/by-slug/:slug", ({ params }) => {
    const t = catalog.types.find((x) => x.slug === params.slug);
    return t ? HttpResponse.json(t) : new HttpResponse(null, { status: 404 });
  });
}

describe("AdminVesselTypes", () => {
  it("opens the builder when a type row is clicked", async () => {
    server.use(listHandler(), bySlugHandler());

    const { user } = renderWithProviders(<></>, {
      route: "/console/vessel-types",
      routes: detailRoutes,
    });

    await user.click(await screen.findByText("Powerboat"));

    await screen.findByRole("heading", { name: /edit vessel type/i });
    expect((document.getElementById("vt-name") as HTMLInputElement).value).toBe("Powerboat");
    // Its fields are shown.
    expect(await screen.findByDisplayValue("Engine make")).toBeInTheDocument();
    expect(screen.getByText("Registration number")).toBeInTheDocument();
  });

  it("PUTs a field's updated requirement and returns to the list", async () => {
    let putBody: { fields?: Array<{ key?: string; requirement?: string }> } | null = null;
    server.use(
      listHandler(),
      bySlugHandler(),
      http.put("*/api/v1/admin/vessel-types/:id", async ({ request }) => {
        putBody = (await request.json()) as typeof putBody;
        return HttpResponse.json(powerboat, { status: 200 });
      }),
    );

    const { user } = renderWithProviders(<></>, {
      route: "/console/vessel-types",
      routes: detailRoutes,
    });

    await user.click(await screen.findByText("Powerboat"));
    await screen.findByRole("heading", { name: /edit vessel type/i });

    // Change the built-in registration_number field's Required selector to Optional.
    const reqSelect = document.getElementById(
      "vt-field-0-requirement",
    ) as HTMLSelectElement;
    await user.selectOptions(reqSelect, "optional");

    await user.click(screen.getByRole("button", { name: /save changes/i }));

    expect(await screen.findByText("Vessel type saved.")).toBeInTheDocument();
    // Back to the list: the New button reappears and the form is gone.
    expect(
      await screen.findByRole("button", { name: /new vessel type/i }),
    ).toBeInTheDocument();
    expect(document.getElementById("vt-name")).toBeNull();

    expect(putBody).not.toBeNull();
    const reg = putBody!.fields!.find((f) => f.key === "registration_number");
    expect(reg).toBeTruthy();
    expect(reg!.requirement).toBe("optional");
  });

  it("POSTs a new custom type and returns to the list", async () => {
    let posted = false;
    server.use(
      listHandler(),
      bySlugHandler(),
      http.post("*/api/v1/admin/vessel-types", () => {
        posted = true;
        return HttpResponse.json({ ...tallShip, id: "9", slug: "dinghy" }, { status: 200 });
      }),
    );

    const { user } = renderWithProviders(<></>, {
      route: "/console/vessel-types",
      routes: detailRoutes,
    });

    await user.click(await screen.findByRole("button", { name: /new vessel type/i }));
    await user.type(document.getElementById("vt-name") as HTMLInputElement, "Dinghy");

    // Add a custom field and give it a label.
    await user.click(screen.getByRole("button", { name: /add custom field/i }));
    await user.type(
      document.getElementById("vt-field-0-label") as HTMLInputElement,
      "Sail number",
    );

    await user.click(screen.getByRole("button", { name: /create vessel type/i }));

    expect(await screen.findByText("Vessel type saved.")).toBeInTheDocument();
    expect(posted).toBe(true);
    expect(
      await screen.findByRole("button", { name: /new vessel type/i }),
    ).toBeInTheDocument();
    expect(document.getElementById("vt-name")).toBeNull();
  });
});
