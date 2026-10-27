import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import VesselPage from "./VesselPage";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";
import { ACTION_ITEMS_CHANGED } from "../nav/useActionItems";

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
  commercial: false,
  insurancePolicyId: null,
  fieldValues: {},
  heroPhotoId: null,
  removedAt: null,
  insurance: null,
};

const ownerVessel = {
  id: "v1",
  vesselTypeId: "vt-kayak",
  typeName: "Kayak",
  name: "Sea Breeze",
  lengthFt: 12,
  commercial: false,
  insurancePolicyId: null,
  fieldValues: {},
  heroPhotoId: null,
};

const kayakType = { id: "vt-kayak", name: "Kayak", slug: "kayak", insuranceShow: "never", insuranceRequired: "optional", fields: [] };

function photo(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    vesselId: "v1",
    source: "harbormaster",
    sharedWithOwner: false,
    caption: "",
    width: 800,
    height: 600,
    sizeBytes: 500,
    createdAt: "2026-10-18T12:00:00Z",
    isHero: false,
    ...extra,
  };
}

function thread(extra: Record<string, unknown> = {}) {
  return {
    id: "t1",
    vesselId: "v1",
    vesselName: "Sea Breeze",
    ownerMemberId: "m1",
    ownerName: "Jane Doe",
    removedAt: null,
    awaitingOwner: false,
    readAt: null,
    canSend: true,
    cannotSendReason: null,
    messages: [],
    ...extra,
  };
}

const staffMessage = {
  id: "msg1",
  authorRole: "staff",
  authorName: "Boss Admin",
  body: "Your bow line is chafed.",
  asksReply: true,
  createdAt: "2026-10-18T14:00:00Z",
  unread: false,
  photos: [photo("p-sent", { sharedWithOwner: true, caption: "Chafed line" })],
};

const timeline = (privatePhoto: boolean) => [
  {
    at: "2026-10-17T10:00:00Z",
    kind: "application",
    event: "applied",
    title: "Applied for a Mooring permit",
    link: privatePhoto ? "/admin/permits/a1" : "/permits/a1",
  },
  ...(privatePhoto
    ? [{ at: "2026-10-18T09:00:00Z", kind: "photos", photosSource: "harbormaster", uploadedBy: "Boss Admin", photos: [photo("p-private", { caption: "Hull damage" })] }]
    : []),
  { at: "2026-10-18T14:00:00Z", kind: "message", message: staffMessage },
  {
    at: "2026-10-18T15:00:00Z",
    kind: "message",
    message: { id: "sys1", authorRole: "system", authorName: "", body: "The harbormaster shared 1 photo", asksReply: false, createdAt: "2026-10-18T15:00:00Z", unread: true, photos: [] },
  },
];

// The multipart body of an upload cannot be read back under jsdom (reading it never ends), so
// the test records the FormData the page hands to fetch, by URL, and the handler looks it up.
const uploadBodies = new Map<string, FormData[]>();
const realFetch = globalThis.fetch;
beforeEach(() => {
  uploadBodies.clear();
  vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (init?.body instanceof FormData) uploadBodies.set(url, [...(uploadBodies.get(url) ?? []), init.body]);
    return realFetch(input, init);
  });
});
afterEach(() => vi.restoreAllMocks());

function sharedOf(url: string): string | null {
  const bodies = uploadBodies.get(url) ?? [];
  const fd = bodies.shift();
  const v = fd?.get("shared");
  return typeof v === "string" ? v : null;
}

function adminPage() {
  return renderWithProviders(<VesselPage mode="admin" />, { route: "/admin/vessels/v1", path: "/admin/vessels/:id" });
}

function ownerPage() {
  return renderWithProviders(<VesselPage mode="personal" />, { route: "/account/vessels/v1", path: "/account/vessels/:id" });
}

function adminHandlers(extra: Parameters<typeof server.use> = []) {
  server.use(
    ...extra,
    http.get("*/api/v1/admin/vessels/v1", () => HttpResponse.json(adminVessel)),
    http.get("*/api/v1/admin/vessels/v1/photos", () => HttpResponse.json([])),
  );
}

