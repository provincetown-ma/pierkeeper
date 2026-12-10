import { describe, it, expect, vi } from "vitest";
import { http, HttpResponse } from "msw";
import PermitRecord from "./PermitRecord";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";

// jsdom can't initialize WebGL, so MapLibre's real Map constructor throws and crashes the
// component (no error boundary). The mooring placement map is the documented jsdom carve-out
// (manual smoke); stub maplibre-gl so the page renders and we can assert the action bar.
vi.mock("maplibre-gl", async () => (await import("../test/maplibreMock")).maplibreModule);

// A non-mooring application (empty kind ⇒ no map) with a full linked vessel +
// insurance (one expired), a labeled custom-field answer, an events history, and
// one HM message in the thread.
const detail = {
  id: "a1",
  kind: "",
  status: "under_review",
  reference: "2026-0007",
  note: "Looking forward to the season.",
  createdAt: "2026-05-01T12:00:00Z",
  permitTypeName: "Kayak rack",
  permitNumber: "",
  fieldValues: { f1: "Sea Otter" },
  point: "",
  applicant: {
    userId: "u1",
    displayName: "Jane Boater",
    email: "jane@example.com",
    phone: "555-1212",
    accountStatus: "active",
    emailVerified: true,
    createdAt: "2026-01-01T00:00:00Z",
  },
  vessel: {
    id: "v1",
    name: "Sea Otter",
    typeName: "Kayak",
    lengthFt: 12,
    commercial: false,
    fieldValues: { registration_number: "MA-1234" },
    insurance: {
      id: "i1",
      insuredName: "Jane Boater",
      provider: "Acme Marine",
      policyNumber: "POL-9",
      effectiveDate: "2024-01-01",
      expiryDate: "2025-01-01", // expired (before today 2026)
    },
  },
  vesselSnapshot: { name: "Sea Otter", type: "Kayak", loaFt: 12, draftFt: 1 },
  events: [
    { fromStatus: null, toStatus: "submitted", actorKind: "applicant", actorName: "Jane Boater", createdAt: "2026-05-01T12:00:00Z" },
    { fromStatus: "submitted", toStatus: "under_review", actorKind: "admin", actorName: "Test Admin", createdAt: "2026-05-02T09:00:00Z" },
  ],
  messages: [
    { id: "m1", authorRole: "hm", authorName: "Test Admin", body: "Welcome aboard.", createdAt: "2026-05-02T10:00:00Z" },
  ],
  emailActivity: [
    {
      id: "e1",
      kind: "hm_message",
      subject: "New message about your Kayak rack application",
      recipientEmail: "jane@example.com",
      applicationMessageId: "m1",
      createdAt: "2026-05-02T10:00:01Z",
      deliveredAt: "2026-05-02T10:00:05Z",
      firstOpenedAt: "2026-05-02T10:05:00Z",
      lastOpenedAt: "2026-05-02T10:05:00Z",
      openCount: 1,
      clickCount: 1,
      lastClickedAt: "2026-05-02T10:06:00Z",
      events: [{ type: "clicked", occurredAt: "2026-05-02T10:06:00Z", clickedUrl: "https://x/applications" }],
    },
    {
      id: "e2",
      kind: "status_offered",
      subject: "A Kayak rack is available for you",
      recipientEmail: "jane@example.com",
      createdAt: "2026-05-03T09:00:00Z",
      deliveredAt: "2026-05-03T09:00:03Z",
      openCount: 0,
      clickCount: 0,
      events: [],
    },
  ],
};

// The permit-type catalog supplies the custom-field label (f1 → "Boat name").
const permitTypes = [
  {
    id: "t1",
    name: "Kayak rack",
    fields: [{ id: "f1", label: "Boat name", type: "text" }],
  },
];

// The tenant's required applicant-profile schema (admin read).
const profileSchema = {
  fields: [
    { key: "full_name", label: "Full name", type: "text", requirement: "required_to_submit", builtIn: true },
    { key: "mailing_address", label: "Mailing address", type: "address", requirement: "required_to_submit", builtIn: true },
  ],
  builtInFields: [],
};

