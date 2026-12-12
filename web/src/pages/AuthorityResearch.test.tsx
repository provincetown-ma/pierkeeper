import { describe, it, expect, vi } from "vitest";
import { fireEvent } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import Municipality from "./Municipality";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { defaultMe, server } from "../test/server";

vi.mock("../map/LocationPicker", () => ({
  DEFAULT_LOCATION: { centerLng: -70.5, centerLat: 42.3, zoom: 8 },
  LocationPicker: () => <div data-testid="location-picker" />,
}));

const superMe = {
  ...defaultMe,
  id: "s1",
  email: "ops@harbor.app",
  role: undefined,
  realm: "platform",
  isPlatformAdmin: true,
};

const baseFields = [
  {
    key: "moorings.how_to_get",
    label: "How to get a mooring",
    groupKey: "moorings",
    valueType: "text",
    isPublic: true,
    comparable: false,
    state: "approved",
    builtIn: true,
    sortOrder: 10,
  },
  {
    key: "moorings.waitlist",
    label: "Mooring waitlist",
    groupKey: "moorings",
    valueType: "boolean",
    isPublic: true,
    comparable: true,
    state: "approved",
    builtIn: true,
    sortOrder: 30,
  },
  {
    key: "moorings.dinghy_rack",
    label: "Dinghy rack fee",
    groupKey: "moorings",
    valueType: "text",
    isPublic: true,
    comparable: false,
    state: "proposed",
    builtIn: false,
    sortOrder: 95,
  },
  {
    key: "office.phone",
    label: "Office phone",
    groupKey: "office",
    valueType: "phone",
    isPublic: true,
    comparable: false,
    state: "approved",
    builtIn: true,
    sortOrder: 30,
  },
  {
    key: "office.hours",
    label: "Office hours",
    groupKey: "office",
    valueType: "text",
    isPublic: true,
    comparable: false,
    state: "approved",
    builtIn: true,
    sortOrder: 60,
  },
  {
    key: "office.email",
    label: "Office email",
    groupKey: "office",
    valueType: "email",
    isPublic: true,
    comparable: false,
    state: "approved",
    builtIn: true,
    sortOrder: 40,
  },
  {
    key: "transient.booking_link",
    label: "Transient booking link",
    groupKey: "transient",
    valueType: "link",
    isPublic: true,
    comparable: false,
    state: "approved",
    builtIn: true,
    sortOrder: 20,
  },
  {
    key: "links.regulations",
    label: "Harbor regulations link",
    groupKey: "links",
    valueType: "link",
    isPublic: true,
    comparable: false,
    state: "approved",
    builtIn: true,
    sortOrder: 10,
  },
  {
    key: "moorings.fee",
    label: "Mooring fee",
    groupKey: "moorings",
    valueType: "rate",
    isPublic: true,
    comparable: true,
    state: "approved",
    builtIn: true,
    sortOrder: 20,
  },
  {
    key: "transient.season",
    label: "Transient season",
    groupKey: "transient",
    valueType: "date_range",
    isPublic: true,
    comparable: false,
    state: "approved",
    builtIn: true,
    sortOrder: 30,
  },
  {
    key: "moorings.max_length",
    label: "Maximum vessel length",
    groupKey: "moorings",
    valueType: "number",
    unit: "ft",
    isPublic: true,
    comparable: true,
    state: "approved",
    builtIn: true,
    sortOrder: 40,
  },
];

