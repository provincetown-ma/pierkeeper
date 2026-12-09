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

    const { user } = renderWithProviders(<Municipality />, {
      route: "/console/authorities/wellfleet-ma",
      path: "/console/authorities/:slug",
      apex: true,
    });

    await user.click(await screen.findByRole("button", { name: "Activate Authority" }));
    fireEvent.change(screen.getByLabelText("Activation brand color"), { target: { value: "#0369a1" } });
    await user.click(screen.getByRole("button", { name: "Confirm activation" }));
    expect(await screen.findByText("Authority activated.")).toBeInTheDocument();
    expect(activatedPayload).toEqual({ townGeoid: "2500174385", primaryColor: "#0369a1" });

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
    renderWithProviders(<Municipality />, {
      route: "/console/authorities/wellfleet-ma",
      path: "/console/authorities/:slug",
      apex: true,
    });

    expect(
      await screen.findByText(
        "Researched facts stay in Console and do not overwrite live PierKeeper town data.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open town chart →" })).toHaveAttribute("href", "/wellfleet-ma");
    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });
});