// The record the workspace reads beside the review: the permit, its charges and activity.
const applicationRecord = {
  phase: "application",
  applicationId: "a1",
  permitTypeName: "Kayak rack",
  status: "under_review",
  fieldValues: {},
  charges: [],
  balanceCents: 0,
  paymentState: "unbilled",
  estimatedFeeCents: 5000,
  // The server's one conversation, oldest first: a message and the email that delivered it are
  // one entry (the email's record rides on the message, for an admin).
  activity: [
    { kind: "status", at: "2026-05-01T12:00:00Z", actorKind: "applicant", actorName: "Jane Boater", summary: "Application submitted", detail: "" },
    { kind: "status", at: "2026-05-02T09:00:00Z", actorKind: "harbormaster", actorName: "Test Admin", summary: "Application under review", detail: "" },
    {
      kind: "message", at: "2026-05-02T10:00:00Z", actorKind: "harbormaster", actorName: "Test Admin",
      summary: "The harbormaster wrote", detail: "", body: "Welcome aboard.", email: detail.emailActivity[0],
    },
    {
      kind: "email", at: "2026-05-03T09:00:00Z", actorKind: "system", actorName: "",
      summary: "A Kayak rack is available for you", detail: "Sent to jane@example.com · Delivered", email: detail.emailActivity[1],
    },
  ],
};

function mountDetail(d: Record<string, unknown> = detail, record: Record<string, unknown> = applicationRecord) {
  server.use(
    http.get("*/api/v1/permits/view/a1", () => HttpResponse.json(record)),
    http.get("*/api/v1/admin/applications/a1", () => HttpResponse.json(d)),
    http.get("*/api/v1/admin/permit-types", () => HttpResponse.json(permitTypes)),
    http.get("*/api/v1/admin/profile-fields", () => HttpResponse.json(profileSchema)),
  );
  return renderWithProviders(<PermitRecord mode="admin" />, {
    route: "/console/applications/a1",
    path: "/console/applications/:id",
  });
}