function makeWellfleetWorkspace() {
  const fields = structuredClone(baseFields);
  const approvedFacts = [
    {
      id: "app-1",
      townGeoid: "2500174385",
      fieldKey: "moorings.how_to_get",
      fieldLabel: "How to get a mooring",
      groupKey: "moorings",
      valueType: "text",
      fieldState: "approved",
      value: "Apply at Harbor Office",
      qualifiers: {},
      qualifierKey: "",
      displayOrder: 0,
      sourceUrl: "https://www.wellfleet-ma.gov/harbor",
      sourceKind: "official",
      quote: "Apply at the Harbor Office.",
      readAt: "2026-12-08T10:00:00Z",
      lastConfirmedAt: "2026-12-09T10:00:00Z",
      state: "approved",
      autoApproved: true,
      editedByReviewer: false,
      proposerName: "Research bot (API key)",
      createdAt: "2026-12-08T10:00:00Z",
    },
    {
      id: "app-2",
      townGeoid: "2500174385",
      fieldKey: "office.phone",
      fieldLabel: "Office phone",
      groupKey: "office",
      valueType: "phone",
      fieldState: "approved",
      value: "+15083490320",
      qualifiers: {},
      qualifierKey: "",
      displayOrder: 0,
      sourceUrl: "https://www.wellfleet-ma.gov/harbor",
      sourceKind: "official",
      quote: "",
      readAt: "2026-12-08T10:00:00Z",
      lastConfirmedAt: "2026-12-09T10:00:00Z",
      state: "approved",
      autoApproved: false,
      editedByReviewer: false,
      proposerName: "ops@harbor.app",
      createdAt: "2026-12-08T10:00:00Z",
    },
  ];
  const proposedFacts = [
    {
      id: "prop-waitlist",
      townGeoid: "2500174385",
      fieldKey: "moorings.waitlist",
      fieldLabel: "Mooring waitlist",
      groupKey: "moorings",
      valueType: "boolean",
      fieldState: "approved",
      value: true,
      qualifiers: {},
      qualifierKey: "",
      displayOrder: 0,
      sourceUrl: "https://www.wellfleet-ma.gov/harbor",
      sourceKind: "official",
      quote: "Waitlist is open.",
      readAt: "2026-12-09T09:00:00Z",
      confidence: 0.95,
      state: "proposed",
      autoApproved: false,
      editedByReviewer: false,
      proposerName: "Research bot (API key)",
      createdAt: "2026-12-09T09:00:00Z",
    },
    {
      id: "prop-locked",
      townGeoid: "2500174385",
      fieldKey: "moorings.dinghy_rack",
      fieldLabel: "Dinghy rack fee",
      groupKey: "moorings",
      valueType: "text",
      fieldState: "proposed",
      value: "$50/season",
      qualifiers: {},
      qualifierKey: "",
      displayOrder: 0,
      sourceUrl: "https://www.wellfleet-ma.gov/harbor",
      sourceKind: "official",
      quote: "",
      readAt: "2026-12-09T09:00:00Z",
      confidence: 0.96,
      state: "proposed",
      autoApproved: false,
      editedByReviewer: false,
      proposerName: "Research bot (API key)",
      createdAt: "2026-12-09T09:00:00Z",
    },
    {
      id: "prop-hours",
      townGeoid: "2500174385",
      fieldKey: "office.hours",
      fieldLabel: "Office hours",
      groupKey: "office",
      valueType: "text",
      fieldState: "approved",
      value: "8am-4pm",
      qualifiers: {},
      qualifierKey: "",
      displayOrder: 0,
      sourceUrl: "https://www.wellfleet-ma.gov/harbor",
      sourceKind: "official",
      quote: "Mon-Fri 8am-4pm",
      readAt: "2026-12-09T09:00:00Z",
      confidence: 0.92,
      state: "proposed",
      autoApproved: false,
      editedByReviewer: false,
      proposerName: "Research bot (API key)",
      createdAt: "2026-12-09T09:00:00Z",
    },
    {
      id: "prop-phone-same",
      townGeoid: "2500174385",
      fieldKey: "office.phone",
      fieldLabel: "Office phone",
      groupKey: "office",
      valueType: "phone",
      fieldState: "approved",
      value: "+15083490320",
      qualifiers: {},
      qualifierKey: "",
      displayOrder: 0,
      sourceUrl: "https://www.wellfleet-ma.gov/harbor",
      sourceKind: "official",
      quote: "",
      readAt: "2026-12-09T09:00:00Z",
      confidence: 0.85,
      state: "proposed",
      autoApproved: false,
      editedByReviewer: false,
      proposerName: "Research bot (API key)",
      createdAt: "2026-12-09T09:00:00Z",
      replacesFact: {
        id: "app-2",
        value: "+15083490320",
        sourceUrl: "https://www.wellfleet-ma.gov/harbor",
      },
    },
    {
      id: "prop-vendor",
      townGeoid: "2500174385",
      fieldKey: "transient.booking_link",
      fieldLabel: "Transient booking link",
      groupKey: "transient",
      valueType: "link",
      fieldState: "approved",
      value: "https://dockwa.com/wellfleet",
      qualifiers: {},
      qualifierKey: "",
      displayOrder: 0,
      sourceUrl: "https://dockwa.com/wellfleet",
      sourceKind: "vendor_portal",
      linkedFromUrl: "https://www.wellfleet-ma.gov/harbor",
      quote: "",
      readAt: "2026-12-09T09:00:00Z",
      confidence: 0.99,
      state: "proposed",
      autoApproved: false,
      editedByReviewer: false,
      proposerName: "Research bot (API key)",
      createdAt: "2026-12-09T09:00:00Z",
    },
    {
      id: "prop-regs",
      townGeoid: "2500174385",
      fieldKey: "links.regulations",
      fieldLabel: "Harbor regulations link",
      groupKey: "links",
      valueType: "link",
      fieldState: "approved",
      value: "https://www.mass.gov/wellfleet-harbor-regs",
      qualifiers: {},
      qualifierKey: "",
      displayOrder: 0,
      sourceUrl: "https://www.mass.gov/wellfleet-harbor-regs",
      sourceKind: "state",
      quote: "",
      readAt: "2026-12-09T09:00:00Z",
      confidence: 0.93,
      state: "proposed",
      autoApproved: false,
      editedByReviewer: false,
      proposerName: "Research bot (API key)",
      createdAt: "2026-12-09T09:00:00Z",
    },
  ];
  return {
    authority: {
      name: "Wellfleet",
      slug: "wellfleet-ma",
      active: false,
      isCustomer: false,
      tenantId: null,
      primaryColor: null,
      logoUrl: null,
      townGeoid: "2500174385",
      townName: "Wellfleet",
      state: "MA",
      coastal: true,
      hidden: false,
      website: "https://www.wellfleet-ma.gov",
      researchStatus: "needs_review",
      needsReviewCount: 6,
      lastResearchedAt: "2026-12-09T09:00:00Z",
      researchState: { townGeoid: "2500174385", slug: "wellfleet-ma" },
    },
    approvedFacts,
    proposedFacts,
    fields,
    proposedFields: fields.filter((f) => f.state === "proposed"),
    settings: {
      autoApproveEnabled: false,
      autoApproveThreshold: 0.9,
      updatedAt: "2026-12-09T00:00:00Z",
      updatedByEmail: "ops@harbor.app",
    },
    auditLog: [
      {
        id: "aud-1",
        action: "research.submission.create",
        actorEmail: "Research bot (API key)",
        detail: { townGeoid: "2500174385" },
        createdAt: "2026-12-09T09:00:00Z",
      },
    ],
  };
}

