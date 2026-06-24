import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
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
      routes: [{ path: "/account/vessels", element: <MyVessels /> }],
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

    // Fill length + registration, then submit → POST fires → back to the list.
    await user.type(screen.getByLabelText(/length/i), "22");
    await user.type(
      document.getElementById("vessel-field-registration_number") as HTMLInputElement,
      "MA1234",
    );
    await user.click(screen.getByRole("button", { name: /save vessel/i }));

    expect(await screen.findByText("Sea Otter")).toBeInTheDocument();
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

  it("edits a vessel with a saved number field without dropping it or false-flagging required", async () => {
    // The server returns jsonb numbers as JS numbers — `year: 1998` (a number, not a string).
    const existing = {
      id: "v9",
      vesselTypeId: "vt-power",
      typeName: "Powerboat",
      name: "Old Salt",
      lengthFt: 30,
      commercial: false,
      fieldValues: { registration_number: "MA9999", year: 1998 },
    };
    let putBody: { fieldValues?: Record<string, unknown> } | null = null;
    mountHandlers([
      http.get("*/api/v1/vessels/mine", () => HttpResponse.json([existing])),
      http.put("*/api/v1/vessels/v9", async ({ request }) => {
        putBody = (await request.json()) as typeof putBody;
        return HttpResponse.json({ ...existing }, { status: 200 });
      }),
    ]);

    const { user } = renderWithProviders(<MyVessels />, {
      route: "/account/vessels",
      routes: [{ path: "/account/vessels", element: <MyVessels /> }],
    });

    // Open the existing vessel for editing.
    await screen.findByText("Old Salt");
    await user.click(screen.getByRole("button", { name: /edit/i }));

    // The saved number field prefills as "1998" (normalized to a string for the input).
    const yearInput = (await waitFor(() => {
      const el = document.getElementById("vessel-field-year") as HTMLInputElement | null;
      expect(el).not.toBeNull();
      return el!;
    })) as HTMLInputElement;
    expect(yearInput.value).toBe("1998");

    // Save without touching anything → must NOT false-flag the (optional) number field,
    // and the PUT must carry year back as a number (not drop it).
    await user.click(screen.getByRole("button", { name: /save vessel/i }));

    await waitFor(() => expect(putBody).not.toBeNull());
    expect(putBody!.fieldValues).toMatchObject({ registration_number: "MA9999", year: 1998 });
  });
});