describe("PermitRecord — admin view", () => {
  it("renders applicant, vessel+insurance (expired), labeled field answer, thread, and history", async () => {
    mountDetail();

    // The applicant's name appears (header + applicant card + insured name).
    expect((await screen.findAllByText("Jane Boater")).length).toBeGreaterThan(0);
    // The human-readable reference shows in the detail header.
    expect(screen.getByText(/Application 2026-0007/)).toBeInTheDocument();
    expect(screen.getByText("jane@example.com")).toBeInTheDocument();
    expect(screen.getByText("555-1212")).toBeInTheDocument();

    // View-user link points at the applicant's user detail page.
    const viewUser = screen.getByRole("link", { name: /view user/i });
    expect(viewUser).toHaveAttribute("href", "/console/users/u1");

    // Vessel + insurance, with the Expired pill.
    expect(screen.getByText("Acme Marine")).toBeInTheDocument();
    expect(screen.getByText("Expired")).toBeInTheDocument();

    // Custom-field answer is labeled (NOT a raw UUID); the value is shown.
    expect(screen.getByText("Boat name")).toBeInTheDocument();
    // The vessel "Sea Otter" + the field answer "Sea Otter" both render.
    expect(screen.getAllByText("Sea Otter").length).toBeGreaterThan(0);
    // The raw field id must never be shown as a label.
    expect(screen.queryByText("f1")).not.toBeInTheDocument();

    // One History: the messages and the events as one conversation, oldest first.
    const history = await screen.findByRole("list", { name: "History" });
    const items = within(history).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("Application submitted");
    expect(items[1]).toHaveTextContent("Application under review");
    expect(items[2]).toHaveTextContent("Welcome aboard.");
    expect(items[2]).toHaveTextContent("Harbormaster · Test Admin");
    expect(items[3]).toHaveTextContent("A Kayak rack is available for you");
    // The old separate sections are gone.
    expect(screen.queryByText("Email activity")).not.toBeInTheDocument();
    expect(screen.queryByText("Correspondence")).not.toBeInTheDocument();
    // Before approval the record is not a permit yet, and says what approving will raise.
    expect(screen.getByText(/Not a permit yet\. Approving it issues the permit and raises its fee \(\$50\.00\)/)).toBeInTheDocument();
    expect(screen.queryByText("Waitlist position")).not.toBeInTheDocument();
  });

  it("shows each email's delivery as a collapsed status that expands to the full timeline", async () => {
    const { user } = mountDetail();
    await screen.findByText("Welcome aboard.");

    // Collapsed by default: each email shows only its FURTHEST stage — the message's email
    // reached Clicked, the offer notice only Delivered. Sent/Opened stay hidden until expanded.
    expect(screen.getAllByText("Clicked").length).toBe(1);
    expect(screen.getByText("Delivered")).toBeInTheDocument();
    expect(screen.queryByText("Sent")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Clicked/i }));
    expect(screen.getAllByText("Sent").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Opened/).length).toBeGreaterThan(0);
  });

  it("marks the thread read for this admin when the record opens", async () => {
    let marked = "";
    server.use(
      http.post("*/api/v1/admin/applications/:id/read", ({ params }) => {
        marked = params.id as string;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    mountDetail();
    await screen.findByText("Welcome aboard.");
    await waitFor(() => expect(marked).toBe("a1"));
  });

  it("filters the History by kind", async () => {
    const { user } = mountDetail();
    const history = await screen.findByRole("list", { name: "History" });
    expect(within(history).getAllByRole("listitem")).toHaveLength(4);

    const filters = screen.getByRole("group", { name: "Filter the history" });
    // Emails: the notice, and the message its email delivered.
    await user.click(within(filters).getByRole("button", { name: "Emails" }));
    expect(within(screen.getByRole("list", { name: "History" })).getAllByRole("listitem")).toHaveLength(2);
    // Status: the two status changes.
    await user.click(within(filters).getByRole("button", { name: "Status" }));
    expect(within(screen.getByRole("list", { name: "History" })).getAllByRole("listitem")).toHaveLength(2);
    // Payments: nothing yet.
    await user.click(within(filters).getByRole("button", { name: "Payments" }));
    expect(screen.getByText("Nothing of this kind yet.")).toBeInTheDocument();
  });

  it("shows a single terminal Approve (+ permit number) for a non-mooring app, no Start review", async () => {
    mountDetail();
    await screen.findAllByText("Jane Boater");
    // Approve = grant (terminal); permit-number field is inline for non-mooring types.
    expect(screen.getByRole("button", { name: /approve & issue permit/i })).toBeInTheDocument();
    expect(screen.getByText(/permit number/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^reject$/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^waitlist$/i })).toBeInTheDocument();
    // No Start-review gate anymore.
    expect(screen.queryByRole("button", { name: /start review/i })).not.toBeInTheDocument();
    // No map for a non-mooring application.
    expect(document.querySelector(".maplibregl-map")).toBeNull();
  });

  it("a mooring app at submitted shows Approve + Propose changes + Reject and no Start review", async () => {
    // The mooring app renders the placement map, which fetches GET /map for settings.
    server.use(http.get("*/api/v1/map", () => HttpResponse.json({ settings: {} })));
    mountDetail({
      ...detail,
      kind: "point",
      status: "submitted",
      applicant: {
        ...detail.applicant,
        profileValues: {
          full_name: "Jane Boater",
          mailing_address: { street: "1 Dock St", city: "Provincetown", state: "MA", zip: "02657" },
        },
        profileComplete: true,
      },
    });
    await screen.findAllByText("Jane Boater");
    // Approve places the mooring at the current pin (terminal); Propose changes + Reject too.
    expect(await screen.findByRole("button", { name: /approve & place mooring/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /propose changes/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^reject$/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /start review/i })).not.toBeInTheDocument();
  });

  it("clicking Approve on a mooring app posts to /grant", async () => {
    server.use(http.get("*/api/v1/map", () => HttpResponse.json({ settings: {} })));
    let granted: Record<string, unknown> | null = null;
    server.use(
      http.post("*/api/v1/admin/applications/a1/grant", async ({ request }) => {
        granted = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = mountDetail({
      ...detail,
      kind: "point",
      status: "submitted",
      applicant: { ...detail.applicant, profileComplete: true },
    });
    await screen.findAllByText("Jane Boater");
    await user.type(screen.getByPlaceholderText(/M-2026/), "M-1"); // permit number is required
    await user.click(await screen.findByRole("button", { name: /approve & place mooring/i }));
    await waitFor(() => expect(granted).not.toBeNull());
  });

  it("renders an hm_assigned input and includes its value in the /grant body", async () => {
    // The Kayak rack type carries a required HM-assigned field the HM fills at grant.
    const typesWithHM = [
      {
        id: "t1",
        name: "Kayak rack",
        fields: [
          { id: "f1", label: "Boat name", type: "text" },
          { id: "hm1", label: "Sticker color", type: "select", requirement: "required_to_submit", options: ["red", "blue"], hmAssigned: true },
        ],
      },
    ];
    let granted: Record<string, unknown> | null = null;
    server.use(
      http.get("*/api/v1/permits/view/a1", () => HttpResponse.json(applicationRecord)),
      http.get("*/api/v1/admin/applications/a1", () => HttpResponse.json(detail)),
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json(typesWithHM)),
      http.get("*/api/v1/admin/profile-fields", () => HttpResponse.json(profileSchema)),
      http.post("*/api/v1/admin/applications/a1/grant", async ({ request }) => {
        granted = (await request.json()) as Record<string, unknown>;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = renderWithProviders(<PermitRecord mode="admin" />, {
      route: "/console/applications/a1",
      path: "/console/applications/:id",
    });
    await screen.findAllByText("Jane Boater");

    // The HM-assigned section + its input render (a select keyed by the field id).
    expect(await screen.findByText(/harbormaster-assigned fields/i)).toBeInTheDocument();
    const colorInput = document.getElementById("hm-field-hm1") as HTMLSelectElement;
    expect(colorInput).not.toBeNull();
    await user.selectOptions(colorInput, "blue");

    await user.type(screen.getByPlaceholderText(/KR-2026/), "KR-1"); // permit number is required
    await user.click(screen.getByRole("button", { name: /approve & issue permit/i }));
    await waitFor(() => expect(granted).not.toBeNull());
    expect(granted!.fieldValues).toMatchObject({ hm1: "blue" });
  });

  it("posts request-info with the typed body and refetches", async () => {
    // Capture the POSTed body to assert request-info fires with the composed text.
    const captured: { body?: string } = {};
    server.use(
      http.post("*/api/v1/admin/applications/a1/request-info", async ({ request }) => {
        captured.body = ((await request.json()) as { body: string }).body;
        return new HttpResponse(null, { status: 204 });
      }),
    );

    const { user } = mountDetail();
    await screen.findAllByText("Jane Boater");

    await user.type(screen.getByPlaceholderText(/write a message|message|reply/i), "Please send your registration.");
    await user.click(screen.getByRole("checkbox", { name: "Ask for a reply" }));
    await user.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() => expect(captured.body).toBe("Please send your registration."));
  });
});

// ── Task 4.2: conditional grant + profile completeness + HM fill-in ──────────
// An approved application whose applicant's required profile is incomplete (missing
// mailing_address). The completeness indicator shows; the Grant action offers a
// "Grant conditionally"; the HM can edit/fill the applicant's profile.
const approvedIncomplete = {
  ...detail,
  status: "approved",
  applicant: {
    ...detail.applicant,
    profileValues: { full_name: "Jane Boater" }, // mailing_address missing
    profileComplete: false,
  },
};

describe("PermitRecord — admin view — conditional grant (Phase 4)", () => {
  it("shows the incomplete profile indicator with the missing field label", async () => {
    mountDetail(approvedIncomplete);
    await screen.findAllByText("Jane Boater");
    // The indicator names the missing required field (its label, not the raw key).
    expect(
      await screen.findByText(/profile incomplete.*missing.*mailing address/i),
    ).toBeInTheDocument();
  });

  it("offers Grant conditionally for an incomplete profile and posts conditional:true", async () => {
    let granted: Record<string, unknown> | null = null;
    server.use(
      http.post("*/api/v1/admin/applications/a1/grant", async ({ request }) => {
        granted = (await request.json()) as Record<string, unknown>;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = mountDetail(approvedIncomplete);
    await screen.findAllByText("Jane Boater");

    await user.type(screen.getByPlaceholderText(/2026/), "C-1"); // permit number is required
    await user.click(await screen.findByRole("button", { name: /grant conditionally/i }));
    await waitFor(() => expect(granted).not.toBeNull());
    expect(granted!.conditional).toBe(true);
  });

  it("HM fills in the applicant's missing profile field via PUT /admin/users/{id}/profile", async () => {
    let saved: Record<string, unknown> | null = null;
    let puts = 0;
    server.use(
      http.put("*/api/v1/admin/users/u1/profile", async ({ request }) => {
        puts++;
        saved = (await request.json()) as Record<string, unknown>;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = mountDetail(approvedIncomplete);
    await screen.findAllByText("Jane Boater");

    // Open the inline edit form for the applicant's profile.
    await user.click(await screen.findByRole("button", { name: /edit profile|fill in/i }));
    expect(document.querySelectorAll("form form")).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /save profile/i })).toBeNull();

    // Clicking Done before filling the required address shows an inline error and keeps the form open.
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText("This field is required.")).toBeInTheDocument();
    expect(puts).toBe(0);

    // Fill the missing mailing_address sub-form and click Done -> flushes and closes.
    await user.type(await screen.findByLabelText("Street"), "5 Harbor Way");
    await user.type(screen.getByLabelText("City"), "Provincetown");
    await user.type(screen.getByLabelText("State"), "MA");
    await user.type(screen.getByLabelText("ZIP"), "02657");
    await user.click(screen.getByRole("button", { name: "Done" }));

    await waitFor(() => expect(saved).not.toBeNull());
    expect((saved!.values as Record<string, unknown>).mailing_address).toMatchObject({
      street: "5 Harbor Way",
      city: "Provincetown",
      state: "MA",
      zip: "02657",
    });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Done" })).toBeNull());
  });

  it("shows a plain Approve (no conditional) when the profile is complete", async () => {
    mountDetail({
      ...detail,
      status: "approved",
      applicant: {
        ...detail.applicant,
        profileValues: {
          full_name: "Jane Boater",
          mailing_address: { street: "1 Dock St", city: "Provincetown", state: "MA", zip: "02657" },
        },
        profileComplete: true,
      },
    });
    await screen.findAllByText("Jane Boater");
    expect(await screen.findByText(/profile complete/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /approve & issue permit/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /grant conditionally/i })).not.toBeInTheDocument();
  });

});

describe("PermitRecord — admin view — the permit and its payments on the one record page", () => {
  const grantedRecord = {
    phase: "granted",
    permitId: "p1",
    applicationId: "a1",
    permitTypeName: "Kayak rack",
    permitNumber: "K-1",
    status: "active",
    periodStart: "2026-01-01",
    periodEnd: "2026-12-31",
    fieldValues: {},
    charges: [
      { id: "c1", kind: "permit_fee", description: "Kayak rack permit", amountCents: 5000, glCode: "4200", status: "paid", invoiceId: "inv-1", createdAt: "2026-01-01T00:00:00Z" },
    ],
    balanceCents: 0,
    paymentState: "paid",
    activity: [],
  };
  const invoice = {
    id: "inv-1",
    number: 1,
    reference: "2026-0001",
    status: "paid",
    memo: "",
    issuedAt: "2026-01-01T00:00:00Z",
    holderUserId: "u1",
    holderEmail: "jane@example.com",
    holderName: "Jane Boater",
    totalCents: 5000,
    balanceCents: 0,
    payable: false,
    charges: grantedRecord.charges,
    payments: [
      {
        id: "pay-1", amountCents: 5000, method: "check", status: "succeeded", reference: "#9",
        refundStatus: "none", refundedAmountCents: 0,
        charges: [{ id: "c1", invoiceId: "inv-1", invoiceReference: "2026-0001", description: "Kayak rack permit", amountCents: 5000, status: "paid" }],
      },
    ],
  };

  it("shows the permit number, payment state and invoice, and refunds and cancels from the menu", async () => {
    const refunds: { id: string; cancelPermit?: boolean }[] = [];
    server.use(
      http.get("*/api/v1/invoices/inv-1", () => HttpResponse.json(invoice)),
      http.post("*/api/v1/admin/payments/:id/refund", async ({ params, request }) => {
        const body = (await request.json()) as { cancelPermit?: boolean };
        refunds.push({ id: params.id as string, cancelPermit: body.cancelPermit });
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = mountDetail({ ...detail, status: "granted" }, grantedRecord);
    expect(await screen.findByText("#K-1")).toBeInTheDocument();
    expect(screen.getAllByText("Paid").length).toBeGreaterThan(0);
    const invoices = await screen.findByRole("list", { name: "Invoices" });
    expect(within(invoices).getByText("2026-0001")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Revoke permit" })).toBeInTheDocument();

    await user.click(within(invoices).getByRole("button", { name: /refund \$50\.00 payment/i }));
    const menu = screen.getByRole("group", { name: "Refund options" });
    expect(within(menu).getByText(/the office must return \$50\.00/)).toBeInTheDocument();
    await user.click(within(menu).getByRole("button", { name: /^Refund and cancel the permit/ }));
    await waitFor(() => expect(refunds).toEqual([{ id: "pay-1", cancelPermit: true }]));
  });

  it("assigns a pending permit number and revokes from the record page", async () => {
    const assigned: string[] = [];
    const revoked: string[] = [];
    server.use(
      http.get("*/api/v1/invoices/inv-1", () => HttpResponse.json(invoice)),
      http.post("*/api/v1/admin/permits/:id/assign-number", async ({ request }) => {
        assigned.push(((await request.json()) as { permitNumber: string }).permitNumber);
        return new HttpResponse(null, { status: 204 });
      }),
      http.post("*/api/v1/admin/permits/:id/revoke", async ({ params, request }) => {
        const body = (await request.json()) as { refund?: boolean };
        revoked.push(`${params.id as string}:${body.refund}`);
        return HttpResponse.json({ refundedCount: 1, refundedCents: 5000 });
      }),
    );
    const { user } = mountDetail({ ...detail, status: "granted" }, { ...grantedRecord, permitNumber: "" });
    await user.type(await screen.findByRole("textbox", { name: "Assign permit number" }), "K-9");
    await user.click(screen.getByRole("button", { name: "Assign #" }));
    await waitFor(() => expect(assigned).toEqual(["K-9"]));

    // The permit was paid, so the menu offers "Revoke and refund".
    await user.click(screen.getByRole("button", { name: "Revoke permit" }));
    await user.click(screen.getByRole("button", { name: /^Revoke and refund/ }));
    await waitFor(() => expect(revoked).toEqual(["p1:true"]));
  });

  it("includes specialConditions when granting and renders non-empty conditions on admin record", async () => {
    let granted: Record<string, unknown> | null = null;
    server.use(
      http.post("*/api/v1/admin/applications/a1/grant", async ({ request }) => {
        granted = (await request.json()) as Record<string, unknown>;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    const { user } = mountDetail(
      { ...detail, applicant: { ...detail.applicant, profileComplete: true } },
      { ...applicationRecord, standardConditions: "Display sticker.", specialConditions: "" },
    );
    await screen.findAllByText("Jane Boater");
    // Application phase shows standard conditions and hides empty special conditions.
    expect(screen.getByText("Standard conditions")).toBeInTheDocument();
    expect(screen.getByText("Display sticker.")).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Special conditions" })).not.toBeInTheDocument();

    // Rejects > 5000 chars inline without posting.
    const specBox = screen.getByLabelText(/special conditions/i);
    await user.click(specBox);
    await user.paste("x".repeat(5001));
    await user.type(screen.getByPlaceholderText(/KR-2026/), "KR-55");
    await user.click(screen.getByRole("button", { name: /approve & issue permit/i }));
    expect((await screen.findAllByText("Special conditions must be 5000 characters or fewer.")).length).toBeGreaterThan(0);
    expect(granted).toBeNull();

    // Valid special conditions post to /grant.
    await user.clear(specBox);
    await user.type(specBox, "Bow in only.");
    await user.click(screen.getByRole("button", { name: /approve & issue permit/i }));
    await waitFor(() => expect(granted).not.toBeNull());
    expect(granted!.specialConditions).toBe("Bow in only.");
  });

  it("shows both standard and special conditions on a granted admin permit record and hides when empty", async () => {
    mountDetail(
      { ...detail, status: "granted" },
      { ...grantedRecord, standardConditions: "No open flames.", specialConditions: "Use slip 4B." },
    );
    expect(await screen.findByText("#K-1")).toBeInTheDocument();
    expect(screen.getByText("Conditions")).toBeInTheDocument();
    expect(screen.getByText("Standard conditions")).toBeInTheDocument();
    expect(screen.getByText("No open flames.")).toBeInTheDocument();
    expect(screen.getByText("Special conditions")).toBeInTheDocument();
    expect(screen.getByText("Use slip 4B.")).toBeInTheDocument();
    expect(screen.queryByText("Waitlist position")).not.toBeInTheDocument();
  });

  it("shows waitlist position on waitlisted records in the admin view", async () => {
    server.use(
      http.get("*/api/v1/permits/view/a1", () =>
        HttpResponse.json({
          ...applicationRecord,
          status: "waitlisted",
          waitlistPosition: 2,
          waitlistSize: 5,
        }),
      ),
      http.get("*/api/v1/admin/applications/a1", () => HttpResponse.json({ ...detail, status: "waitlisted" })),
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json(permitTypes)),
      http.get("*/api/v1/admin/profile-fields", () => HttpResponse.json(profileSchema)),
    );
    renderWithProviders(<PermitRecord mode="admin" />, {
      route: "/console/permits/a1",
      path: "/console/permits/:key",
    });
    expect(await screen.findByText("Waitlist position")).toBeInTheDocument();
    expect(screen.getByText("#2 of 5")).toBeInTheDocument();
  });

  it("shows waitlist position on offered records in the admin view", async () => {
    server.use(
      http.get("*/api/v1/permits/view/a1", () =>
        HttpResponse.json({
          ...applicationRecord,
          status: "offered",
          waitlistPosition: 1,
          waitlistSize: 5,
        }),
      ),
      http.get("*/api/v1/admin/applications/a1", () => HttpResponse.json({ ...detail, status: "offered" })),
      http.get("*/api/v1/admin/permit-types", () => HttpResponse.json(permitTypes)),
      http.get("*/api/v1/admin/profile-fields", () => HttpResponse.json(profileSchema)),
    );
    renderWithProviders(<PermitRecord mode="admin" />, {
      route: "/console/permits/a1",
      path: "/console/permits/:key",
    });
    expect(await screen.findByText("Waitlist position")).toBeInTheDocument();
    expect(screen.getByText("#1 of 5")).toBeInTheDocument();
  });

  it("renders shared SubjectPills in RecordHistory for linked person, vessel, mooring, and invoice while omitting self scope", async () => {
    mountDetail(
      {
        ...detail,
        mooringId: "moor-1",
      },
      {
        ...applicationRecord,
        location: { kind: "mooring", label: "M-114" },
        charges: [
          {
            id: "c-1",
            kind: "permit_fee",
            description: "Mooring permit",
            amountCents: 10000,
            glCode: "4100",
            status: "owed",
            invoiceId: "inv-42",
            createdAt: "2026-05-01T00:00:00Z",
          },
        ],
      },
    );

    const history = await screen.findByRole("region", { name: "History" });
    const personPill = await within(history).findByRole("link", { name: /Person.*Jane Boater/ });
    expect(personPill).toHaveAttribute("href", "/console/users/u1");

    const vesselPill = within(history).getByRole("link", { name: /Vessel.*Sea Otter/ });
    expect(vesselPill).toHaveAttribute("href", "/console/vessels/v1");

    const mooringPill = within(history).getByRole("link", { name: /Mooring.*M-114/ });
    expect(mooringPill).toHaveAttribute("href", "/console/moorings/moor-1");
    expect(within(mooringPill).getByText("M-114")).toHaveClass("tideline-mono");

    const invoicePill = within(history).getByRole("link", { name: /Invoice/ });
    expect(invoicePill).toHaveAttribute("href", "/console/invoices/inv-42");

    // Current application/permit scope record is omitted from SubjectPills.
    expect(within(history).queryByRole("link", { name: /^(Permit|Application)/ })).toBeNull();
    // Timestamps use .tideline-tabular and History listitem count remains exact.
    const list = within(history).getByRole("list", { name: "History" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(4);
    expect(list.querySelectorAll("time.tideline-tabular")).toHaveLength(4);
  });
});