describe("Authority research review workspace", () => {
  it("supports click/drag approve with Undo, field unlock, inline edit & personal-data refusal, manual add, reorder, remove, bulk approve, settings, and zero nested forms", async () => {
    const state = makeWellfleetWorkspace();
    const decisions: Array<{ id: string; body: Record<string, unknown> }> = [];
    const reorderCalls: unknown[] = [];

    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json(superMe)),
      http.get("*/api/v1/admin/authorities/wellfleet-ma/research", () => HttpResponse.json(state)),
      http.post("*/api/v1/admin/authorities/wellfleet-ma/research/fields/:id/decision", async ({ params }) => {
        const key = String(params.id);
        const fld = state.fields.find((f) => f.key === key);
        if (fld) fld.state = "approved";
        state.proposedFields = state.fields.filter((f) => f.state === "proposed");
        for (const pf of state.proposedFacts) {
          if (pf.fieldKey === key) pf.fieldState = "approved";
        }
        return HttpResponse.json(fld);
      }),
      http.post("*/api/v1/admin/authorities/wellfleet-ma/research/facts/bulk-approve", () => {
        const eligible = state.proposedFacts.filter(
          (f) =>
            f.confidence != null &&
            f.confidence >= state.settings.autoApproveThreshold &&
            f.fieldState === "approved" &&
            (f.sourceKind === "official" || f.sourceKind === "state"),
        );
        const ids = eligible.map((f) => f.id);
        for (const f of eligible) {
          state.approvedFacts.push({
            ...f,
            state: "approved",
            autoApproved: false,
            editedByReviewer: false,
            lastConfirmedAt: "2026-12-09T11:00:00Z",
          } as (typeof state.approvedFacts)[number]);
        }
        state.proposedFacts = state.proposedFacts.filter((f) => !ids.includes(f.id));
        return HttpResponse.json({ approvedCount: ids.length, approvedFactIds: ids });
      }),
      http.post("*/api/v1/admin/authorities/wellfleet-ma/research/facts/:id/decision", async ({ params, request }) => {
        const id = String(params.id);
        const body = (await request.json()) as Record<string, unknown>;
        decisions.push({ id, body });

        if (body.decision === "reject") {
          state.approvedFacts = state.approvedFacts.filter((f) => f.id !== id);
          state.proposedFacts = state.proposedFacts.filter((f) => f.id !== id);
          return HttpResponse.json({ id, state: "rejected" });
        }

        if (
          typeof body.value === "string" &&
          (body.value.includes("Capt.") || body.value.includes("gmail.com"))
        ) {
          return HttpResponse.json(
            {
              message: "Office fields must hold generic office contacts without personal titles or contact prefixes.",
              field: "value",
            },
            { status: 400 },
          );
        }

        const idx = state.proposedFacts.findIndex((f) => f.id === id);
        if (idx >= 0) {
          const [moved] = state.proposedFacts.splice(idx, 1);
          const approved = {
            ...moved,
            value: (body.value !== undefined ? body.value : moved.value) as never,
            state: "approved",
            editedByReviewer: body.decision === "edit_and_approve",
            lastConfirmedAt: "2026-12-09T11:00:00Z",
          };
          state.approvedFacts.push(approved as (typeof state.approvedFacts)[number]);
          return HttpResponse.json(approved);
        }
        return HttpResponse.json({ message: "Not found" }, { status: 404 });
      }),
      http.post("*/api/v1/admin/authorities/wellfleet-ma/research/facts", async ({ request }) => {
        const body = (await request.json()) as {
          fieldKey: string;
          value: unknown;
          sourceUrl: string;
        };
        if (typeof body.value === "string" && body.value.includes("gmail.com")) {
          return HttpResponse.json(
            { message: "Office email cannot use a consumer webmail domain.", field: "value" },
            { status: 400 },
          );
        }
        const fld = state.fields.find((f) => f.key === body.fieldKey)!;
        const created = {
          id: `manual-${state.approvedFacts.length + 1}`,
          townGeoid: "2500174385",
          fieldKey: fld.key,
          fieldLabel: fld.label,
          groupKey: fld.groupKey,
          valueType: fld.valueType,
          fieldState: "approved",
          value: body.value as never,
          qualifiers: {},
          qualifierKey: "",
          displayOrder: 0,
          sourceUrl: body.sourceUrl,
          sourceKind: "official",
          quote: "",
          readAt: "2026-12-09T11:00:00Z",
          lastConfirmedAt: "2026-12-09T11:00:00Z",
          state: "approved",
          autoApproved: false,
          editedByReviewer: false,
          proposerName: "ops@harbor.app",
          createdAt: "2026-12-09T11:00:00Z",
        };
        state.approvedFacts.push(created as (typeof state.approvedFacts)[number]);
        return HttpResponse.json(created, { status: 201 });
      }),
      http.patch("*/api/v1/admin/authorities/wellfleet-ma/research/facts/:id", async ({ params, request }) => {
        const id = String(params.id);
        const body = (await request.json()) as { value?: unknown };
        if (typeof body.value === "string" && body.value.includes("Capt.")) {
          return HttpResponse.json(
            { message: "Office fields must hold generic office contacts without personal titles.", field: "value" },
            { status: 400 },
          );
        }
        const row = state.approvedFacts.find((f) => f.id === id)!;
        if (body.value !== undefined) row.value = body.value as never;
        row.editedByReviewer = true;
        return HttpResponse.json(row);
      }),
      http.put("*/api/v1/admin/authorities/wellfleet-ma/research/facts/order", async ({ request }) => {
        const body = (await request.json()) as { groupKey: string; factIds: string[] };
        reorderCalls.push(body);
        const others = state.approvedFacts.filter((f) => f.groupKey !== body.groupKey);
        const groupMap = new Map(
          state.approvedFacts.filter((f) => f.groupKey === body.groupKey).map((f) => [f.id, f]),
        );
        const reordered = body.factIds.map((id, i) => ({
          ...groupMap.get(id)!,
          displayOrder: i,
        }));
        state.approvedFacts = [...others, ...reordered];
        return HttpResponse.json(reordered);
      }),
      http.put("*/api/v1/admin/research/settings", async ({ request }) => {
        const body = (await request.json()) as { autoApproveEnabled: boolean; autoApproveThreshold: number };
        state.settings = {
          ...state.settings,
          autoApproveEnabled: body.autoApproveEnabled,
          autoApproveThreshold: body.autoApproveThreshold,
        };
        return HttpResponse.json(state.settings);
      }),
    );

    const { user } = renderWithProviders(<Municipality />, {
      route: "/console/authorities/wellfleet-ma/research",
      path: "/console/authorities/:slug/research",
      apex: true,
    });

    // Header & badges
    expect(await screen.findByRole("heading", { level: 1, name: "Wellfleet" })).toBeInTheDocument();
    expect(screen.getByText("Coastal")).toBeInTheDocument();
    expect(screen.getByText("Needs review · 6")).toBeInTheDocument();
    expect(screen.getByText(/From the town's website, checked/)).toBeInTheDocument();
    expect(screen.getByText("Auto")).toBeInTheDocument();

    // Preview width toggle: Desktop -> 390 px
    const frame = screen.getByTestId("town-sheet-frame");
    expect(frame).toHaveAttribute("data-preview-width", "desktop");
    await user.click(screen.getByRole("button", { name: "390 px" }));
    expect(frame).toHaveAttribute("data-preview-width", "390");

    // Child ↗ link has draggable=false and does NOT open row editor
    const sourceLink = within(frame).getByRole("link", { name: "Open source for How to get a mooring" });
    expect(sourceLink).toHaveAttribute("draggable", "false");
    await user.click(sourceLink);
    expect(screen.queryByRole("button", { name: "Remove from town sheet" })).toBeNull();

    // Changed only toggle hides prop-phone-same (identical to app-2)
    const rightRail = screen.getByRole("region", { name: "Office, ramp & links" });
    expect(within(rightRail).getByText("Office phone")).toBeInTheDocument();
    await user.click(within(rightRail).getByLabelText("Changed only"));
    expect(within(rightRail).queryByText("Office phone")).toBeNull();
    await user.click(within(rightRail).getByLabelText("Changed only"));

    // 1. Click unlocked suggestion card (Mooring waitlist) -> approves immediately with Undo toast
    const waitlistCard = screen.getByRole("article", { name: "Suggestion for Mooring waitlist" });
    await user.click(waitlistCard);
    expect(await screen.findByText("Fact approved.")).toBeInTheDocument();
    expect(await within(frame).findByText("Mooring waitlist")).toBeInTheDocument();

    // Click Undo on the flash toast -> unpublishes it
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByText("Fact removed from town sheet.")).toBeInTheDocument();
    await waitFor(() => expect(within(frame).queryByText("Mooring waitlist")).toBeNull());

    // 2. Locked card (Dinghy rack fee) -> Approve field -> Drag onto Town Sheet to approve
    const lockedCard = screen.getByRole("article", { name: "Suggestion for Dinghy rack fee" });
    expect(within(lockedCard).getByText("Approve field first")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Approve field" }));
    expect(await screen.findByText("Field approved.")).toBeInTheDocument();

    const unlockedDinghy = await screen.findByRole("article", { name: "Suggestion for Dinghy rack fee" });
    fireEvent.dragStart(unlockedDinghy);
    fireEvent.dragOver(frame);
    expect(frame.className).toContain("ring-tideline-magenta");
    fireEvent.drop(frame);
    fireEvent.dragEnd(unlockedDinghy);
    expect(await within(frame).findByText("$50/season")).toBeInTheDocument();

    // 3. Reorder approved rows in Moorings (How to get a mooring + Dinghy rack fee) via drag-and-drop
    const mooringsSection = within(frame).getByLabelText("Moorings");
    const dinghyRow = within(mooringsSection).getByText("Dinghy rack fee").closest("li")!;
    const howToRow = within(mooringsSection).getByText("How to get a mooring").closest("li")!;
    fireEvent.dragStart(dinghyRow);
    // Dragged DOM node stays mounted during drag!
    expect(within(mooringsSection).getByText("Dinghy rack fee")).toBeInTheDocument();
    fireEvent.dragOver(howToRow);
    fireEvent.drop(howToRow);
    fireEvent.dragEnd(dinghyRow);
    await waitFor(() => expect(reorderCalls.length).toBeGreaterThanOrEqual(1));
    expect(reorderCalls[0]).toEqual({
      groupKey: "moorings",
      factIds: ["prop-locked", "app-1"],
    });

    // 4. Inline edit on Office hours suggestion -> Edit -> personal data refusal -> valid Edit & approve
    const hoursCard = screen.getByRole("article", { name: "Suggestion for Office hours" });
    await user.click(within(hoursCard).getByRole("button", { name: "Edit" }));
    const hoursInput = within(hoursCard).getByLabelText("Value");
    await user.clear(hoursInput);
    await user.type(hoursInput, "Ask Capt. Bob");
    await user.click(within(hoursCard).getByRole("button", { name: "Save & approve" }));
    expect(
      await within(hoursCard).findByText(
        "Office fields must hold generic office contacts without personal titles or contact prefixes.",
      ),
    ).toBeInTheDocument();

    await user.clear(hoursInput);
    await user.type(hoursInput, "Mon-Fri 8am-4:30pm");
    await user.click(within(hoursCard).getByRole("button", { name: "Save & approve" }));
    expect(await within(frame).findByText("Mon-Fri 8am-4:30pm")).toBeInTheDocument();

    // 5. Manual + Add fact -> personal-data refusal -> valid publish
    await user.click(screen.getByRole("button", { name: "+ Add fact" }));
    const previewRegion = screen.getByRole("region", { name: "Town Sheet preview" });
    await user.selectOptions(within(previewRegion).getByLabelText("Field"), "office.email");
    await user.type(within(previewRegion).getByLabelText("Value"), "bob@gmail.com");
    await user.type(within(previewRegion).getByLabelText("Source URL"), "https://www.wellfleet-ma.gov/harbor");
    await user.click(within(previewRegion).getByRole("button", { name: "Publish fact" }));
    expect(
      await within(previewRegion).findByText("Office email cannot use a consumer webmail domain."),
    ).toBeInTheDocument();

    await user.clear(within(previewRegion).getByLabelText("Value"));
    await user.type(within(previewRegion).getByLabelText("Value"), "harbormaster@wellfleet-ma.gov");
    await user.click(within(previewRegion).getByRole("button", { name: "Publish fact" }));
    expect(await within(frame).findByText("harbormaster@wellfleet-ma.gov")).toBeInTheDocument();

    // 6. Click approved row -> edit -> Remove from town sheet
    await user.click(within(frame).getByRole("button", { name: "Edit Office hours" }));
    await user.click(within(frame).getByRole("button", { name: "Remove from town sheet" }));
    await waitFor(() => expect(within(frame).queryByText("Mon-Fri 8am-4:30pm")).toBeNull());

    // 7. Bulk approve button ("Approve 1 at or above 0.90" for Harbor regulations link)
    const bulkBtn = await screen.findByRole("button", { name: /Approve \d+ at or above 0\.90/ });
    await user.click(bulkBtn);
    expect(await within(frame).findByText("Harbor regulations link")).toBeInTheDocument();

    // 8. Bottom drawer: Auto-approve settings + Audit log
    const settingsToggle = screen.getByRole("button", { name: /Auto-approve settings/ });
    expect(settingsToggle).toHaveAttribute("aria-expanded", "false");
    await user.click(settingsToggle);
    await user.click(screen.getByLabelText("Automatically approve qualifying facts"));
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText("Auto-approve settings saved.")).toBeInTheDocument();

    const auditToggle = screen.getByRole("button", { name: /Audit log/ });
    expect(auditToggle).toHaveAttribute("aria-expanded", "false");
    await user.click(auditToggle);
    expect(await screen.findByText("research.submission.create")).toBeInTheDocument();

    expect(document.querySelectorAll("form form")).toHaveLength(0);
    expect(decisions.length).toBeGreaterThanOrEqual(4);
  });

  it("activates a non-customer Authority from the header and renders customer Town Sheet note", async () => {
    let activatedPayload: Record<string, unknown> | null = null;
    const ws = makeWellfleetWorkspace();
    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json(superMe)),
      http.get("*/api/v1/admin/authorities/wellfleet-ma/research", () => HttpResponse.json(ws)),
      http.post("*/api/v1/admin/authorities/activate", async ({ request }) => {
        activatedPayload = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({
          id: "m-wellfleet",
          slug: "wellfleet-ma",
          name: "Wellfleet",
          primaryColor: "#0369a1",
          admins: [],
          createdAt: "2026-12-09T11:00:00Z",
        });
      }),
    );

    const firstRender = renderWithProviders(<Municipality />, {
      route: "/console/authorities/wellfleet-ma",
      path: "/console/authorities/:slug",
      apex: true,
    });
    const { user } = firstRender;

    await user.click(await screen.findByRole("button", { name: "Activate Authority" }));
    fireEvent.change(screen.getByLabelText("Activation brand color"), { target: { value: "#0369a1" } });
    await user.click(screen.getByRole("button", { name: "Confirm activation" }));
    expect(await screen.findByText("Authority activated.")).toBeInTheDocument();
    expect(activatedPayload).toEqual({ townGeoid: "2500174385", primaryColor: "#0369a1" });
    firstRender.unmount();

    // Customer Authority shows PierKeeper actions + Console note + Open town chart ->
    const customerWs = {
      ...ws,
      authority: {
        ...ws.authority,
        active: true,
        isCustomer: true,
        tenantId: "m-wellfleet",
        primaryColor: "#0369a1",
      },
      municipality: {
        id: "m-wellfleet",
        slug: "wellfleet-ma",
        name: "Wellfleet",
        primaryColor: "#0369a1",
        admins: [],
        createdAt: "2026-12-09T11:00:00Z",
      },
    };
    server.use(
      http.get("*/api/v1/admin/authorities/wellfleet-ma/research", () => HttpResponse.json(customerWs)),
    );
    const secondRender = renderWithProviders(<Municipality />, {
      route: "/console/authorities/wellfleet-ma",
      path: "/console/authorities/:slug",
      apex: true,
    });
    const user2 = secondRender.user;

    expect(
      await screen.findByText(
        "Researched facts stay in Console and do not overwrite live PierKeeper town data.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open town chart →" })).toHaveAttribute("href", "/wellfleet-ma");

    // Expand customer Authority details: Branding autosave, Add me as admin, and invite validation.
    let invitedEmail: string | null = null;
    server.use(
      http.patch("*/api/v1/admin/tenants/m-wellfleet", async ({ request }) => {
        const body = (await request.json()) as { name: string; primaryColor: string };
        return HttpResponse.json({ ...customerWs.municipality, ...body });
      }),
      http.post("*/api/v1/admin/users", async ({ request }) => {
        const body = (await request.json()) as { email: string };
        invitedEmail = body.email;
        return HttpResponse.json({ id: "u-new", email: body.email }, { status: 201 });
      }),
      http.get("*/api/v1/admin/tenants/by-slug/wellfleet-ma", () =>
        HttpResponse.json({
          ...customerWs.municipality,
          admins: [
            { id: "u-new", email: invitedEmail ?? superMe.email, status: "active", emailVerified: true },
          ],
        }),
      ),
    );
    await user2.click(screen.getByRole("button", { name: /Authority details/ }));
    await user2.click(screen.getByRole("button", { name: "Add me as admin" }));
    await waitFor(() => expect(invitedEmail).toBe(superMe.email));

    const inviteInput = screen.getByLabelText("Give admin access (email)");
    await user2.type(inviteInput, "not-an-email");
    fireEvent.submit(inviteInput.closest("form")!);
    expect(await screen.findByText("Enter a valid email address.")).toBeInTheDocument();
    await user2.clear(inviteInput);
    await user2.type(inviteInput, "harbormaster@wellfleet-ma.gov");
    await user2.click(screen.getByRole("button", { name: "Give access" }));
    await waitFor(() => expect(invitedEmail).toBe("harbormaster@wellfleet-ma.gov"));

    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });

  it("handles typed editors, unrendered server errors, double-click dedup, drag-to-rail remove, drop bar ordering, and drawer panels", async () => {
    const ws = makeWellfleetWorkspace();
    // Add duplicate-slot proposed fact on office.hours (0.94 vs 0.92) to verify header button deduplicates slot count,
    // plus an office.hours rejection target.
    ws.proposedFacts.push({
      id: "prop-hours-dup",
      townGeoid: "2500174385",
      fieldKey: "office.hours",
      fieldLabel: "Office hours",
      groupKey: "office",
      valueType: "text",
      fieldState: "approved",
      value: "9am-5pm",
      qualifiers: {},
      qualifierKey: "",
      displayOrder: 0,
      sourceUrl: "https://www.wellfleet-ma.gov/harbor",
      sourceKind: "official",
      quote: "",
      readAt: "2026-12-09T09:00:00Z",
      confidence: 0.94,
      state: "proposed",
      autoApproved: false,
      editedByReviewer: false,
      proposerName: "Research bot (API key)",
      createdAt: "2026-12-09T09:00:00Z",
    } as (typeof ws.proposedFacts)[number]);

    let approveWaitlistCalls = 0;
    let resolveWaitlistApprove!: () => void;
    let sourcesAttempt = 0;
    const patchedBodies: Array<Record<string, unknown>> = [];
    const removedIds: string[] = [];
    const rejectedFields: string[] = [];

    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json(superMe)),
      http.get("*/api/v1/admin/authorities/wellfleet-ma/research", () => HttpResponse.json(ws)),
      http.post("*/api/v1/admin/authorities/wellfleet-ma/research/facts/:id/decision", async ({ params, request }) => {
        const id = String(params.id);
        const body = (await request.json()) as Record<string, unknown>;
        if (id === "prop-waitlist" && body.decision === "approve") {
          approveWaitlistCalls += 1;
          await new Promise<void>((resolve) => {
            resolveWaitlistApprove = resolve;
          });
          ws.proposedFacts = ws.proposedFacts.filter((f) => f.id !== id);
          return HttpResponse.json({ id, state: "approved" });
        }
        if (body.decision === "reject") {
          if (ws.approvedFacts.some((f) => f.id === id)) {
            removedIds.push(id);
            ws.approvedFacts = ws.approvedFacts.filter((f) => f.id !== id);
          } else {
            ws.proposedFacts = ws.proposedFacts.filter((f) => f.id !== id);
          }
          return HttpResponse.json({ id, state: "rejected" });
        }
        return HttpResponse.json({ id, state: "approved" });
      }),
      http.post("*/api/v1/admin/authorities/wellfleet-ma/research/fields/:id/decision", async ({ params, request }) => {
        const key = String(params.id);
        const body = (await request.json()) as { decision: string };
        if (body.decision === "reject") {
          rejectedFields.push(key);
        }
        ws.proposedFields = ws.proposedFields.filter((f) => f.key !== key);
        return HttpResponse.json({ key, state: "rejected" });
      }),
      http.post("*/api/v1/admin/authorities/wellfleet-ma/research/facts", async ({ request }) => {
        const body = (await request.json()) as {
          fieldKey: string;
          value: unknown;
          sourceUrl: string;
          linkedFromUrl?: string | null;
        };
        if (body.sourceUrl.includes("trigger-unrendered-field")) {
          return HttpResponse.json(
            { message: "Authority slug is locked during review.", field: "slug" },
            { status: 400 },
          );
        }
        const fld = ws.fields.find((f) => f.key === body.fieldKey)!;
        const created = {
          id: `manual-${ws.approvedFacts.length + 1}`,
          townGeoid: "2500174385",
          fieldKey: fld.key,
          fieldLabel: fld.label,
          groupKey: fld.groupKey,
          valueType: fld.valueType,
          unit: "unit" in fld ? fld.unit : undefined,
          fieldState: "approved",
          value: body.value as never,
          qualifiers: {},
          qualifierKey: "",
          displayOrder: 0,
          sourceUrl: body.sourceUrl,
          sourceKind: "official",
          linkedFromUrl: body.linkedFromUrl ?? null,
          quote: "",
          readAt: "2026-12-09T11:00:00Z",
          lastConfirmedAt: "2026-12-09T11:00:00Z",
          state: "approved",
          autoApproved: false,
          editedByReviewer: false,
          proposerName: "ops@harbor.app",
          createdAt: "2026-12-09T11:00:00Z",
        };
        ws.approvedFacts.push(created as (typeof ws.approvedFacts)[number]);
        return HttpResponse.json(created, { status: 201 });
      }),
      http.patch("*/api/v1/admin/authorities/wellfleet-ma/research/facts/:id", async ({ params, request }) => {
        const id = String(params.id);
        const body = (await request.json()) as Record<string, unknown>;
        patchedBodies.push(body);
        const row = ws.approvedFacts.find((f) => f.id === id) as Record<string, unknown>;
        if (body.value !== undefined) row.value = body.value;
        row.linkedFromUrl = body.linkedFromUrl ?? null;
        row.editedByReviewer = true;
        return HttpResponse.json(row);
      }),
      http.put("*/api/v1/admin/authorities/wellfleet-ma/research/facts/order", async ({ request }) => {
        const body = (await request.json()) as { groupKey: string; factIds: string[] };
        const others = ws.approvedFacts.filter((f) => f.groupKey !== body.groupKey);
        const groupMap = new Map(
          ws.approvedFacts.filter((f) => f.groupKey === body.groupKey).map((f) => [f.id, f]),
        );
        const reordered = body.factIds.map((id, i) => ({
          ...groupMap.get(id)!,
          displayOrder: i,
        }));
        ws.approvedFacts = [...others, ...reordered];
        return HttpResponse.json(reordered);
      }),
      http.put("*/api/v1/admin/towns/:geoid/website", async ({ request }) => {
        const body = (await request.json()) as { website: string };
        if (body.website.includes("bad")) {
          return HttpResponse.json({ message: "Enter an http or https URL.", field: "website" }, { status: 400 });
        }
        ws.authority.website = body.website;
        return HttpResponse.json({ geoid: "2500174385", website: body.website });
      }),
      http.get("*/api/v1/admin/authorities/wellfleet-ma/sources", () => {
        sourcesAttempt += 1;
        if (sourcesAttempt === 1) {
          return HttpResponse.json({ message: "Source index unavailable." }, { status: 500 });
        }
        return HttpResponse.json({
          state: { townGeoid: "2500174385", slug: "wellfleet-ma", sourceChangeReason: "PDF checksum changed" },
          sources: [
            {
              url: "https://www.wellfleet-ma.gov/fees.pdf",
              format: "pdf",
              lastStatus: 200,
              errorCount: 0,
              factCount: 1,
              lastCheckedAt: "2026-12-09T09:00:00Z",
            },
            {
              url: "https://www.wellfleet-ma.gov/old",
              format: "html",
              lastStatus: 404,
              lastError: "Not Found",
              errorCount: 2,
              factCount: 2,
              lastCheckedAt: "2026-12-09T09:00:00Z",
            },
          ],
        });
      }),
      http.put("*/api/v1/admin/research/settings", async ({ request }) => {
        const body = (await request.json()) as { autoApproveEnabled: boolean; autoApproveThreshold: number };
        if (body.autoApproveThreshold === 0.55) {
          return HttpResponse.json(
            { message: "Threshold rejected by server.", field: "autoApproveThreshold" },
            { status: 400 },
          );
        }
        ws.settings = { ...ws.settings, ...body };
        return HttpResponse.json(ws.settings);
      }),
    );

    const { user } = renderWithProviders(<Municipality />, {
      route: "/console/authorities/wellfleet-ma",
      path: "/console/authorities/:slug",
      apex: true,
    });

    // Wait for workspace load + verify sticky/responsive layout classes + slot-dedup bulk count (3 slots: waitlist, hours, regs; NOT 4).
    const previewSection = await screen.findByRole("region", { name: "Town Sheet preview" });
    expect(previewSection.className).toContain("order-first");
    expect(previewSection.className).toContain("xl:order-2");
    expect(previewSection.className).toContain("xl:sticky");
    expect(screen.getByRole("button", { name: "Approve 3 at or above 0.90" })).toBeInTheDocument();

    // Double-clicking a suggestion card while pending only triggers ONE approve request.
    const waitlistCard = screen.getByRole("article", { name: "Suggestion for Mooring waitlist" });
    await user.click(waitlistCard);
    await user.click(waitlistCard);
    expect(approveWaitlistCalls).toBe(1);
    resolveWaitlistApprove();
    expect(await screen.findByText("Fact approved.")).toBeInTheDocument();

    // Reject a proposed field + reject a proposed fact.
    await user.click(screen.getAllByRole("button", { name: "Reject field" })[0]);
    await waitFor(() => expect(rejectedFields).toContain("moorings.dinghy_rack"));
    const hoursDupCard = screen.getAllByRole("article", { name: "Suggestion for Office hours" })[0];
    await user.click(within(hoursDupCard).getByRole("button", { name: "Reject" }));
    expect(await screen.findByText("Suggestion rejected.")).toBeInTheDocument();

    // Verify red drop bar renders BELOW town-sheet-frame when dragging an approved row, and drag onto side rail removes it.
    const frame = screen.getByTestId("town-sheet-frame");
    const appRow = within(frame).getByText("How to get a mooring").closest("li")!;
    fireEvent.dragStart(appRow);
    const removeDropBar = screen.getByRole("region", { name: "Remove from town sheet drop target" });
    expect(
      frame.compareDocumentPosition(removeDropBar) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const leftRail = screen.getByRole("region", { name: "Moorings, slips & transient" });
    fireEvent.dragOver(leftRail);
    fireEvent.drop(leftRail);
    fireEvent.dragEnd(appRow);
    await waitFor(() => expect(removedIds).toContain("app-1"));

    // Click remaining approved row (Office phone) -> edit via PATCH + send linkedFromUrl: null when cleared.
    await user.click(within(frame).getByRole("button", { name: "Edit Office phone" }));
    await user.selectOptions(within(frame).getByLabelText("Source kind"), "vendor_portal");
    await user.type(within(frame).getByLabelText("Linked from URL"), "https://www.wellfleet-ma.gov/harbor");
    await user.selectOptions(within(frame).getByLabelText("Source kind"), "official");
    await user.clear(within(frame).getByLabelText("Linked from URL"));
    await user.click(within(frame).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patchedBodies).toHaveLength(1));
    expect(patchedBodies[0].linkedFromUrl).toBeNull();

    // Manual + Add fact: exercise rate, date_range, number, and unrendered server field error ("slug").
    await user.click(screen.getByRole("button", { name: "+ Add fact" }));
    await user.selectOptions(within(previewSection).getByLabelText("Field"), "moorings.fee");
    await user.type(within(previewSection).getByLabelText("Source URL"), "https://www.wellfleet-ma.gov/trigger-unrendered-field");
    await user.type(within(previewSection).getByLabelText("Amount ($)"), "120");
    await user.type(within(previewSection).getByLabelText("Base length (ft)"), "25");
    await user.type(within(previewSection).getByLabelText("Overage ($/ft)"), "5");
    await user.type(within(previewSection).getByLabelText("Minimum ($)"), "150");
    await user.click(within(previewSection).getByRole("button", { name: /Add qualifiers/ }));
    await user.selectOptions(within(previewSection).getByLabelText("Residency"), "resident");
    await user.type(within(previewSection).getByLabelText("Min length (ft)"), "15");
    await user.type(within(previewSection).getByLabelText("Max length (ft)"), "45");
    await user.click(within(previewSection).getByRole("button", { name: "Publish fact" }));
    // Unrendered field "slug" must render as visible formError rather than being silently dropped!
    expect(await within(previewSection).findByText("Authority slug is locked during review.")).toBeInTheDocument();

    // Exercise date_range & number client validation errors, then valid publish.
    await user.selectOptions(within(previewSection).getByLabelText("Field"), "transient.season");
    await user.click(within(previewSection).getByRole("button", { name: "Publish fact" }));
    expect(await within(previewSection).findByText("Enter both start and end dates.")).toBeInTheDocument();

    await user.selectOptions(within(previewSection).getByLabelText("Field"), "moorings.max_length");
    await user.type(within(previewSection).getByLabelText("Value"), "abc");
    await user.click(within(previewSection).getByRole("button", { name: "Publish fact" }));
    expect(await within(previewSection).findByText("Enter a number.")).toBeInTheDocument();

    await user.clear(within(previewSection).getByLabelText("Value"));
    await user.type(within(previewSection).getByLabelText("Value"), "45");
    await user.clear(within(previewSection).getByLabelText("Source URL"));
    await user.type(within(previewSection).getByLabelText("Source URL"), "https://www.wellfleet-ma.gov/harbor");
    await user.click(within(previewSection).getByRole("button", { name: "Publish fact" }));
    expect(await within(frame).findByText("45 ft")).toBeInTheDocument();

    // Add a rate fact too, then exercise Edit + Move up + Move down + drag onto red drop bar.
    await user.click(screen.getByRole("button", { name: "+ Add fact" }));
    await user.selectOptions(within(previewSection).getByLabelText("Field"), "moorings.fee");
    await user.type(within(previewSection).getByLabelText("Amount ($)"), "95");
    await user.type(within(previewSection).getByLabelText("Source URL"), "https://www.wellfleet-ma.gov/harbor");
    await user.click(within(previewSection).getByRole("button", { name: "Publish fact" }));
    expect(await within(frame).findByText(/\$95\.00/)).toBeInTheDocument();

    // Click Edit on Mooring fee -> exercises initialValueDraft("rate") + Move up -> Mooring fee becomes first so it now has Move down!
    await user.click(within(frame).getByRole("button", { name: "Edit Mooring fee" }));
    await user.click(within(frame).getByRole("button", { name: "Move up" }));
    await user.click(await within(frame).findByRole("button", { name: "Move down" }));
    await user.click(within(frame).getByRole("button", { name: "Cancel" }));

    // Drag Mooring fee onto the red drop bar below town-sheet-frame -> removes it.
    const feeRow = within(frame).getByText("Mooring fee").closest("li")!;
    fireEvent.dragStart(feeRow);
    const bar = screen.getByRole("region", { name: "Remove from town sheet drop target" });
    fireEvent.dragOver(bar);
    fireEvent.drop(bar);
    fireEvent.dragEnd(feeRow);
    await waitFor(() => expect(within(frame).queryByText("Mooring fee")).toBeNull());

    // Toggle 390 px -> Desktop button.
    await user.click(screen.getByRole("button", { name: "390 px" }));
    expect(frame).toHaveAttribute("data-preview-width", "390");
    await user.click(screen.getByRole("button", { name: "Desktop" }));
    expect(frame).toHaveAttribute("data-preview-width", "desktop");

    // Drawer: Authority details -> non-customer Town website validation & save.
    await user.click(screen.getByRole("button", { name: /Authority details/ }));
    const websiteInput = screen.getByLabelText("Town website");
    await user.clear(websiteInput);
    await user.type(websiteInput, "https://bad.wellfleet.gov");
    await user.click(screen.getByRole("button", { name: "Save website" }));
    expect(await screen.findByText("Enter an http or https URL.")).toBeInTheDocument();
    await user.clear(websiteInput);
    await user.type(websiteInput, "https://www.wellfleet-ma.gov");
    await user.click(screen.getByRole("button", { name: "Save website" }));
    expect(await screen.findByText("Town website saved.")).toBeInTheDocument();

    // Drawer: Tracked sources error + Retry -> table.
    await user.click(screen.getByRole("button", { name: /Tracked sources/ }));
    expect(await screen.findByText("Source index unavailable.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("https://www.wellfleet-ma.gov/fees.pdf")).toBeInTheDocument();
    expect(screen.getByText("PDF")).toBeInTheDocument();
    expect(screen.getByText("Not Found")).toBeInTheDocument();

    // Drawer: Auto-approve settings server error.
    await user.click(screen.getByRole("button", { name: /Auto-approve settings/ }));
    const thresholdInput = screen.getByLabelText("Confidence threshold");
    await user.clear(thresholdInput);
    await user.type(thresholdInput, "0.55");
    await user.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText("Threshold rejected by server.")).toBeInTheDocument();

    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });

  it("renders Tideline surfaces, StateGlyph research/field badges, Chart magenta primary actions, and 1440 px / 390 px layout", async () => {
    const ws = makeWellfleetWorkspace();
    server.use(
      http.get("*/api/v1/auth/me", () => HttpResponse.json(superMe)),
      http.get("*/api/v1/admin/authorities/wellfleet-ma/research", () => HttpResponse.json(ws)),
    );

    const prevWidth = window.innerWidth;
    try {
      for (const width of [1440, 390]) {
        Object.defineProperty(window, "innerWidth", { value: width, writable: true, configurable: true });
        window.dispatchEvent(new Event("resize"));

        const view = renderWithProviders(<Municipality />, {
          route: "/console/authorities/wellfleet-ma/research",
          path: "/console/authorities/:slug/research",
          apex: true,
        });

        const heading = await screen.findByRole("heading", { level: 1, name: "Wellfleet" });
        expect(heading.closest(".tideline-surface")).toHaveClass("tideline-type");

        const bulkBtn = screen.getByRole("button", { name: /Approve \d+ at or above 0\.90/ });
        expect(bulkBtn).toHaveClass("bg-tideline-magenta!");
        const activateBtn = screen.getByRole("button", { name: "Activate Authority" });
        expect(activateBtn).toHaveClass("bg-tideline-magenta!");
        const researchBtn = screen.getByRole("button", { name: "Research again" });
        expect(researchBtn).not.toHaveClass("bg-tideline-magenta!");

        expect(screen.getByText("wellfleet-ma")).toHaveClass("tideline-mono");
        expect(screen.getByText("Needs review · 6").closest("span")?.parentElement?.querySelector('[data-state="asked_for"]')).not.toBeNull();

        const preview = screen.getByRole("region", { name: "Town Sheet preview" });
        expect(preview.parentElement?.className).toContain("xl:grid-cols-[minmax(0,1fr)_minmax(18.5rem,25rem)_minmax(0,1fr)]");
        expect(preview.className).toContain("order-first");
        view.unmount();
      }
    } finally {
      Object.defineProperty(window, "innerWidth", { value: prevWidth, writable: true, configurable: true });
      window.dispatchEvent(new Event("resize"));
    }
  });
});
