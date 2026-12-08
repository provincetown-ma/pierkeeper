import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import AdminProfileFields from "./AdminProfileFields";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

// The tenant-wide applicant-profile schema: two built-in fields (full_name required text,
// mailing_address optional address) + one custom select. Plus a catalog of built-ins not
// yet on the schema (phone).
const schema = {
  fields: [
    {
      key: "full_name",
      label: "Full name",
      type: "text",
      requirement: "required_to_submit",
      builtIn: true,
      position: 0,
    },
    {
      key: "mailing_address",
      label: "Mailing address",
      type: "address",
      requirement: "optional",
      builtIn: true,
      position: 1,
    },
    {
      key: "boater_status",
      label: "Resident?",
      type: "select",
      requirement: "optional",
      options: ["Resident", "Non-resident"],
      builtIn: false,
      position: 2,
    },
  ],
  builtInFields: [
    { key: "phone", label: "Phone", type: "text", requirement: "optional", builtIn: true },
  ],
};

function loadHandler() {
  return http.get("*/api/v1/admin/profile-fields", () => HttpResponse.json(schema));
}

describe("AdminProfileFields", () => {
  it("renders the seeded fields; a built-in has no delete and a read-only label", async () => {
    server.use(loadHandler());
    renderWithProviders(<AdminProfileFields />, { route: "/console/profile-fields" });

    // Built-in fields render their label as read-only text (not an editable input).
    expect(await screen.findByText("Full name")).toBeInTheDocument();
    expect(screen.getByText("Mailing address")).toBeInTheDocument();
    // The custom field's label is an editable input.
    expect(screen.getByDisplayValue("Resident?")).toBeInTheDocument();

    // Built-in fields don't show a remove control; the custom one does.
    const removes = screen.getAllByRole("button", { name: /remove/i });
    expect(removes).toHaveLength(1);
  });

  it("toggles a built-in field's requirement and PUTs the schema", async () => {
    let putBody: { fields?: Array<{ key?: string; requirement?: string }> } | null = null;
    server.use(
      loadHandler(),
      http.put("*/api/v1/admin/profile-fields", async ({ request }) => {
        putBody = (await request.json()) as typeof putBody;
        return HttpResponse.json(schema, { status: 200 });
      }),
    );
    const { user } = renderWithProviders(<AdminProfileFields />, {
      route: "/console/profile-fields",
    });

    await screen.findByText("Full name");

    // Flip the built-in mailing_address (position 1) from optional → required.
    const reqSelect = document.getElementById("pf-field-1-requirement") as HTMLSelectElement;
    await user.selectOptions(reqSelect, "required_to_submit");

    await user.click(screen.getByRole("button", { name: /save/i }));

    expect(await screen.findByText(/saved/i)).toBeInTheDocument();
    await waitFor(() => expect(putBody).not.toBeNull());
    const addr = putBody!.fields!.find((f) => f.key === "mailing_address");
    expect(addr!.requirement).toBe("required_to_submit");
  });

  it("adds a custom field and PUTs it", async () => {
    let putBody: { fields?: Array<{ key?: string; label?: string }> } | null = null;
    server.use(
      loadHandler(),
      http.put("*/api/v1/admin/profile-fields", async ({ request }) => {
        putBody = (await request.json()) as typeof putBody;
        return HttpResponse.json(schema, { status: 200 });
      }),
    );
    const { user } = renderWithProviders(<AdminProfileFields />, {
      route: "/console/profile-fields",
    });

    await screen.findByText("Full name");

    await user.click(screen.getByRole("button", { name: /add custom field/i }));
    // The new field's label input is the last field row (index 3).
    await user.type(document.getElementById("pf-field-3-label") as HTMLInputElement, "Emergency contact");

    await user.click(screen.getByRole("button", { name: /save/i }));

    expect(await screen.findByText(/saved/i)).toBeInTheDocument();
    await waitFor(() => expect(putBody).not.toBeNull());
    expect(putBody!.fields!.some((f) => f.label === "Emergency contact")).toBe(true);
  });

  it("adds a built-in field from the catalog menu", async () => {
    let putBody: { fields?: Array<{ key?: string }> } | null = null;
    server.use(
      loadHandler(),
      http.put("*/api/v1/admin/profile-fields", async ({ request }) => {
        putBody = (await request.json()) as typeof putBody;
        return HttpResponse.json(schema, { status: 200 });
      }),
    );
    const { user } = renderWithProviders(<AdminProfileFields />, {
      route: "/console/profile-fields",
    });

    await screen.findByText("Full name");

    await user.selectOptions(screen.getByLabelText(/add built-in field/i), "phone");
    await user.click(screen.getByRole("button", { name: /^add built-in$/i }));
    await user.click(screen.getByRole("button", { name: /save/i }));

    expect(await screen.findByText(/saved/i)).toBeInTheDocument();
    await waitFor(() => expect(putBody).not.toBeNull());
    expect(putBody!.fields!.some((f) => f.key === "phone")).toBe(true);
  });
});