function ownerHandlers(extra: Parameters<typeof server.use> = []) {
  server.use(
    ...extra,
    http.get("*/api/v1/vessel-types", () => HttpResponse.json([kayakType])),
    http.get("*/api/v1/vessels/v1", () => HttpResponse.json(ownerVessel)),
    http.get("*/api/v1/insurance-policies/mine", () => HttpResponse.json([])),
    http.get("*/api/v1/vessels/v1/photos", () => HttpResponse.json([])),
  );
}

describe("vessel conversation — admin", () => {
  it("uploads photos as NOT shared, sends their ids with Ask the owner to reply, then clears and reloads", async () => {
    const uploads: { shared: string | null }[] = [];
    const sent: unknown[] = [];
    const reads: string[] = [];
    let timelineReads = 0;
    let changed = 0;
    window.addEventListener(ACTION_ITEMS_CHANGED, () => changed++);
    let n = 0;
    adminHandlers([
      http.get("*/api/v1/admin/vessels/v1/messages", () => HttpResponse.json(thread())),
      http.get("*/api/v1/admin/vessels/v1/timeline", () => {
        timelineReads++;
        return HttpResponse.json(timelineReads > 1 ? [{ at: "2026-10-19T09:00:00Z", kind: "message", message: { ...staffMessage, body: "Please check it." } }] : []);
      }),
      http.post("*/api/v1/admin/vessels/v1/messages/read", () => {
        reads.push("admin");
        return new HttpResponse(null, { status: 204 });
      }),
      http.post("*/api/v1/admin/vessels/v1/photos", async ({ request }) => {
        uploads.push({ shared: sharedOf(request.url) });
        n++;
        return HttpResponse.json(photo(`up${n}`, { caption: "" }), { status: 201 });
      }),
      http.post("*/api/v1/admin/vessels/v1/messages", async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json(staffMessage, { status: 201 });
      }),
    ]);
    const { user } = adminPage();
    await screen.findByRole("heading", { name: "Sea Breeze" });
    await waitFor(() => expect(reads).toEqual(["admin"]));
    await waitFor(() => expect(changed).toBeGreaterThan(0));

    const composer = await screen.findByRole("group", { name: "Write to the owner" });
    expect(within(composer).getByText("Photos you send are shared with the owner and emailed to them.")).toBeInTheDocument();
    const files = [new File(["a"], "a.jpg", { type: "image/jpeg" }), new File(["b"], "b.jpg", { type: "image/jpeg" })];
    await user.upload(within(composer).getByLabelText("Add photos to the message"), files);
    expect(uploads).toHaveLength(0);
    const strip = await within(composer).findByRole("list", { name: "Photos to send" });
    expect(within(strip).getByText("a.jpg")).toBeInTheDocument();
    expect(within(strip).getByText("b.jpg")).toBeInTheDocument();

    await user.click(within(strip).getByRole("button", { name: "Remove photo 1" }));
    await user.type(within(composer).getByLabelText("Message"), "Your bow line is chafed.");
    await user.click(within(composer).getByRole("checkbox", { name: "Ask the owner to reply" }));
    await user.click(within(composer).getByRole("button", { name: "Send to Jane Doe" }));

    await waitFor(() => expect(sent).toEqual([{ body: "Your bow line is chafed.", photoIds: ["up1"], asksReply: true }]));
    expect(uploads).toEqual([{ shared: "false" }]);
    // The composer empties, and the timeline reads again with the new message.
    await waitFor(() => expect(within(composer).getByLabelText("Message")).toHaveValue(""));
    expect(within(composer).queryByRole("list", { name: "Photos to send" })).toBeNull();
    expect(within(composer).getByRole("checkbox", { name: "Ask the owner to reply" })).not.toBeChecked();
    expect(await screen.findByText("Please check it.")).toBeInTheDocument();
    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });

  it("replaces the composer with the server's reason", async () => {
    adminHandlers([
      http.get("*/api/v1/admin/vessels/v1/messages", () =>
        HttpResponse.json(thread({ canSend: false, cannotSendReason: "The owner removed this vessel." })),
      ),
    ]);
    adminPage();
    expect(await screen.findByText("The owner removed this vessel.")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Write to the owner" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Send to Jane Doe" })).toBeNull();
  });

  it("offers supported email choices and keeps in-app and SMS availability explicit", async () => {
    let sent: unknown;
    adminHandlers([
      http.get("*/api/v1/admin/vessels/v1/messages", () => HttpResponse.json(thread({ emailAvailable: true }))),
      http.post("*/api/v1/admin/vessels/v1/messages", async ({ request }) => { sent = await request.json(); return HttpResponse.json(staffMessage, { status: 201 }); }),
    ]);
    const { user } = adminPage();
    const composer = await screen.findByRole("group", { name: "Write to the owner" });
    expect(within(composer).getByRole("checkbox", { name: "Email" })).toBeChecked();
    expect(within(composer).getByRole("checkbox", { name: "In app" })).toBeDisabled();
    expect(within(composer).getByRole("checkbox", { name: "SMS · not set up" })).toBeDisabled();
    await user.click(within(composer).getByRole("checkbox", { name: "Email" }));
    expect(within(composer).getByText("Send to Jane Doe in the app. Photos you add go with it.")).toBeInTheDocument();
    await user.type(within(composer).getByLabelText("Message"), "In-app update");
    await user.click(within(composer).getByRole("button", { name: "Send to Jane Doe" }));
    await waitFor(() => expect(sent).toEqual({ body: "In-app update", photoIds: [], asksReply: false, notifyEmail: false }));
  });

  it("keeps a failed draft for retry and does not label a failed email as sent", async () => {
    let posts = 0;
    adminHandlers([
      http.get("*/api/v1/admin/vessels/v1/messages", () => HttpResponse.json(thread({ emailAvailable: false }))),
      http.get("*/api/v1/admin/vessels/v1/timeline", () => HttpResponse.json([
        { kind: "message", at: staffMessage.createdAt, message: { ...staffMessage, photos: [], emailRequested: true, emailStatus: "failed" } },
        { kind: "message", at: "2026-10-17T10:00:00Z", message: { ...staffMessage, id: "historic", body: "Historical", photos: [] } },
      ])),
      http.post("*/api/v1/admin/vessels/v1/messages", () => {
        posts++;
        return posts === 1 ? HttpResponse.json({ message: "Please retry this message." }, { status: 503 }) : HttpResponse.json(staffMessage, { status: 201 });
      }),
    ]);
    const { user } = adminPage();
    const composer = await screen.findByRole("group", { name: "Write to the owner" });
    expect(within(composer).getByRole("checkbox", { name: "Email · unavailable" })).toBeDisabled();
    expect(await screen.findByText("Email failed")).toBeInTheDocument();
    expect(screen.queryByText("Email sent")).toBeNull();
    await user.type(within(composer).getByLabelText("Message"), "Keep my draft");
    await user.click(within(composer).getByRole("button", { name: "Send to Jane Doe" }));
    expect(await within(composer).findByRole("alert")).toHaveTextContent("Please retry this message.");
    expect(within(composer).getByLabelText("Message")).toHaveValue("Keep my draft");
    await user.click(within(composer).getByRole("button", { name: "Send to Jane Doe" }));
    await waitFor(() => expect(within(composer).getByLabelText("Message")).toHaveValue(""));
    expect(posts).toBe(2);
  });

  it("shows the timeline with day headings, linked records, muted system entries and a private photo marked", async () => {
    adminHandlers([
      http.get("*/api/v1/admin/vessels/v1/messages", () => HttpResponse.json(thread())),
      http.get("*/api/v1/admin/vessels/v1/timeline", () => HttpResponse.json(timeline(true))),
    ]);
    adminPage();
    const tl = await screen.findByRole("list", { name: "Logbook history" });
    expect(await within(tl).findByRole("link", { name: "Applied for a Mooring permit" })).toHaveAttribute("href", "/admin/permits/a1");
    expect(await within(tl).findByText("Oct 18, 2026")).toBeInTheDocument();
    expect(within(tl).getByText("Boss Admin added 1 photo.")).toBeInTheDocument();
    expect(within(tl).getByText("Not shared")).toBeInTheDocument();
    expect(within(tl).getByText("Your bow line is chafed.")).toBeInTheDocument();
    expect(within(tl).getByText("Asked for a reply")).toBeInTheDocument();
    expect(within(tl).getByText("The harbormaster shared 1 photo")).toBeInTheDocument();
    // A message photo opens the full image in the admin's own area.
    const img = within(tl).getByRole("img", { name: "Chafed line" });
    expect(img).toHaveAttribute("src", "/api/v1/admin/vessels/v1/photos/p-sent/image?size=thumb");
    expect(img.closest("button")).toHaveAccessibleName("Open photo: Chafed line");
  });
});

