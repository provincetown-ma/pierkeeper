import { afterEach, describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { act, fireEvent } from "@testing-library/react";
import { POLL_MS } from "../activity/Logbook";
import { logbookItem } from "../test/logbook";
import VesselPage from "./VesselPage";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";

const adminVessel = {
  id: "v1",
  userId: "ident-1",
  ownerMemberId: "m1",
  ownerEmail: "jane@x.test",
  ownerName: "Jane Doe",
  vesselTypeId: "vt-power",
  typeName: "Powerboat",
  name: "Sea Breeze",
  lengthFt: 24,
  commercial: true,
  insurancePolicyId: "pol1",
  fieldValues: { registration_number: "MA123" },
  heroPhotoId: null,
  removedAt: null,
  insurance: { id: "pol1", insuredName: "Doe Marine LLC", provider: "Marine Mutual", policyNumber: "P-1", effectiveDate: null, expiryDate: null },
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
  isHero: false,
};

const privatePhoto = {
  id: "p2",
  vesselId: "v1",
  source: "harbormaster",
  sharedWithOwner: false,
  caption: "Hull damage, port side",
  width: 800,
  height: 600,
  sizeBytes: 500,
  createdAt: "2026-10-11T12:00:00Z",
  isHero: false,
  municipalityName: "Provincetown",
  uploadedByName: "Boss Admin",
};

function mountHandlers(vessel: Record<string, unknown>, extra: Parameters<typeof server.use> = []) {
  server.use(
    ...extra,
    http.get("*/api/v1/admin/vessels/v1", () => HttpResponse.json(vessel)),
    http.get("*/api/v1/admin/vessels/v1/photos", () => HttpResponse.json([ownerPhoto, privatePhoto])),
  );
}

function renderPage() {
  return renderWithProviders(<VesselPage mode="admin" />, { route: "/admin/vessels/v1", path: "/admin/vessels/:id" });
}

describe("VesselPage — admin", () => {
  it("links the owner to their admin page and shows the details and insurance", async () => {
    mountHandlers(adminVessel);
    renderPage();
    expect(await screen.findByRole("heading", { name: "Sea Breeze" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Jane Doe" })).toHaveAttribute("href", "/admin/users/m1");
    expect(screen.getByText("MA123")).toBeInTheDocument();
    expect(screen.getByText("Marine Mutual")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "No photo of Sea Breeze" })).toBeInTheDocument();
  });

  it("names the owner without a link when they are not a member here", async () => {
    mountHandlers({ ...adminVessel, ownerMemberId: null });
    renderPage();
    await screen.findByRole("heading", { name: "Sea Breeze" });
    expect(screen.queryByRole("link", { name: "Jane Doe" })).not.toBeInTheDocument();
    expect(screen.getByText("Jane Doe")).toBeInTheDocument();
  });

  it("uploads several gallery photos in one batch request (one entry, one owner email)", async () => {
    let batches = 0;
    let singles = 0;
    mountHandlers(adminVessel, [
      http.post("*/api/v1/admin/vessels/v1/photos/batch", () => {
        batches++;
        return HttpResponse.json({ photos: [{ ...privatePhoto, id: "n1" }, { ...privatePhoto, id: "n2" }] }, { status: 201 });
      }),
      http.post("*/api/v1/admin/vessels/v1/photos", () => {
        singles++;
        return HttpResponse.json(privatePhoto, { status: 201 });
      }),
    ]);
    const { user } = renderPage();
    await screen.findByRole("heading", { name: "Sea Breeze" });
    const files = [new File(["a"], "a.jpg", { type: "image/jpeg" }), new File(["b"], "b.jpg", { type: "image/jpeg" })];
    await user.upload(screen.getByLabelText("Add photos"), files);
    expect(await screen.findByText("2 photos added.")).toBeInTheDocument();
    expect(batches).toBe(1);
    expect(singles).toBe(0);
  });

  it("says when the owner removed the vessel", async () => {
    mountHandlers({ ...adminVessel, removedAt: "2026-10-10T15:00:00Z" });
    renderPage();
    await screen.findByRole("heading", { name: "Sea Breeze" });
    expect(screen.getByText("Removed by the owner on Oct 10, 2026")).toBeInTheDocument();
  });

  it("marks an unshared photo, offers the share toggle, and never a profile-photo button", async () => {
    let patched: unknown = null;
    mountHandlers(adminVessel, [
      http.patch("*/api/v1/admin/vessels/v1/photos/p2", async ({ request }) => {
        patched = await request.json();
        return HttpResponse.json({ ...privatePhoto, sharedWithOwner: true });
      }),
    ]);
    const { user } = renderPage();
    const gallery = await screen.findByRole("list", { name: "Photos" });
    expect(within(gallery).getByText(/Not shared with the owner/)).toBeInTheDocument();
    expect(within(gallery).getByText("Added by the owner")).toBeInTheDocument();
    await user.click(within(gallery).getByRole("button", { name: /Hull damage/ }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByRole("button", { name: "Make profile photo" })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("checkbox", { name: "Share with the owner" }));
    await waitFor(() => expect(patched).toEqual({ sharedWithOwner: true }));
    expect(screen.getByRole("checkbox", { name: "Share these with the owner" })).toBeChecked();
  });

  it("offers no profile-photo overlay to the harbormaster", async () => {
    mountHandlers(adminVessel);
    renderPage();
    await screen.findByRole("heading", { name: "Sea Breeze" });
    expect(screen.queryByRole("button", { name: /profile photo/ })).not.toBeInTheDocument();
  });
});

it("shows an unknown owner, keeps the timeline and uploads photos privately", async () => {
  let form: FormData | undefined;
  mountHandlers({ ...adminVessel, userId: null, ownerMemberId: null, ownerEmail: "", ownerName: null, insurance: null }, [
    http.get("*/api/v1/admin/vessels/v1/messages", () => HttpResponse.json({ vesselId: "v1", vesselName: "Sea Breeze", ownerEmail: "", ownerName: "", messages: [] })),
    http.get("*/api/v1/admin/vessels/v1/timeline", () => HttpResponse.json([])),
    http.post("*/api/v1/admin/vessels/v1/photos", () => HttpResponse.json(privatePhoto, { status: 201 })),
  ]);
  const { user } = renderPage();
  await screen.findByText("Unknown");
  expect(await screen.findByText("The owner is unknown. You cannot send owner messages.")).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Timeline" })).toBeInTheDocument();
  expect(screen.queryByRole("checkbox", { name: /Share.*owner/ })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Send to/ })).not.toBeInTheDocument();
  // jsdom multipart bodies cannot be parsed back by undici. Capture the actual FormData.
  const realFetch = globalThis.fetch;
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    if (init?.body instanceof FormData) form = init.body;
    return realFetch(input, init);
  });
  try {
    await user.upload(screen.getByLabelText("Add photos"), new File(["photo"], "discovery.jpg", { type: "image/jpeg" }));
    await screen.findByText("Photo added.");
    expect(form?.get("shared")).toBe("false");
  } finally { spy.mockRestore(); }
});


afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("keeps vessel scope for initial rows, counts, filters, paging and live updates", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const reads: URLSearchParams[] = [];
  const counts: URLSearchParams[] = [];
  let liveId = 3;
  mountHandlers({ ...adminVessel, userId: null, ownerMemberId: null, ownerName: null, ownerEmail: "" }, [
    http.get("*/api/v1/admin/activity", ({ request }) => {
      const q = new URL(request.url).searchParams;
      reads.push(q);
      const entry = q.has("since")
        ? logbookItem(liveId, { summary: `New vessel event ${liveId}`, vesselId: "v1" })
        : q.has("before")
          ? logbookItem(1, { summary: "An older vessel event", vesselId: "v1" })
          : logbookItem(2, { summary: "Staff photographed Sea Breeze", vesselId: "v1", vesselName: "Sea Breeze" });
      return HttpResponse.json({ items: [entry], latestRecordedAt: new Date().toISOString(), nextBefore: q.has("before") ? undefined : 2 });
    }),
    http.get("*/api/v1/admin/activity/counts", ({ request }) => {
      counts.push(new URL(request.url).searchParams);
      return HttpResponse.json({ counts: { vessels: 3 } });
    }),
  ]);
  renderWithProviders(<VesselPage mode="admin" />, {
    route: "/admin/vessels/v1?vessel=another-vessel&person=another-person",
    path: "/admin/vessels/:id",
  });
  const book = await screen.findByRole("region", { name: "Logbook" });
  await within(book).findByText("Staff photographed", { exact: false });
  expect(within(book).queryByRole("combobox", { name: "Vessel" })).toBeNull();
  expect(within(book).queryByRole("button", { name: "Sea Breeze" })).toBeNull();
  expect(screen.getByRole("heading", { name: "Timeline" })).toBeInTheDocument();
  expect(document.title).toContain("Sea Breeze");
  await act(async () => { await vi.advanceTimersByTimeAsync(POLL_MS); });
  await within(book).findByText("New vessel event 3");
  expect(reads.some((q) => q.has("since"))).toBe(true);
  // The embedded feed pauses relative to its section and returns there when rows are shown.
  liveId = 4;
  vi.spyOn(book, "getBoundingClientRect").mockReturnValue({ top: -200 } as DOMRect);
  const scroll = vi.spyOn(book, "scrollIntoView");
  fireEvent.scroll(window);
  await act(async () => { await vi.advanceTimersByTimeAsync(POLL_MS); });
  await waitFor(() => expect(within(book).getByRole("status")).toHaveTextContent("Paused — 1 new"));
  expect(within(book).queryByText("New vessel event 4")).toBeNull();
  fireEvent.click(within(book).getByRole("button", { name: "Show" }));
  expect(within(book).getByText("New vessel event 4")).toBeInTheDocument();
  expect(scroll).toHaveBeenCalledWith({ block: "start" });
  fireEvent.click(within(book).getByRole("button", { name: "Load older" }));
  await within(book).findByText("An older vessel event");
  expect(reads.some((q) => q.get("before") === "2")).toBe(true);
  fireEvent.click(within(book).getByRole("checkbox", { name: "Hide minor" }));
  await waitFor(() => expect(reads.at(-1)!.get("minor")).toBe("false"));
  expect(reads.every((q) => q.get("vessel") === "v1" && !q.has("person"))).toBe(true);
  expect(counts.length).toBeGreaterThan(0);
  expect(counts.every((q) => q.get("vessel") === "v1")).toBe(true);
});
