import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import VesselPage from "./VesselPage";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";

const kayakType = {
  id: "vt-kayak",
  name: "Kayak / Canoe / Paddleboard",
  slug: "kayak",
  insuranceShow: "never",
  insuranceRequired: "optional",
  fields: [],
};

const vessel = {
  id: "v1",
  vesselTypeId: "vt-kayak",
  typeName: "Kayak / Canoe / Paddleboard",
  name: "Lil Yak",
  lengthFt: 12,
  commercial: false,
  insurancePolicyId: null,
  fieldValues: {},
  heroPhotoId: "p1",
};

const ownerPhoto = {
  id: "p1",
  vesselId: "v1",
  source: "owner",
  sharedWithOwner: true,
  caption: "At the dock",
  width: 1600,
  height: 900,
  sizeBytes: 1000,
  createdAt: "2026-10-10T12:00:00Z",
  isHero: true,
};

const hmPhoto = {
  id: "p2",
  vesselId: "v1",
  source: "harbormaster",
  sharedWithOwner: true,
  caption: "Tackle before the storm",
  width: 800,
  height: 600,
  sizeBytes: 500,
  createdAt: "2026-10-11T12:00:00Z",
  isHero: false,
  municipalityName: "Provincetown",
};

function mountHandlers(extra: Parameters<typeof server.use> = []) {
  server.use(
    ...extra,
    http.get("*/api/v1/vessel-types", () => HttpResponse.json([kayakType])),
    http.get("*/api/v1/vessels/v1", () => HttpResponse.json(vessel)),
    http.get("*/api/v1/insurance-policies/mine", () => HttpResponse.json([])),
    http.get("*/api/v1/vessels/v1/photos", () => HttpResponse.json([ownerPhoto, hmPhoto])),
  );
}

function renderPage() {
  return renderWithProviders(<VesselPage mode="personal" />, {
    route: "/account/vessels/v1",
    routes: [
      { path: "/account/vessels/:id", element: <VesselPage mode="personal" /> },
      { path: "/account/vessels", element: <div>Vessel list</div> },
    ],
  });
}

