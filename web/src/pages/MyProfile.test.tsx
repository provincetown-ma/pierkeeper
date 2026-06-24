import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import MyProfile from "./MyProfile";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

// A profile schema with a required text field, an optional address field, and a select.
const myProfile = {
  fields: [
    { key: "full_name", label: "Full name", type: "text", requirement: "required_to_submit", builtIn: true },
    { key: "mailing_address", label: "Mailing address", type: "address", requirement: "optional", builtIn: true },
    {
      key: "boater_status",
      label: "Resident?",
      type: "select",
      requirement: "optional",
      options: ["Resident", "Non-resident"],
      builtIn: false,
    },
  ],
  values: {
    full_name: "Jo Boater",
    mailing_address: { street: "1 Dock St", city: "Provincetown", state: "MA", zip: "02657" },
  } as Record<string, unknown>,
};

function loadHandler(profile = myProfile) {
  return http.get("*/api/v1/me/profile", () => HttpResponse.json(profile));
}

describe("MyProfile", () => {
  it("renders the schema incl. address sub-inputs prefilled, and PUTs values on save", async () => {
    let putBody: { values?: Record<string, unknown> } | null = null;
    server.use(
      loadHandler(),
      http.put("*/api/v1/me/profile", async ({ request }) => {
        putBody = (await request.json()) as typeof putBody;
        return HttpResponse.json(myProfile, { status: 200 });
      }),
    );
    const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile" });

    // Prefilled scalar + address sub-inputs.
    await waitFor(() =>
      expect((document.getElementById("profile-full_name") as HTMLInputElement).value).toBe("Jo Boater"),
    );
    expect((screen.getByLabelText("Street") as HTMLInputElement).value).toBe("1 Dock St");
    expect((screen.getByLabelText("City") as HTMLInputElement).value).toBe("Provincetown");
    // Browser autofill: address parts carry section-scoped autocomplete tokens.
    expect(screen.getByLabelText("Street").getAttribute("autocomplete")).toMatch(/address-line1$/);
    expect(screen.getByLabelText("ZIP").getAttribute("autocomplete")).toMatch(/postal-code$/);

    // Edit the address street and save.
    await user.clear(screen.getByLabelText("Street"));
    await user.type(screen.getByLabelText("Street"), "2 Harbor Rd");
    await user.click(screen.getByRole("button", { name: /save/i }));

    expect(await screen.findByText(/saved/i)).toBeInTheDocument();
    await waitFor(() => expect(putBody).not.toBeNull());
    const addr = putBody!.values!.mailing_address as { street?: string };
    expect(addr.street).toBe("2 Harbor Rd");
    expect(putBody!.values!.full_name).toBe("Jo Boater");
  });

  it("surfaces a 400 missing-required error", async () => {
    const empty = { ...myProfile, values: {} };
    server.use(
      loadHandler(empty),
      http.put("*/api/v1/me/profile", () => new HttpResponse(null, { status: 400 })),
    );
    const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile" });

    await waitFor(() =>
      expect(document.getElementById("profile-full_name")).not.toBeNull(),
    );
    await user.click(screen.getByRole("button", { name: /save/i }));

    expect(await screen.findByText("This field is required.")).toBeInTheDocument();
  });
});
