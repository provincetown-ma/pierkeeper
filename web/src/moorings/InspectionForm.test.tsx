import { describe, it, expect, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import { waitFor } from "@testing-library/react";
import { renderWithProviders, screen, within } from "../test/renderWithProviders";
import { defaultMe, loggedOutMeHandler, server } from "../test/server";
import MooringPage from "./MooringPage";
import { InspectionForm, type MooringInspection, type MooringInspectionSummary } from "./InspectionForm";
import { MooringLogbookHistory, inspectionReportHref } from "./MooringLogbookHistory";
import { DEFAULT_FILTERS } from "../activity/feedState";

const MOORING_ID = "11111111-1111-1111-1111-111111111111";
const INSP_1_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1";
const INSP_2_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2";
const DOC_1_ID = "dddddddd-dddd-dddd-dddd-ddddddddddd1";

const sampleMooring = {
  id: MOORING_ID,
  geom: { type: "Point", coordinates: [-70.18456, 42.05123] },
  reservedRadiusM: 15,
  status: "assigned",
  physicalState: "set_in_service",
  ownerUserId: "22222222-2222-2222-2222-222222222222",
  label: "M-114",
  useClass: "Commercial",
  season: "Apr 15 – Nov 15",
  ratedCapacityFt: 36,
  transientUse: false,
  fieldValues: {},
  removedAt: null,
};

function makeSummary(
  overrides: Partial<MooringInspectionSummary> = {},
): MooringInspectionSummary {
  return {
    mooringId: MOORING_ID,
    intervalMonths: 12,
    status: "uninspected",
    passed: false,
    compliant: false,
    overdue: true,
    nextDueAt: null,
    latest: null,
    ...overrides,
  };
}

function makeInspection(
  overrides: Partial<MooringInspection> = {},
): MooringInspection {
  return {
    id: INSP_1_ID,
    mooringId: MOORING_ID,
    inspectedAt: "2026-11-15T14:30:00Z",
    inspectorName: "Diver Pat",
    result: "pass",
    notes: "All tackle sound",
    reportDocumentId: null,
    recordedByUserId: defaultMe.id,
    recordedByIdentityId: defaultMe.id,
    supersededAt: null,
    supersededById: null,
    createdAt: "2026-11-15T14:30:00Z",
    updatedAt: "2026-11-15T14:30:00Z",
    ...overrides,
  };
}

describe("Mooring inspections in FactsBox, Logbook, and InspectionForm", () => {
  beforeEach(() => {
    server.use(
      http.get("*/api/v1/admin/moorings/:id", () => HttpResponse.json(sampleMooring)),
    );
  });

  it("renders all five inspection StateGlyph states and .tideline-tabular due dates (including missing due dates)", async () => {
    const cases: Array<{
      name: string;
      summary: MooringInspectionSummary;
      expectedLabel: string;
      expectedState: string;
      expectedShape: string;
      expectedDue: string;
    }> = [
      {
        name: "current",
        summary: makeSummary({
          status: "pass",
          passed: true,
          compliant: true,
          overdue: false,
          nextDueAt: "2027-11-15T00:00:00Z",
          latest: makeInspection({ result: "pass" }),
        }),
        expectedLabel: "Current",
        expectedState: "held",
        expectedShape: "dot",
        expectedDue: "Nov 15, 2027",
      },
      {
        name: "needs_work",
        summary: makeSummary({
          status: "needs_work",
          passed: false,
          compliant: false,
          overdue: false,
          nextDueAt: "2027-11-15T00:00:00Z",
          latest: makeInspection({ result: "needs_work" }),
        }),
        expectedLabel: "Needs work",
        expectedState: "asked_for",
        expectedShape: "halo-dot",
        expectedDue: "Nov 15, 2027",
      },
      {
        name: "fail",
        summary: makeSummary({
          status: "fail",
          passed: false,
          compliant: false,
          overdue: false,
          nextDueAt: "2027-11-15T00:00:00Z",
          latest: makeInspection({ result: "fail" }),
        }),
        expectedLabel: "Failed",
        expectedState: "lapses_soon",
        expectedShape: "ringed-dot",
        expectedDue: "Nov 15, 2027",
      },
      {
        name: "overdue",
        summary: makeSummary({
          status: "pass",
          passed: true,
          compliant: false,
          overdue: true,
          nextDueAt: "2026-09-01T00:00:00Z",
          latest: makeInspection({
            inspectedAt: "2025-09-01T12:00:00Z",
            result: "pass",
          }),
        }),
        expectedLabel: "Overdue",
        expectedState: "lapses_soon",
        expectedShape: "ringed-dot",
        expectedDue: "Sep 1, 2026",
      },
      {
        name: "uninspected",
        summary: makeSummary({
          status: "uninspected",
          passed: false,
          compliant: false,
          overdue: true,
          nextDueAt: null,
          latest: null,
        }),
        expectedLabel: "Uninspected",
        expectedState: "open",
        expectedShape: "open-ring",
        expectedDue: "—",
      },
    ];

    for (const tc of cases) {
      server.use(
        http.get("*/api/v1/admin/moorings/:id/inspections", () =>
          HttpResponse.json({
            summary: tc.summary,
            inspections: tc.summary.latest ? [tc.summary.latest] : [],
          }),
        ),
      );

      const view = renderWithProviders(<MooringPage />, {
        route: `/console/moorings/${MOORING_ID}`,
        path: "/console/moorings/:id",
      });

      const banner = await screen.findByRole("banner", { name: "Mooring overview" });
      await within(banner).findByText(tc.expectedLabel);
      expect(
        banner.querySelector(
          `svg[data-state="${tc.expectedState}"][data-shape="${tc.expectedShape}"]`,
        ),
      ).toBeInTheDocument();

      const dueTerm = within(banner).getByText("Next inspection due:");
      const dueValue = dueTerm.parentElement?.querySelector("dd");
      expect(dueValue).toHaveTextContent(tc.expectedDue);
      expect(dueValue).toHaveClass("tideline-tabular");

      view.unmount();
    }
  });

  it("logs a new inspection with uploaded report via FormShell and refreshes FactsBox and Logbook", async () => {
    let summary = makeSummary();
    let inspections: MooringInspection[] = [];
    const postPayloads: Array<Record<string, unknown>> = [];

    server.use(
      http.get("*/api/v1/admin/moorings/:id/inspections", () =>
        HttpResponse.json({ summary, inspections }),
      ),
      http.post("*/api/v1/documents", () =>
        HttpResponse.json({
          id: DOC_1_ID,
          originalFilename: "diver-report.pdf",
          contentType: "application/pdf",
          sizeBytes: 128,
        }),
      ),
      http.post("*/api/v1/admin/moorings/:id/inspections", async ({ request }) => {
        const body = (await request.json()) as Record<string, unknown>;
        postPayloads.push(body);
        const created = makeInspection({
          id: INSP_1_ID,
          inspectedAt: `${String(body.inspectedAt)}T12:00:00Z`,
          inspectorName: String(body.inspectorName),
          result: body.result as MooringInspection["result"],
          notes: String(body.notes ?? ""),
          reportDocumentId: (body.reportDocumentId as string | null) ?? null,
        });
        inspections = [created];
        summary = makeSummary({
          status: "pass",
          passed: true,
          compliant: true,
          overdue: false,
          nextDueAt: "2027-12-05T12:00:00Z",
          latest: created,
        });
        return HttpResponse.json({ inspection: created, summary });
      }),
    );

    const { user } = renderWithProviders(<MooringPage />, {
      route: `/console/moorings/${MOORING_ID}`,
      path: "/console/moorings/:id",
    });

    const banner = await screen.findByRole("banner", { name: "Mooring overview" });
    await within(banner).findByText("Uninspected");

    const openFormBtn = within(banner).getByRole("button", { name: "Log inspection" });
    expect(openFormBtn).toHaveClass("bg-tideline-magenta", "min-h-11", "text-white");
    await user.click(openFormBtn);

    const formHeading = await screen.findByRole("heading", { name: "Log inspection" });
    const formSection = formHeading.closest("section") as HTMLElement;
    expect(formSection).toHaveClass("tideline-glass-task");
    expect(document.querySelectorAll("form form")).toHaveLength(0);

    const dateInput = within(formSection).getByLabelText("Inspection date");
    await user.clear(dateInput);
    await user.type(dateInput, "2026-12-05");
    await user.type(within(formSection).getByLabelText("Inspector name"), "Diver Pat");
    await user.selectOptions(within(formSection).getByLabelText("Result"), "pass");
    await user.type(within(formSection).getByLabelText("Notes"), "Swivel and chain clean");

    const fileInput = formSection.querySelector('input[type="file"]') as HTMLInputElement;
    const pdf = new File(["%PDF-1.4"], "diver-report.pdf", { type: "application/pdf" });
    await user.upload(fileInput, pdf);
    await within(formSection).findByText("diver-report.pdf");

    const submitBtn = within(formSection).getByRole("button", { name: "Log inspection" });
    expect(submitBtn).toHaveClass("bg-tideline-magenta", "min-h-11", "text-white");
    await user.click(submitBtn);

    await waitFor(() => {
      expect(screen.queryByRole("heading", { name: "Log inspection" })).not.toBeInTheDocument();
    });

    expect(postPayloads).toEqual([
      {
        inspectedAt: "2026-12-05",
        inspectorName: "Diver Pat",
        result: "pass",
        notes: "Swivel and chain clean",
        reportDocumentId: DOC_1_ID,
      },
    ]);

    expect(await within(banner).findByText("Current")).toBeVisible();
    expect(within(banner).getByText("Dec 5, 2027")).toHaveClass("tideline-tabular");

    const row = await screen.findByTestId(`inspection-row-${INSP_1_ID}`);
    expect(row.querySelector("time")).toHaveClass("tideline-tabular");
    expect(within(row).getByText("Diver Pat")).toBeInTheDocument();
    expect(within(row).getByText("Swivel and chain clean")).toBeInTheDocument();
    const reportLink = within(row).getByRole("link", { name: "Open report" });
    expect(reportLink).toHaveAttribute(
      "href",
      `/provincetown/api/v1/admin/documents/${DOC_1_ID}`,
    );
  });

  it("preserves drafts on ErrorResponse field errors and recovers via Retry", async () => {
    let attempt = 0;
    let summary = makeSummary();
    let inspections: MooringInspection[] = [];

    server.use(
      http.get("*/api/v1/admin/moorings/:id/inspections", () =>
        HttpResponse.json({ summary, inspections }),
      ),
      http.post("*/api/v1/admin/moorings/:id/inspections", async ({ request }) => {
        attempt += 1;
        const body = (await request.json()) as Record<string, unknown>;
        if (attempt === 1) {
          return HttpResponse.json(
            {
              message: "The inspection date cannot be in the future.",
              field: "inspectedAt",
            },
            { status: 400 },
          );
        }
        const created = makeInspection({
          id: INSP_1_ID,
          inspectedAt: `${String(body.inspectedAt)}T12:00:00Z`,
          inspectorName: String(body.inspectorName),
          result: "needs_work",
          notes: String(body.notes ?? ""),
        });
        inspections = [created];
        summary = makeSummary({
          status: "needs_work",
          passed: false,
          compliant: false,
          overdue: false,
          nextDueAt: "2027-12-01T12:00:00Z",
          latest: created,
        });
        return HttpResponse.json({ inspection: created, summary });
      }),
    );

    const { user } = renderWithProviders(<MooringPage />, {
      route: `/console/moorings/${MOORING_ID}`,
      path: "/console/moorings/:id",
    });

    await user.click(await screen.findByRole("button", { name: "Log inspection" }));

    const formSection = (await screen.findByRole("heading", { name: "Log inspection" })).closest(
      "section",
    ) as HTMLElement;
    const dateInput = within(formSection).getByLabelText("Inspection date");
    const inspectorInput = within(formSection).getByLabelText("Inspector name");
    const resultSelect = within(formSection).getByLabelText("Result");
    const notesInput = within(formSection).getByLabelText("Notes");

    await user.clear(dateInput);
    await user.type(dateInput, "2026-12-01");
    await user.type(inspectorInput, "Harbor Diver");
    await user.selectOptions(resultSelect, "needs_work");
    await user.type(notesInput, "Replace pennant");

    await user.click(within(formSection).getByRole("button", { name: "Log inspection" }));

    const alert = await within(formSection).findByRole("alert");
    expect(alert).toHaveTextContent("The inspection date cannot be in the future.");
    expect(dateInput).toHaveAttribute("aria-invalid", "true");
    // Unsaved draft values remain intact after failure.
    expect(dateInput).toHaveValue("2026-12-01");
    expect(inspectorInput).toHaveValue("Harbor Diver");
    expect(resultSelect).toHaveValue("needs_work");
    expect(notesInput).toHaveValue("Replace pennant");

    await user.click(within(alert).getByRole("button", { name: "Retry" }));

    const banner = await screen.findByRole("banner", { name: "Mooring overview" });
    await within(banner).findByText("Needs work");
    expect(await screen.findByTestId(`inspection-row-${INSP_1_ID}`)).toBeInTheDocument();
  });

  it("records a correction that supersedes the prior inspection and renders supersession history in Logbook", async () => {
    const initialInsp = makeInspection({
      id: INSP_1_ID,
      inspectedAt: "2026-11-15T14:30:00Z",
      inspectorName: "Diver Pat",
      result: "needs_work",
      notes: "Top chain worn",
      reportDocumentId: DOC_1_ID,
    });
    let summary = makeSummary({
      status: "needs_work",
      passed: false,
      compliant: false,
      overdue: false,
      nextDueAt: "2027-11-15T14:30:00Z",
      latest: initialInsp,
    });
    let inspections: MooringInspection[] = [initialInsp];

    server.use(
      http.get("*/api/v1/admin/moorings/:id/inspections", () =>
        HttpResponse.json({ summary, inspections }),
      ),
      http.get("*/api/v1/admin/activity", () =>
        HttpResponse.json({
          items: [
            {
              id: 101,
              occurredAt: "2026-11-15T14:30:00Z",
              recordedAt: "2026-11-15T14:31:00Z",
              kind: "mooring.inspection_recorded",
              category: "setup",
              prominence: "major",
              actorKind: "staff",
              actorUserId: defaultMe.id,
              actorName: "Test Admin",
              subjectName: "Holder Harry",
              vesselName: "",
              mooringId: MOORING_ID,
              summary: "Test Admin recorded a needs-work inspection on mooring M-114",
              link: `/console/moorings/${MOORING_ID}`,
              detail: { inspection_id: INSP_1_ID, result: "needs_work" },
            },
            {
              id: 100,
              occurredAt: "2026-11-10T09:15:00Z",
              recordedAt: "2026-11-10T09:15:00Z",
              kind: "mooring.position_checked",
              category: "setup",
              prominence: "major",
              actorKind: "staff",
              actorUserId: defaultMe.id,
              actorName: "Test Admin",
              subjectName: "",
              vesselName: "",
              mooringId: MOORING_ID,
              summary: "Test Admin checked the position of mooring M-114",
              link: `/console/moorings/${MOORING_ID}`,
              detail: {},
            },
          ],
          latestRecordedAt: "2026-11-15T14:31:00Z",
        }),
      ),
      http.post(
        "*/api/v1/admin/moorings/:id/inspections/:inspectionId/correct",
        async ({ params, request }) => {
          expect(params.inspectionId).toBe(INSP_1_ID);
          const body = (await request.json()) as Record<string, unknown>;
          const replacement = makeInspection({
            id: INSP_2_ID,
            inspectedAt: `${String(body.inspectedAt)}T15:00:00Z`,
            inspectorName: String(body.inspectorName),
            result: body.result as MooringInspection["result"],
            notes: String(body.notes ?? ""),
            reportDocumentId: (body.reportDocumentId as string | null) ?? null,
          });
          inspections = [
            replacement,
            {
              ...initialInsp,
              supersededAt: "2026-12-08T10:00:00Z",
              supersededById: INSP_2_ID,
            },
          ];
          summary = makeSummary({
            status: "pass",
            passed: true,
            compliant: true,
            overdue: false,
            nextDueAt: "2027-12-08T15:00:00Z",
            latest: replacement,
          });
          return HttpResponse.json({ inspection: replacement, summary });
        },
      ),
    );

    const { user } = renderWithProviders(<MooringPage />, {
      route: `/console/moorings/${MOORING_ID}`,
      path: "/console/moorings/:id",
    });

    const firstRow = await screen.findByTestId(`inspection-row-${INSP_1_ID}`);
    // Matching mooring.inspection_recorded activity row is merged rather than duplicated, while position check stays visible.
    expect(await screen.findByTestId("activity-100")).toBeInTheDocument();
    expect(screen.queryByTestId("activity-101")).not.toBeInTheDocument();

    await user.click(within(firstRow).getByRole("button", { name: "Correct" }));

    const formSection = (
      await screen.findByRole("heading", { name: "Correct inspection" })
    ).closest("section") as HTMLElement;
    expect(within(formSection).getByLabelText("Inspector name")).toHaveValue("Diver Pat");
    expect(within(formSection).getByLabelText("Result")).toHaveValue("needs_work");
    expect(
      within(formSection).getByRole("link", { name: "Current inspection report" }),
    ).toHaveAttribute("href", `/provincetown/api/v1/admin/documents/${DOC_1_ID}`);

    const dateInput = within(formSection).getByLabelText("Inspection date");
    await user.clear(dateInput);
    await user.type(dateInput, "2026-12-08");
    await user.selectOptions(within(formSection).getByLabelText("Result"), "pass");
    const notesInput = within(formSection).getByLabelText("Notes");
    await user.clear(notesInput);
    await user.type(notesInput, "Chain replaced and verified");

    const correctSubmit = within(formSection).getByRole("button", { name: "Correct" });
    expect(correctSubmit).toHaveClass("bg-tideline-magenta", "min-h-11", "text-white");
    await user.click(correctSubmit);

    const banner = await screen.findByRole("banner", { name: "Mooring overview" });
    await within(banner).findByText("Current");
    expect(within(banner).getByText("Dec 8, 2027")).toHaveClass("tideline-tabular");

    const replacementRow = await screen.findByTestId(`inspection-row-${INSP_2_ID}`);
    expect(replacementRow).toHaveAttribute("data-superseded", "false");
    expect(within(replacementRow).getByText("Correction")).toBeInTheDocument();
    expect(within(replacementRow).getByText(/Supersedes/)).toBeInTheDocument();
    expect(within(replacementRow).getByText("Chain replaced and verified")).toBeInTheDocument();
    expect(within(replacementRow).getByRole("button", { name: "Correct" })).toBeInTheDocument();

    const supersededRow = await screen.findByTestId(`inspection-row-${INSP_1_ID}`);
    expect(supersededRow).toHaveAttribute("data-superseded", "true");
    expect(within(supersededRow).getByText("Superseded")).toBeInTheDocument();
    expect(within(supersededRow).getByText(/Superseded on/)).toBeInTheDocument();
    expect(within(supersededRow).queryByRole("button", { name: "Correct" })).not.toBeInTheDocument();
  });

  it("enforces Authority authorization for report links and omits denied report links", async () => {
    expect(
      inspectionReportHref(DOC_1_ID, { isTownAdmin: false }),
    ).toBeNull();
    expect(
      inspectionReportHref(DOC_1_ID, { isTownAdmin: true, authorized: false }),
    ).toBeNull();
    expect(
      inspectionReportHref("../secret", { isTownAdmin: true }),
    ).toBeNull();
    expect(
      inspectionReportHref(DOC_1_ID, { isTownAdmin: true }),
    ).toBe(`/provincetown/api/v1/admin/documents/${DOC_1_ID}`);

    // Non-admin viewer on MooringPage never sees admin report links, Logbook, or inspection actions.
    for (const viewer of ["customer", "visitor"] as const) {
      server.use(
        viewer === "customer"
          ? http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, role: "user" }))
          : loggedOutMeHandler,
      );

      const view = renderWithProviders(<MooringPage />, {
        route: `/console/moorings/${MOORING_ID}`,
        path: "/console/moorings/:id",
      });

      await screen.findByRole("banner", { name: "Mooring overview" });
      expect(screen.queryByRole("button", { name: "Log inspection" })).not.toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "Logbook" })).not.toBeInTheDocument();
      expect(screen.queryByRole("link", { name: "Open report" })).not.toBeInTheDocument();
      view.unmount();
    }

    // Even when rendered directly, denied report links and unauthorized SubjectPills are omitted.
    const deniedInspection = makeInspection({
      id: INSP_1_ID,
      reportDocumentId: DOC_1_ID,
    });
    const historyView = renderWithProviders(
      <MooringLogbookHistory
        mooringId={MOORING_ID}
        inspections={[deniedInspection]}
        inspectionsStatus="ready"
        activities={[
          {
            id: 501,
            occurredAt: deniedInspection.inspectedAt,
            recordedAt: deniedInspection.createdAt,
            kind: "mooring.inspection_recorded",
            category: "setup",
            prominence: "major",
            actorKind: "staff",
            actorName: "Staff",
            subjectName: "",
            vesselName: "",
            mooringId: MOORING_ID,
            summary: "Staff recorded a pass inspection",
            link: "",
            detail: { inspection_id: INSP_1_ID, reportAuthorized: false },
            subjects: [
              { kind: "vessel", id: "v-hidden", link: "" },
            ],
          },
        ]}
        filters={DEFAULT_FILTERS}
        isTownAdmin={true}
        canCorrect={false}
        onCorrect={() => {}}
      />,
    );

    const row = screen.getByTestId(`inspection-row-${INSP_1_ID}`);
    expect(within(row).queryByRole("link", { name: "Open report" })).not.toBeInTheDocument();
    expect(within(row).queryByRole("link", { name: /Vessel/ })).not.toBeInTheDocument();
    historyView.unmount();
  });

  it("renders InspectionForm cleanly at 1440 px and 390 px and avoids nested <form> tags when embedded", async () => {
    const initialInsp = makeInspection({
      id: INSP_1_ID,
      result: "pass",
    });
    server.use(
      http.get("*/api/v1/admin/moorings/:id/inspections", () =>
        HttpResponse.json({
          summary: makeSummary({
            status: "pass",
            passed: true,
            compliant: true,
            overdue: false,
            nextDueAt: "2027-11-15T14:30:00Z",
            latest: initialInsp,
          }),
          inspections: [initialInsp],
        }),
      ),
    );

    const prevWidth = window.innerWidth;
    try {
      for (const width of [1440, 390]) {
        Object.defineProperty(window, "innerWidth", {
          value: width,
          writable: true,
          configurable: true,
        });
        window.dispatchEvent(new Event("resize"));

        const view = renderWithProviders(<MooringPage />, {
          route: `/console/moorings/${MOORING_ID}`,
          path: "/console/moorings/:id",
        });

        const banner = await screen.findByRole("banner", { name: "Mooring overview" });
        const openBtn = await within(banner).findByRole("button", { name: "Log inspection" });
        expect(openBtn).toHaveClass("min-h-11");
        await view.user.click(openBtn);

        const formSection = (
          await screen.findByRole("heading", { name: "Log inspection" })
        ).closest("section") as HTMLElement;
        expect(within(formSection).getByLabelText("Inspection date")).toHaveClass("min-h-11");
        expect(within(formSection).getByLabelText("Inspector name")).toHaveClass("min-h-11");
        expect(within(formSection).getByLabelText("Result")).toHaveClass("min-h-11");
        expect(within(formSection).getByRole("button", { name: "Log inspection" })).toHaveClass(
          "min-h-11",
        );
        expect(document.querySelectorAll("form form")).toHaveLength(0);

        view.unmount();
      }
    } finally {
      Object.defineProperty(window, "innerWidth", {
        value: prevWidth,
        writable: true,
        configurable: true,
      });
      window.dispatchEvent(new Event("resize"));
    }

    // Embedded mode inside an outer <form> emits zero nested <form> tags and submits via button onClick.
    let savedCalled = false;
    server.use(
      http.post("*/api/v1/admin/moorings/:id/inspections", () =>
        HttpResponse.json({
          inspection: initialInsp,
          summary: makeSummary({
            status: "pass",
            passed: true,
            compliant: true,
            overdue: false,
            nextDueAt: "2027-11-15T14:30:00Z",
            latest: initialInsp,
          }),
        }),
      ),
    );

    const embeddedView = renderWithProviders(
      <form>
        <InspectionForm
          mooringId={MOORING_ID}
          mode="create"
          embedded
          onSaved={() => {
            savedCalled = true;
          }}
          onCancel={() => {}}
        />
      </form>,
    );

    expect(document.querySelectorAll("form form")).toHaveLength(0);
    await embeddedView.user.type(
      screen.getByLabelText("Inspector name"),
      "Embedded Diver",
    );
    await embeddedView.user.click(screen.getByRole("button", { name: "Log inspection" }));
    await waitFor(() => expect(savedCalled).toBe(true));
  });

  it("recovers inspection status and history on Retry after load error and handles 409/reportDocumentId errors", async () => {
    let listAttempts = 0;
    const activeInsp = makeInspection({ id: INSP_1_ID, result: "pass" });

    server.use(
      http.get("*/api/v1/admin/moorings/:id/inspections", () => {
        listAttempts += 1;
        if (listAttempts === 1) {
          return HttpResponse.json({ message: "Temporary error" }, { status: 500 });
        }
        return HttpResponse.json({
          summary: makeSummary({
            status: "pass",
            passed: true,
            compliant: true,
            overdue: false,
            nextDueAt: "2027-11-15T14:30:00Z",
            latest: activeInsp,
          }),
          inspections: [activeInsp],
        });
      }),
      http.post("*/api/v1/admin/moorings/:id/inspections/:inspectionId/correct", () =>
        HttpResponse.json(
          { message: "This inspection has already been superseded." },
          { status: 409 },
        ),
      ),
    );

    const { user } = renderWithProviders(<MooringPage />, {
      route: `/console/moorings/${MOORING_ID}`,
      path: "/console/moorings/:id",
    });

    const banner = await screen.findByRole("banner", { name: "Mooring overview" });
    const statusAlert = await within(banner).findByRole("alert");
    expect(statusAlert).toHaveTextContent("Inspection status unavailable.");

    await user.click(within(statusAlert).getByRole("button", { name: "Retry" }));
    await within(banner).findByText("Current");

    const row = await screen.findByTestId(`inspection-row-${INSP_1_ID}`);
    await user.click(within(row).getByRole("button", { name: "Correct" }));

    const formSection = (
      await screen.findByRole("heading", { name: "Correct inspection" })
    ).closest("section") as HTMLElement;
    await user.click(within(formSection).getByRole("button", { name: "Correct" }));

    expect(await within(formSection).findByRole("alert")).toHaveTextContent(
      "This inspection has already been superseded.",
    );
    expect(within(formSection).getByLabelText("Inspector name")).toHaveValue("Diver Pat");
  });
});
