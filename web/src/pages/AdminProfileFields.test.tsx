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

  it("toggles a built-in field's requirement and autosaves at once", async () => {
    const puts: Array<{ fields?: Array<{ key?: string; requirement?: string }> }> = [];
    server.use(
      loadHandler(),
      http.put("*/api/v1/admin/profile-fields", async ({ request }) => {
        const body = (await request.json()) as { fields?: Array<{ key?: string; requirement?: string }> };
        puts.push(body);
        return HttpResponse.json(schema, { status: 200 });
      }),
    );
    const { user } = renderWithProviders(<AdminProfileFields />, {
      route: "/console/profile-fields",
    });

    await screen.findByText("Full name");
    expect(screen.queryByRole("button", { name: /^save$/i })).toBeNull();

    // Flip the built-in mailing_address (position 1) from optional → required.
    const reqSelect = document.getElementById("pf-field-1-requirement") as HTMLSelectElement;
    await user.selectOptions(reqSelect, "required_to_submit");

    expect(await screen.findByText("Saved ✓")).toBeInTheDocument();
    expect(puts).toHaveLength(1);
    const addr = puts[0]!.fields!.find((f) => f.key === "mailing_address");
    expect(addr!.requirement).toBe("required_to_submit");
  });

  it("adds a custom field, debounces typing, backfills its key, and flushes on blur", async () => {
    const puts: Array<{ fields?: Array<{ key?: string; label?: string }> }> = [];
    server.use(
      loadHandler(),
      http.put("*/api/v1/admin/profile-fields", async ({ request }) => {
        const body = (await request.json()) as { fields?: Array<{ key?: string; label?: string }> };
        puts.push(body);
        return HttpResponse.json(
          {
            ...schema,
            fields: [
              ...schema.fields,
              {
                key: "emergency_contact",
                label: "Emergency contact",
                type: "text",
                requirement: "optional",
                builtIn: false,
                position: 3,
              },
            ],
          },
          { status: 200 },
        );
      }),
    );
    const { user } = renderWithProviders(<AdminProfileFields />, {
      route: "/console/profile-fields",
    });

    await screen.findByText("Full name");

    // Empty label does not autosave yet.
    await user.click(screen.getByRole("button", { name: /add custom field/i }));
    expect(puts).toHaveLength(0);

    // Typing schedules debounce; blur flushes immediately.
    await user.type(document.getElementById("pf-field-3-label") as HTMLInputElement, "Emergency contact");
    expect(screen.getByText("Changes waiting to be saved")).toBeInTheDocument();
    expect(puts).toHaveLength(0);
    await user.tab();

    expect(await screen.findByText("Saved ✓")).toBeInTheDocument();
    expect(puts).toHaveLength(1);
    expect(puts[0]!.fields!.some((f) => f.label === "Emergency contact")).toBe(true);

    // A follow-up change uses the backfilled server key rather than an empty key.
    await user.selectOptions(document.getElementById("pf-field-3-requirement") as HTMLSelectElement, "required_to_approve");
    await waitFor(() => expect(puts).toHaveLength(2));
    expect(puts[1]!.fields![3]?.key).toBe("emergency_contact");
  });

  it("adds a built-in field from the catalog menu and autosaves at once", async () => {
    const puts: Array<{ fields?: Array<{ key?: string }> }> = [];
    server.use(
      loadHandler(),
      http.put("*/api/v1/admin/profile-fields", async ({ request }) => {
        const body = (await request.json()) as { fields?: Array<{ key?: string }> };
        puts.push(body);
        return HttpResponse.json(schema, { status: 200 });
      }),
    );
    const { user } = renderWithProviders(<AdminProfileFields />, {
      route: "/console/profile-fields",
    });

    await screen.findByText("Full name");

    await user.selectOptions(screen.getByLabelText(/add built-in field/i), "phone");
    await user.click(screen.getByRole("button", { name: /^add built-in$/i }));

    expect(await screen.findByText("Saved ✓")).toBeInTheDocument();
    expect(puts).toHaveLength(1);
    expect(puts[0]!.fields!.some((f) => f.key === "phone")).toBe(true);
  });

  it("autosaves debounced edits, reordering, removal, and document config", async () => {
    const puts: Array<{
      fields?: Array<{ key?: string; label?: string; type?: string; config?: { expires?: boolean; instructions?: string } }>;
    }> = [];
    server.use(
      loadHandler(),
      http.put("*/api/v1/admin/profile-fields", async ({ request }) => {
        const body = (await request.json()) as (typeof puts)[number];
        puts.push(body);
        return HttpResponse.json(schema, { status: 200 });
      }),
    );
    const { user } = renderWithProviders(<AdminProfileFields />, {
      route: "/console/profile-fields",
    });

    await screen.findByText("Full name");

    // Debounced typing save without blur.
    const labelInput = document.getElementById("pf-field-2-label") as HTMLInputElement;
    await user.clear(labelInput);
    await user.type(labelInput, "Residency status");
    expect(screen.getByText("Changes waiting to be saved")).toBeInTheDocument();
    expect(puts).toHaveLength(0);
    await waitFor(() => expect(puts).toHaveLength(1), { timeout: 2500 });
    expect(puts[0]!.fields![2]?.label).toBe("Residency status");
    expect(await screen.findByText("Saved ✓")).toBeInTheDocument();

    // Switch custom field to document and update options + instructions.
    await user.selectOptions(screen.getByLabelText("Field type"), "document");
    await waitFor(() => expect(puts).toHaveLength(2));
    await user.click(screen.getByLabelText("Collect expiry date"));
    await waitFor(() => expect(puts).toHaveLength(3));
    expect(puts[2]!.fields![2]?.config?.expires).toBe(true);
    await user.type(screen.getByPlaceholderText(/instructions \/ help text/i), "Upload ID");
    await user.tab();
    await waitFor(() => expect(puts).toHaveLength(4));
    expect(puts[3]!.fields![2]?.config?.instructions).toBe("Upload ID");

    // Reorder field 2 up and remove it.
    const upButtons = screen.getAllByRole("button", { name: "↑" });
    await user.click(upButtons[2]);
    await waitFor(() => expect(puts).toHaveLength(5));
    expect(puts[4]!.fields!.map((f) => f.key)).toEqual(["full_name", "boater_status", "mailing_address"]);

    await user.click(screen.getByRole("button", { name: /^remove$/i }));
    await waitFor(() => expect(puts).toHaveLength(6));
    expect(puts[5]!.fields!.map((f) => f.key)).toEqual(["full_name", "mailing_address"]);
  });

  it("pauses autosave on invalid drafts while preserving input, and recovers from errors via Retry", async () => {
    let failMode: "none" | "400" | "500" = "none";
    const puts: Array<{ fields?: Array<{ label?: string }> }> = [];
    server.use(
      loadHandler(),
      http.put("*/api/v1/admin/profile-fields", async ({ request }) => {
        const body = (await request.json()) as { fields?: Array<{ label?: string }> };
        puts.push(body);
        if (failMode === "400") {
          return HttpResponse.json({ message: "Duplicate option.", field: "field.2.options" }, { status: 400 });
        }
        if (failMode === "500") {
          return HttpResponse.json({ message: "Could not update profile fields." }, { status: 500 });
        }
        return HttpResponse.json(schema, { status: 200 });
      }),
    );
    const { user } = renderWithProviders(<AdminProfileFields />, {
      route: "/console/profile-fields",
    });

    await screen.findByText("Full name");

    // Clearing custom field label clears pending state, shows inline error, and skips PUT.
    const labelInput = document.getElementById("pf-field-2-label") as HTMLInputElement;
    await user.type(labelInput, "?");
    expect(screen.getByText("Changes waiting to be saved")).toBeInTheDocument();
    await user.clear(labelInput);
    expect(await screen.findByText("Label is required.")).toBeInTheDocument();
    expect(screen.queryByText("Changes waiting to be saved")).toBeNull();
    expect(labelInput.value).toBe("");
    await user.tab();
    expect(puts).toHaveLength(0);

    // Fix label, but simulate a server 400 with field error + Retry.
    failMode = "400";
    await user.type(labelInput, "Residency");
    await user.tab();
    expect(await screen.findAllByText("Duplicate option.")).toHaveLength(2);
    expect(puts).toHaveLength(1);

    failMode = "500";
    await user.click(screen.getByRole("button", { name: /^retry$/i }));
    expect(await screen.findByText("Could not update profile fields.")).toBeInTheDocument();
    expect(puts).toHaveLength(2);

    failMode = "none";
    await user.click(screen.getByRole("button", { name: /^retry$/i }));
    expect(await screen.findByText("Saved ✓")).toBeInTheDocument();
    expect(puts).toHaveLength(3);
  });

  it("shows an inline error when initial load fails", async () => {
    server.use(
      http.get("*/api/v1/admin/profile-fields", () => new HttpResponse(null, { status: 500 })),
    );
    renderWithProviders(<AdminProfileFields />, {
      route: "/console/profile-fields",
    });

    expect(await screen.findByText("Couldn't load the applicant fields. Please try again.")).toBeInTheDocument();
  });

  it("shows an inline field error on a sensitive custom field 400 and clears it once renamed", async () => {
    let allow = false;
    server.use(
      loadHandler(),
      http.put("*/api/v1/admin/profile-fields", () => {
        if (!allow) {
          return HttpResponse.json(
            { message: "Custom fields cannot collect Social Security numbers.", field: "field.3.label" },
            { status: 400 },
          );
        }
        return HttpResponse.json(schema, { status: 200 });
      }),
    );

    const { user } = renderWithProviders(<AdminProfileFields />, {
      route: "/console/profile-fields",
    });

    await screen.findByText("Full name");
    await user.click(screen.getByRole("button", { name: /add custom field/i }));
    const newInput = document.getElementById("pf-field-3-label") as HTMLInputElement;
    await user.type(newInput, "SSN");
    await user.tab();

    expect(await screen.findAllByText("Custom fields cannot collect Social Security numbers.")).toHaveLength(2);
    expect(newInput).toHaveClass("border-red-400");

    allow = true;
    await user.clear(newInput);
    await user.type(newInput, "Harbor card");
    await user.tab();
    expect(await screen.findByText("Saved ✓")).toBeInTheDocument();
    expect(screen.queryByText("Custom fields cannot collect Social Security numbers.")).toBeNull();
  });
});
