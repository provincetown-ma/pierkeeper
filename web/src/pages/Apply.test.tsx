import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import Apply from "./Apply";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server, loggedOutMeHandler } from "../test/server";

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
  fields: [{ id: "f1", label: "Boat name", type: "text", requirement: "required_to_submit" }],
  spots: [],
};

// The logged-in apply form fetches the applicant-profile schema from /me/profile;
// a tenant with no required profile fields asks for nothing extra.
const emptyProfile = http.get("*/api/v1/me/profile", () =>
  HttpResponse.json({ fields: [], values: {} }),
);

describe("Apply", () => {
  it("blocks submit with an inline error when a required field is empty", async () => {
    server.use(
      emptyProfile,
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([aType])),
    );

    const { user } = renderWithProviders(<Apply />, { route: "/apply", path: "/apply" });

    // Wait past the loading spinner for the type to render, then open its form.
    await screen.findByText("Kayak rack");
    await user.click(screen.getByRole("button", { name: /^apply$/i }));

    // Submit without filling the required "Boat name" field.
    await user.click(screen.getByRole("button", { name: /submit application/i }));

    expect(await screen.findByText("This field is required.")).toBeInTheDocument();
    expect(await screen.findByText("Please fix the highlighted fields.")).toBeInTheDocument();
  });

  it("renders an hm_assigned field as a read-only note (no input) and submits without it", async () => {
    // A type with one applicant field + one REQUIRED hm_assigned field. The applicant must
    // not see an input for the hm field, and must be able to submit without filling it.
    const typeWithHM = {
      ...aType,
      fields: [
        { id: "f1", label: "Boat name", type: "text", requirement: "required_to_submit" },
        { id: "hm1", label: "Sticker color", type: "select", requirement: "required_to_submit", options: ["red", "blue"], hmAssigned: true },
      ],
    };
    let body: Record<string, unknown> | null = null;
    server.use(
      emptyProfile,
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([typeWithHM])),
      http.post("*/api/v1/applications", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "a1", status: "submitted" }, { status: 200 });
      }),
    );

    const { user } = renderWithProviders(<Apply />, { route: "/apply", path: "/apply" });

    await screen.findByText("Kayak rack");
    await user.click(screen.getByRole("button", { name: /^apply$/i }));

    // The hm_assigned field shows as a read-only note, NOT an input.
    expect(
      await screen.findByText(/Sticker color: assigned by the harbormaster/i),
    ).toBeInTheDocument();
    expect(document.getElementById("apply-field-hm1")).toBeNull();

    // Fill only the applicant field and submit — the required hm field does not block it.
    await user.type(document.getElementById("apply-field-f1") as HTMLInputElement, "Sea Otter");
    await user.click(screen.getByRole("button", { name: /submit application/i }));

    await waitFor(() => expect(body).not.toBeNull());
    const fv = body!.fieldValues as Record<string, unknown>;
    expect(fv.f1).toBe("Sea Otter");
    expect(fv.hm1).toBeUndefined();
  });

  it("submits and shows the success body when the required field is filled", async () => {
    server.use(
      emptyProfile,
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

// ── Task 4.1: apply-time profile capture ────────────────────────────────────
// The tenant requires two profile fields: a text "full_name" and an "address"
// "mailing_address". The apply form must collect the still-missing required
// ones and post them under `profile`.
const profileFields = [
  { key: "full_name", label: "Full name", type: "text", requirement: "required_to_submit", builtIn: true },
  { key: "mailing_address", label: "Mailing address", type: "address", requirement: "required_to_submit", builtIn: true },
  { key: "newsletter", label: "Newsletter", type: "boolean", requirement: "optional", builtIn: false },
];

describe("Apply — profile capture (Phase 4)", () => {
  it("anonymous: renders the required profile fields (incl. address sub-inputs) + email, and posts profile", async () => {
    let body: Record<string, unknown> | null = null;
    server.use(
      loggedOutMeHandler,
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([aType])),
      http.get("*/api/v1/profile-fields", () => HttpResponse.json({ fields: profileFields })),
      http.post("*/api/v1/applications", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "a1", status: "submitted" }, { status: 200 });
      }),
    );

    const { user } = renderWithProviders(<Apply />, { route: "/apply", path: "/apply" });

    await screen.findByText("Kayak rack");
    await user.click(screen.getByRole("button", { name: /^apply$/i }));

    // Required profile fields render: the scalar "Full name" + the address sub-form.
    await screen.findByText("Full name");
    expect(screen.getByText("Mailing address")).toBeInTheDocument();
    expect(screen.getByLabelText("Street")).toBeInTheDocument();
    expect(screen.getByLabelText("City")).toBeInTheDocument();
    // The optional profile field is NOT rendered at apply time.
    expect(screen.queryByText("Newsletter")).not.toBeInTheDocument();
    // Anonymous: the email input is present.
    expect(screen.getByPlaceholderText("you@example.com")).toBeInTheDocument();

    // Fill the permit field, the profile fields, and email, then submit.
    await user.type(document.getElementById("apply-field-f1") as HTMLInputElement, "Sea Otter");
    await user.type(document.getElementById("apply-profile-full_name") as HTMLInputElement, "Jane Boater");
    await user.type(screen.getByLabelText("Street"), "1 Dock St");
    await user.type(screen.getByLabelText("City"), "Provincetown");
    await user.type(screen.getByLabelText("State"), "MA");
    await user.type(screen.getByLabelText("ZIP"), "02657");
    await user.type(screen.getByPlaceholderText("you@example.com"), "jane@example.com");

    await user.click(screen.getByRole("button", { name: /submit application/i }));

    await waitFor(() => expect(body).not.toBeNull());
    expect(body!.profile).toMatchObject({
      full_name: "Jane Boater",
      mailing_address: { street: "1 Dock St", city: "Provincetown", state: "MA", zip: "02657" },
    });
  });

  it("anonymous: blocks submit when a required profile field is empty", async () => {
    server.use(
      loggedOutMeHandler,
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([aType])),
      http.get("*/api/v1/profile-fields", () => HttpResponse.json({ fields: profileFields })),
    );

    const { user } = renderWithProviders(<Apply />, { route: "/apply", path: "/apply" });
    await screen.findByText("Kayak rack");
    await user.click(screen.getByRole("button", { name: /^apply$/i }));

    // Fill only the permit field + email; leave the required profile fields empty.
    await user.type(document.getElementById("apply-field-f1") as HTMLInputElement, "Sea Otter");
    await user.type(screen.getByPlaceholderText("you@example.com"), "jane@example.com");
    await user.click(screen.getByRole("button", { name: /submit application/i }));

    expect(await screen.findByText("Please fix the highlighted fields.")).toBeInTheDocument();
    // The required-field message appears for the missing profile field(s).
    expect((await screen.findAllByText("This field is required.")).length).toBeGreaterThan(0);
  });

  it("logged-in with a complete profile: asks for no profile fields", async () => {
    server.use(
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([aType])),
      http.get("*/api/v1/me/profile", () =>
        HttpResponse.json({
          fields: profileFields,
          values: {
            full_name: "Test Admin",
            mailing_address: { street: "1 Dock St", city: "Provincetown", state: "MA", zip: "02657" },
          },
        }),
      ),
    );

    const { user } = renderWithProviders(<Apply />, { route: "/apply", path: "/apply" });
    await screen.findByText("Kayak rack");
    await user.click(screen.getByRole("button", { name: /^apply$/i }));

    // The form is open (the permit field shows) but no profile field is asked for.
    await waitFor(() => expect(document.getElementById("apply-field-f1")).not.toBeNull());
    expect(screen.queryByText("Full name")).not.toBeInTheDocument();
    expect(screen.queryByText("Mailing address")).not.toBeInTheDocument();
    expect(screen.getByText(/using your saved profile/i)).toBeInTheDocument();
  });

  it("logged-in missing one required field: asks only for that one", async () => {
    let body: Record<string, unknown> | null = null;
    server.use(
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([aType])),
      http.get("*/api/v1/me/profile", () =>
        HttpResponse.json({
          fields: profileFields,
          values: { full_name: "Test Admin" }, // mailing_address missing
        }),
      ),
      http.post("*/api/v1/applications", async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ id: "a1", status: "submitted" }, { status: 200 });
      }),
    );

    const { user } = renderWithProviders(<Apply />, { route: "/apply", path: "/apply" });
    await screen.findByText("Kayak rack");
    await user.click(screen.getByRole("button", { name: /^apply$/i }));

    // Only the missing "Mailing address" is asked for; "Full name" (already filled) is not.
    await screen.findByText("Mailing address");
    expect(screen.queryByText("Full name")).not.toBeInTheDocument();
    expect(screen.getByText(/just need a couple more details/i)).toBeInTheDocument();

    await user.type(document.getElementById("apply-field-f1") as HTMLInputElement, "Sea Otter");
    await user.type(screen.getByLabelText("Street"), "2 Wharf Rd");
    await user.type(screen.getByLabelText("City"), "Provincetown");
    await user.type(screen.getByLabelText("State"), "MA");
    await user.type(screen.getByLabelText("ZIP"), "02657");
    await user.click(screen.getByRole("button", { name: /submit application/i }));

    await waitFor(() => expect(body).not.toBeNull());
    expect(body!.profile).toMatchObject({
      mailing_address: { street: "2 Wharf Rd", city: "Provincetown", state: "MA", zip: "02657" },
    });
  });

  it("requires a boat for a requires_vessel type and submits the chosen vesselId", async () => {
    const vesselType = { ...aType, id: "t9", name: "Dock Space", slug: "dock-space", requiresVessel: true, fields: [] };
    let posted: { vesselId?: string } | null = null;
    server.use(
      emptyProfile,
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([vesselType])),
      http.get("*/api/v1/vessels/mine", () => HttpResponse.json([
        { id: "v1", vesselTypeId: "vt1", typeName: "Powerboat", name: "Nauti Buoy", lengthFt: 32, commercial: false, fieldValues: {} },
      ])),
      http.get("*/api/v1/vessel-types", () => HttpResponse.json([])),
      http.get("*/api/v1/insurance-policies/mine", () => HttpResponse.json([])),
      http.post("*/api/v1/applications", async ({ request }) => {
        posted = (await request.json()) as typeof posted;
        return HttpResponse.json({ id: "a1" }, { status: 200 });
      }),
    );

    const { user } = renderWithProviders(<Apply />, { route: "/apply" });
    await user.click(await screen.findByRole("button", { name: /apply/i }));

    // A single saved boat is selected for them — there is no decision to make.
    await waitFor(() => expect(screen.getByLabelText(/^boat/i)).toHaveValue("v1"));
    await user.click(screen.getByRole("button", { name: /submit application/i }));

    await waitFor(() => expect(posted).not.toBeNull());
    expect(posted!.vesselId).toBe("v1");
  });

  it("offers to add a boat inline when the applicant has none saved", async () => {
    const vesselType = { ...aType, id: "t9", name: "Dock Space", slug: "dock-space", requiresVessel: true, fields: [] };
    server.use(
      emptyProfile,
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([vesselType])),
      http.get("*/api/v1/vessels/mine", () => HttpResponse.json([])),
      http.get("*/api/v1/vessel-types", () => HttpResponse.json([
        { id: "vt1", name: "Powerboat", slug: "powerboat", insuranceShow: "never", insuranceRequired: "optional", fields: [] },
      ])),
      http.get("*/api/v1/insurance-policies/mine", () => HttpResponse.json([])),
    );

    const { user } = renderWithProviders(<Apply />, { route: "/apply" });
    await user.click(await screen.findByRole("button", { name: /apply/i }));

    // No saved boats → the add form opens straight away, so the applicant never has to
    // leave the half-filled application to go create one.
    expect(await screen.findByText(/add your boat/i)).toBeInTheDocument();
  });

  it("saves a boat from the inline form and selects it, without submitting the application", async () => {
    const vesselType = { ...aType, id: "t9", name: "Dock Space", slug: "dock-space", requiresVessel: true, fields: [] };
    let vesselPosts = 0;
    let applicationPosts = 0;
    let mine: unknown[] = [];
    server.use(
      emptyProfile,
      http.get("*/api/v1/apply/permit-types", () => HttpResponse.json([vesselType])),
      http.get("*/api/v1/vessels/mine", () => HttpResponse.json(mine)),
      http.get("*/api/v1/vessel-types", () => HttpResponse.json([
        { id: "vt1", name: "Powerboat", slug: "powerboat", insuranceShow: "never", insuranceRequired: "optional", fields: [] },
      ])),
      http.get("*/api/v1/insurance-policies/mine", () => HttpResponse.json([])),
      http.post("*/api/v1/vessels", async () => {
        vesselPosts++;
        const saved = { id: "v-new", vesselTypeId: "vt1", typeName: "Powerboat", name: "Sea Biscuit", lengthFt: 24, commercial: false, fieldValues: {} };
        mine = [saved];
        return HttpResponse.json(saved, { status: 200 });
      }),
      http.post("*/api/v1/applications", () => { applicationPosts++; return HttpResponse.json({ id: "a1" }); }),
    );

    const { user } = renderWithProviders(<Apply />, { route: "/apply" });
    await user.click(await screen.findByRole("button", { name: /apply/i }));
    expect(await screen.findByText(/add your boat/i)).toBeInTheDocument();

    // The structural invariant, asserted directly because jsdom will NOT reproduce it:
    // a real browser's parser drops a <form> nested inside another <form>, so the inner
    // onSubmit never fires and its button posts the OUTER form. Clicking through in jsdom
    // therefore "passes" even when the markup is broken in production — only this check
    // fails on the bug.
    expect(document.querySelectorAll("form form")).toHaveLength(0);

    await user.type(screen.getByLabelText(/^name$/i), "Sea Biscuit");
    await user.type(screen.getByLabelText(/length \(ft\)/i), "24");
    await user.click(screen.getByRole("button", { name: /save vessel/i }));

    // The boat must actually save. Nested <form> elements are invalid HTML: the inner
    // form is dropped and its button submits the OUTER form instead, so this used to
    // submit the APPLICATION while appearing to add a boat.
    await waitFor(() => expect(vesselPosts).toBe(1));
    expect(applicationPosts).toBe(0);

    // And the new boat becomes the selection, so the applicant can carry straight on.
    await waitFor(() => expect(screen.getByLabelText(/^boat/i)).toHaveValue("v-new"));
  });
});