describe("VesselPage — personal", () => {
  it("shows the vessel, its profile photo, the gallery and who added each photo", async () => {
    mountHandlers();
    const { user } = renderPage();
    expect(await screen.findByRole("heading", { name: "Lil Yak" })).toBeInTheDocument();
    await waitFor(() => expect(document.title).toContain("Lil Yak"));
    expect(screen.getByRole("region", { name: "Logbook" })).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Feed status" })).toBeNull();
    const avatar = screen.getByRole("img", { name: "Photo of Lil Yak" });
    expect(avatar.getAttribute("src")).toContain("/api/v1/vessels/v1/photos/p1/image?size=thumb");
    await user.click(await screen.findByRole("button", { name: "Photos (2)" }));
    const gallery = await screen.findByRole("list", { name: "Photos" });
    expect(within(gallery).getAllByRole("img")).toHaveLength(2);
    expect(within(gallery).getByText("Added by the Provincetown harbormaster")).toBeInTheDocument();
    expect(within(gallery).getByText("Profile photo")).toBeInTheDocument();
  });

  it("saves the details in place: the heading follows the new name and the page stays", async () => {
    let saved: Record<string, unknown> | null = null;
    mountHandlers([
      http.put("*/api/v1/vessels/v1", async ({ request }) => {
        saved = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ ...vessel, name: saved.name });
      }),
    ]);
    const { user } = renderPage();
    await screen.findByRole("heading", { name: "Lil Yak" });
    await user.click(screen.getByRole("button", { name: "Edit vessel details" }));
    const name = await screen.findByLabelText(/^Name/);
    await user.clear(name);
    await user.type(name, "Big Yak");
    await user.click(screen.getByRole("button", { name: /^Save/ }));
    await waitFor(() => expect(saved).not.toBeNull());
    expect(await screen.findByRole("heading", { name: "Big Yak" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit vessel details" })).toBeInTheDocument();
    expect(screen.queryByText("Vessel list")).not.toBeInTheDocument();
  });

  it("makes a photo the profile photo from the dialog", async () => {
    let heroBody: unknown = null;
    mountHandlers([
      http.put("*/api/v1/vessels/v1/hero", async ({ request }) => {
        heroBody = await request.json();
        return new HttpResponse(null, { status: 204 });
      }),
    ]);
    const { user } = renderPage();
    await user.click(await screen.findByRole("button", { name: "Photos (2)" }));
    const gallery = await screen.findByRole("list", { name: "Photos" });
    await user.click(within(gallery).getByRole("button", { name: /Tackle before the storm/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Make profile photo" }));
    await waitFor(() => expect(heroBody).toEqual({ photoId: "p2" }));
  });

  it("shows the server's reason when an upload is refused", async () => {
    mountHandlers([
      http.post("*/api/v1/vessels/v1/photos", () => HttpResponse.json({ message: "Use a JPEG or PNG photo.", field: "file" }, { status: 415 })),
    ]);
    const { user } = renderPage();
    await screen.findByRole("heading", { name: "Lil Yak" });
    await user.click(screen.getByRole("button", { name: "Add photos" }));
    const input = screen.getByLabelText("Add photos") as HTMLInputElement;
    // The input's accept list keeps a HEIC out before any request, so the refusal is driven
    // through a JPEG the (mocked) server rejects.
    const file = new File(["x"], "boat.jpg", { type: "image/jpeg" });
    await user.upload(input, file);
    expect(await screen.findByRole("alert")).toHaveTextContent("Use a JPEG or PNG photo.");
  });

  it("removes the vessel after a second click and returns to the list", async () => {
    let deleted = false;
    mountHandlers([
      http.delete("*/api/v1/vessels/v1", () => {
        deleted = true;
        return new HttpResponse(null, { status: 204 });
      }),
    ]);
    const { user } = renderPage();
    await screen.findByRole("heading", { name: "Lil Yak" });
    await user.click(screen.getByRole("button", { name: "Remove this vessel" }));
    expect(screen.getByText(/The harbormaster keeps its record/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Yes, remove it" }));
    await waitFor(() => expect(deleted).toBe(true));
    expect(await screen.findByText("Vessel list")).toBeInTheDocument();
  });

  it("saves a vessel with a stored number field without dropping it or false-flagging required", async () => {
    // The server returns jsonb numbers as JS numbers — `year: 1998` (a number, not a string).
    const powerboat = {
      id: "vt-power",
      name: "Powerboat",
      slug: "powerboat",
      insuranceShow: "never",
      insuranceRequired: "optional",
      fields: [
        { key: "registration_number", label: "Registration #", type: "text", show: "always", requirement: "required_to_submit" },
        { key: "year", label: "Year", type: "number", show: "always", requirement: "optional" },
      ],
    };
    const existing = { ...vessel, vesselTypeId: "vt-power", typeName: "Powerboat", name: "Old Salt", fieldValues: { registration_number: "MA9999", year: 1998 } };
    let putBody: { fieldValues?: Record<string, unknown> } | null = null;
    mountHandlers([
      http.get("*/api/v1/vessel-types", () => HttpResponse.json([powerboat])),
      http.get("*/api/v1/vessels/v1", () => HttpResponse.json(existing)),
      http.put("*/api/v1/vessels/v1", async ({ request }) => {
        putBody = (await request.json()) as typeof putBody;
        return HttpResponse.json(existing);
      }),
    ]);
    const { user } = renderPage();
    await screen.findByRole("heading", { name: "Old Salt" });
    await user.click(screen.getByRole("button", { name: "Edit vessel details" }));
    const yearInput = (await waitFor(() => {
      const el = document.getElementById("vessel-field-year") as HTMLInputElement | null;
      expect(el).not.toBeNull();
      return el!;
    })) as HTMLInputElement;
    expect(yearInput.value).toBe("1998");
    await user.click(screen.getByRole("button", { name: /save vessel/i }));
    await waitFor(() => expect(putBody).not.toBeNull());
    expect(putBody!.fieldValues).toMatchObject({ registration_number: "MA9999", year: 1998 });
  });

  it("cancels an edit without saving and restores the saved facts", async () => {
    let writes = 0;
    mountHandlers([
      http.put("*/api/v1/vessels/v1", () => { writes++; return HttpResponse.json(vessel); }),
    ]);
    const { user } = renderPage();
    await user.click(await screen.findByRole("button", { name: "Edit vessel details" }));
    await user.clear(screen.getByLabelText(/^Name/));
    await user.type(screen.getByLabelText(/^Name/), "Discard this name");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("heading", { name: "Lil Yak" })).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Name/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Edit vessel details" }));
    expect(screen.getByLabelText(/^Name/)).toHaveValue("Lil Yak");
    expect(writes).toBe(0);
    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });

  it("the overlay on the profile photo uploads a photo and makes it the profile photo", async () => {
    let posted = false;
    let heroBody: unknown = null;
    mountHandlers([
      http.get("*/api/v1/vessels/v1", () => HttpResponse.json({ ...vessel, heroPhotoId: null })),
      http.get("*/api/v1/vessels/v1/photos", () => HttpResponse.json([])),
      http.post("*/api/v1/vessels/v1/photos", () => {
        posted = true;
        return HttpResponse.json({ ...ownerPhoto, id: "p9", isHero: false }, { status: 201 });
      }),
      http.put("*/api/v1/vessels/v1/hero", async ({ request }) => {
        heroBody = await request.json();
        return new HttpResponse(null, { status: 204 });
      }),
    ]);
    const { user } = renderPage();
    await screen.findByRole("heading", { name: "Lil Yak" });
    expect(screen.getByRole("img", { name: "No photo of Lil Yak" })).toBeInTheDocument();
    const button = screen.getByRole("button", { name: "Add a profile photo" });
    const input = button.parentElement!.querySelector('input[type="file"]') as HTMLInputElement;
    await user.upload(input, new File(["x"], "bow.jpg", { type: "image/jpeg" }));
    await waitFor(() => expect(heroBody).toEqual({ photoId: "p9" }));
    expect(posted).toBe(true);
    const avatar = await screen.findByRole("img", { name: "Photo of Lil Yak" });
    expect(avatar.getAttribute("src")).toContain("/api/v1/vessels/v1/photos/p9/image?size=thumb");
    expect(screen.getByRole("button", { name: "Change profile photo" })).toBeInTheDocument();
  });
});