describe("vessel conversation — owner", () => {
  it("shows the owner's timeline with no private photo, and replies with an owner photo", async () => {
    const sent: unknown[] = [];
    const uploads: { shared: string | null }[] = [];
    const reads: string[] = [];
    ownerHandlers([
      http.get("*/api/v1/vessels/v1/messages", () => HttpResponse.json(thread({ awaitingOwner: true }))),
      http.get("*/api/v1/vessels/v1/timeline", () => HttpResponse.json(timeline(false))),
      http.post("*/api/v1/vessels/v1/messages/read", () => {
        reads.push("owner");
        return new HttpResponse(null, { status: 204 });
      }),
      http.post("*/api/v1/vessels/v1/photos", async ({ request }) => {
        uploads.push({ shared: sharedOf(request.url) });
        return HttpResponse.json(photo("own1", { source: "owner", sharedWithOwner: true }), { status: 201 });
      }),
      http.post("*/api/v1/vessels/v1/messages", async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json({ ...staffMessage, authorRole: "owner" }, { status: 201 });
      }),
    ]);
    const { user } = ownerPage();
    const tl = await screen.findByRole("list", { name: "Logbook history" });
    expect(await within(tl).findByRole("link", { name: "Applied for a Mooring permit" })).toHaveAttribute("href", "/permits/a1");
    expect(within(tl).queryByText("Not shared")).toBeNull();
    expect(within(tl).getByRole("img", { name: "Chafed line" })).toHaveAttribute("src", "/api/v1/vessels/v1/photos/p-sent/image?size=thumb");
    await waitFor(() => expect(reads).toEqual(["owner"]));

    const composer = screen.getByRole("group", { name: "Reply" });
    expect(within(composer).queryByRole("checkbox", { name: "Ask the owner to reply" })).toBeNull();
    await user.upload(within(composer).getByLabelText("Add photos to the message"), new File(["a"], "a.jpg", { type: "image/jpeg" }));
    await within(composer).findByRole("list", { name: "Photos to send" });
    expect(uploads).toHaveLength(0);
    await user.type(within(composer).getByLabelText("Message"), "Fixed it.");
    await user.click(within(composer).getByRole("button", { name: "Send reply" }));
    await waitFor(() => expect(sent).toEqual([{ body: "Fixed it.", photoIds: ["own1"] }]));
    expect(uploads).toEqual([{ shared: null }]);
    // The owner's page holds the vessel form too: the composer is never a nested form.
    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });
});


