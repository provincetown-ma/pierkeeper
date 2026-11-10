import { controlledPhotoUploads } from "../test/photoUploads";
import { afterEach, describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import MyProfile from "./MyProfile";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";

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

  it("says under the Phone field that a phone is not a phone number, and saves nothing", async () => {
    let puts = 0;
    const withPhone = {
      ...myProfile,
      fields: [...myProfile.fields, { key: "phone", label: "Phone", type: "text", requirement: "optional", builtIn: true }],
    };
    server.use(
      loadHandler(withPhone),
      http.put("*/api/v1/me/profile", () => {
        puts++;
        return HttpResponse.json(withPhone);
      }),
    );
    const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile" });

    await waitFor(() => expect(document.getElementById("profile-phone")).not.toBeNull());
    await user.type(document.getElementById("profile-phone") as HTMLInputElement, "555-1212");
    await user.click(screen.getByRole("button", { name: /save/i }));

    expect(await screen.findByText("Enter a 10-digit phone number, for example 508-555-0142.")).toBeInTheDocument();
    expect(puts).toBe(0);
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

  it("sets a profile photo from the profile page and shows it once the signed-in state refreshes", async () => {
    let posted = false;
    let meCalls = 0;
    server.use(
      loadHandler(),
      http.get("*/api/v1/auth/me", () => {
        meCalls++;
        return HttpResponse.json({ ...defaultMe, displayName: "Jo Boater", photoUpdatedAt: posted ? "2026-10-17T12:00:00Z" : null });
      }),
      http.post("*/api/v1/me/photo", () => {
        posted = true;
        return HttpResponse.json({ photoUpdatedAt: "2026-10-17T12:00:00Z" });
      }),
    );
    const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile", path: "/account/profile" });
    const button = await screen.findByRole("button", { name: "Add a profile photo" });
    // The placeholder is named after the signed-in person, whose name arrives with /auth/me.
    expect(await screen.findByRole("img", { name: "No photo of Jo Boater" })).toBeInTheDocument();
    const input = button.parentElement!.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, new File(["x"], "me.jpg", { type: "image/jpeg" }));
    await waitFor(() => expect(posted).toBe(true));
    const img = await screen.findByRole("img", { name: "Photo of Jo Boater" });
    expect(img.getAttribute("src")).toContain("/api/v1/me/photo/image?size=thumb&v=");
    expect(meCalls).toBeGreaterThan(1);
    expect(screen.getByRole("button", { name: "Change profile photo" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove photo" })).toBeInTheDocument();
  });
});

afterEach(() => vi.restoreAllMocks());

it("shows profile replacement upload progress and retains the same thumbnail after a failure", async () => {
  const uploads = controlledPhotoUploads();
  let saved = false;
  server.use(loadHandler(), http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, displayName: "Jo Boater", photoUpdatedAt: saved ? "2026-10-27T05:00:00Z" : null })));
  const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile", path: "/account/profile" });
  const button = await screen.findByRole("button", { name: "Add a profile photo" });
  await user.upload(button.parentElement!.querySelector('input[type="file"]') as HTMLInputElement, new File(["x"], "profile.jpg", { type: "image/jpeg" }));
  const dialog = await screen.findByRole("dialog", { name: "Updating profile photo" });
  expect(within(dialog).getByRole("img", { name: "profile.jpg" })).toBeInTheDocument();
  uploads.progress(0, 30, 100);
  expect(within(dialog).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "30");
  await uploads.fail(0, "Profile upload interrupted");
  expect(within(dialog).getByRole("alert")).toHaveTextContent("Profile upload interrupted");
  await user.click(within(dialog).getByRole("button", { name: "Retry" }));
  expect(uploads.calls[1].form.get("file")).toBe(uploads.calls[0].form.get("file"));
  saved = true;
  await uploads.complete(1, { photoUpdatedAt: "2026-10-27T05:00:00Z" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(screen.getByRole("button", { name: "Change profile photo" })).toBeInTheDocument();
});

it("keeps a rejected profile file local and allows cancelling without another request", async () => {
  const uploads = controlledPhotoUploads();
  const revoke = vi.spyOn(URL, "revokeObjectURL");
  server.use(loadHandler());
  const { user } = renderWithProviders(<MyProfile />, { route: "/account/profile", path: "/account/profile" });
  const button = await screen.findByRole("button", { name: "Add a profile photo" });
  await user.upload(button.parentElement!.querySelector('input[type="file"]') as HTMLInputElement, new File(["x"], "cancel-profile.jpg", { type: "image/jpeg" }));
  const dialog = await screen.findByRole("dialog", { name: "Updating profile photo" });
  await uploads.fail(0, "Not saved");
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(uploads.calls).toHaveLength(1);
  await waitFor(() => expect(revoke).toHaveBeenCalled());
});