it("queues multiple attachment drops locally and preserves successful private uploads across upload and send retries", async () => {
  let uploads = 0;
  const sharing: (string | null)[] = [];
  const sent: unknown[] = [];
  adminHandlers([
    http.get("*/api/v1/admin/vessels/v1/messages", () => HttpResponse.json(thread())),
    http.post("*/api/v1/admin/vessels/v1/photos", ({ request }) => {
      uploads++;
      sharing.push(sharedOf(request.url));
      if (uploads === 2) return HttpResponse.json({ message: "Retry the second attachment." }, { status: 503 });
      return HttpResponse.json(photo(`drop-${uploads}`, { caption: "" }), { status: 201 });
    }),
    http.post("*/api/v1/admin/vessels/v1/messages", async ({ request }) => {
      sent.push(await request.json());
      return sent.length === 1 ? HttpResponse.json({ message: "Retry this message." }, { status: 503 }) : HttpResponse.json(staffMessage, { status: 201 });
    }),
  ]);
  const { user } = adminPage();
  const composer = await screen.findByRole("group", { name: "Write to the owner" });
  const zone = within(composer).getByRole("region", { name: "Drop photos here" });
  await user.type(within(composer).getByLabelText("Message"), "Please check this tackle.");
  await user.click(within(composer).getByRole("checkbox", { name: "Ask the owner to reply" }));
  const files = ["a.jpg", "b.jpg", "c.jpg"].map((name) => new File([name], name, { type: "image/jpeg" }));
  fireEvent.drop(zone, { dataTransfer: { types: ["Files"], files: files.slice(0, 2) } });
  fireEvent.drop(zone, { dataTransfer: { types: ["Files"], files: files.slice(2) } });
  const strip = within(composer).getByRole("list", { name: "Photos to send" });
  expect(within(strip).getAllByRole("listitem")).toHaveLength(3);
  await user.click(within(strip).getByRole("button", { name: "Remove photo 2" }));
  expect(uploads).toBe(0);
  expect(sent).toHaveLength(0);
  await user.click(within(composer).getByRole("button", { name: "Send to Jane Doe" }));
  expect(await within(composer).findByRole("alert")).toHaveTextContent("Retry the second attachment.");
  expect(sent).toHaveLength(0);
  expect(within(composer).getByText("c.jpg")).toBeInTheDocument();
  expect(within(composer).getByLabelText("Message")).toHaveValue("Please check this tackle.");
  await user.click(within(composer).getByRole("button", { name: "Send to Jane Doe" }));
  expect(await within(composer).findByRole("alert")).toHaveTextContent("Retry this message.");
  expect(uploads).toBe(3);
  expect(sharing).toEqual(["false", "false", "false"]);
  expect(within(composer).getByRole("checkbox", { name: "Ask the owner to reply" })).toBeChecked();
  await user.click(within(composer).getByRole("button", { name: "Send to Jane Doe" }));
  await waitFor(() => expect(within(composer).getByLabelText("Message")).toHaveValue(""));
  expect(uploads).toBe(3);
  expect(sent).toEqual(Array(2).fill({ body: "Please check this tackle.", photoIds: ["drop-1", "drop-3"], asksReply: true }));
  expect(within(composer).queryByRole("list", { name: "Photos to send" })).toBeNull();
});

it("preserves message drafts and selections after invalid or too many dropped files", async () => {
  ownerHandlers();
  const { user } = ownerPage();
  const composer = await screen.findByRole("group", { name: "Reply" });
  const zone = within(composer).getByRole("region", { name: "Drop photos here" });
  await user.type(within(composer).getByLabelText("Message"), "My reply draft");
  fireEvent.drop(zone, { dataTransfer: { types: ["Files"], files: [new File(["a"], "keep.jpg", { type: "image/jpeg" })] } });
  fireEvent.drop(zone, { dataTransfer: { types: ["Files"], files: [new File(["pdf"], "bad.pdf", { type: "application/pdf" })] } });
  expect(within(composer).getByRole("alert")).toHaveTextContent("bad.pdf: use a JPEG, PNG or WebP photo.");
  expect(within(composer).getByText("keep.jpg")).toBeInTheDocument();
  const excess = Array.from({ length: 10 }, (_, i) => new File(["a"], `${i}.jpg`, { type: "image/jpeg" }));
  fireEvent.drop(zone, { dataTransfer: { types: ["Files"], files: excess } });
  expect(within(composer).getByRole("alert")).toHaveTextContent("Attach at most 10 photos to one message.");
  expect(within(composer).getByRole("list", { name: "Photos to send" }).children).toHaveLength(1);
  expect(within(composer).getByLabelText("Message")).toHaveValue("My reply draft");
  await user.click(within(composer).getByRole("button", { name: "Remove photo 1" }));
  expect(within(composer).queryByRole("list", { name: "Photos to send" })).toBeNull();
  expect(uploadBodies.size).toBe(0);
});

it("blocks attachment drops and removal while sending", async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  let uploads = 0;
  const sent: unknown[] = [];
  ownerHandlers([
    http.post("*/api/v1/vessels/v1/photos", async () => { uploads++; await pending; return HttpResponse.json(photo("busy-photo", { source: "owner" }), { status: 201 }); }),
    http.post("*/api/v1/vessels/v1/messages", async ({ request }) => { sent.push(await request.json()); return HttpResponse.json(staffMessage, { status: 201 }); }),
  ]);
  const { user } = ownerPage();
  const composer = await screen.findByRole("group", { name: "Reply" });
  const zone = within(composer).getByRole("region", { name: "Drop photos here" });
  fireEvent.drop(zone, { dataTransfer: { types: ["Files"], files: [new File(["a"], "first.jpg", { type: "image/jpeg" })] } });
  await user.click(within(composer).getByRole("button", { name: "Send reply" }));
  await waitFor(() => expect(uploads).toBe(1));
  expect(within(composer).getByRole("button", { name: "Remove photo 1" })).toBeDisabled();
  expect(within(composer).getByRole("button", { name: "Choose photos" })).toBeDisabled();
  fireEvent.drop(zone, { dataTransfer: { types: ["Files"], files: [new File(["b"], "blocked.jpg", { type: "image/jpeg" })] } });
  expect(within(composer).queryByText("blocked.jpg")).toBeNull();
  finish();
  await waitFor(() => expect(sent).toEqual([{ body: "", photoIds: ["busy-photo"] }]));
  expect(uploads).toBe(1);
});

it("keeps a separate modal draft when an in-flight message attachment finishes", async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  let uploads = 0;
  let messages = 0;
  let photoReads = 0;
  ownerHandlers([
    http.get("*/api/v1/vessels/v1/photos", () => { photoReads++; return HttpResponse.json([]); }),
    http.post("*/api/v1/vessels/v1/photos", async () => { uploads++; await pending; return HttpResponse.json(photo("message-attachment", { source: "owner" }), { status: 201 }); }),
    http.post("*/api/v1/vessels/v1/messages", () => { messages++; return HttpResponse.json(staffMessage, { status: 201 }); }),
  ]);
  const { user } = ownerPage();
  const composer = await screen.findByRole("group", { name: "Reply" });
  fireEvent.drop(within(composer).getByRole("region", { name: "Drop photos here" }), { dataTransfer: { types: ["Files"], files: [new File(["a"], "message.jpg", { type: "image/jpeg" })] } });
  await user.click(within(composer).getByRole("button", { name: "Send reply" }));
  await waitFor(() => expect(uploads).toBe(1));
  await user.click(screen.getByRole("button", { name: "Add photos" }));
  const dialog = screen.getByRole("dialog", { name: "Add photos" });
  await user.type(within(dialog).getByLabelText("Caption (optional)"), "Keep this modal draft");
  fireEvent.drop(within(dialog).getByRole("region", { name: "Drop photos here" }), { dataTransfer: { types: ["Files"], files: [new File(["b"], "standalone.jpg", { type: "image/jpeg" })] } });
  const previousReads = photoReads;
  finish();
  await waitFor(() => expect(messages).toBe(1));
  await waitFor(() => expect(photoReads).toBeGreaterThan(previousReads));
  expect(screen.getByRole("dialog", { name: "Add photos" })).toBe(dialog);
  expect(within(dialog).getByLabelText("Caption (optional)")).toHaveValue("Keep this modal draft");
  expect(within(dialog).getByText("standalone.jpg")).toBeInTheDocument();
  expect(uploads).toBe(1);
});
