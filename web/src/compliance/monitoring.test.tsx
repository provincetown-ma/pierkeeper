import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { renderWithProviders, screen, within } from "../test/renderWithProviders";
import { server } from "../test/server";
import MonitoringPage from "./MonitoringPage";

// Any base: the platform pages run at the root, but the test API client keeps the
// base of the jsdom page (/provincetown).
const API = "*/api/v1";
const thresholds = { documentsPerDay: 25, documentsPerMonth: 100, repeatedLocks: 3, manyLocksPerDay: 10 };
const record = { id: "e1", requirement: "17.04(4)", title: "Automatic monitoring: October 2026", notes: "Nothing unusual.",
  recordedOn: "2026-11-01", recordedByEmail: "automatic monitoring", hasFile: false, filename: "", sizeBytes: 0 };
const finding = { id: "f1", kind: "bulk_documents_day", summary: "Boss Admin opened 40 documents at Provincetown on November 1, 2026",
  foundOn: "2026-11-02", eventOn: "2026-11-01", reviewedByEmail: "", reviewNote: "" };

describe("monitoring (17.04(4))", () => {
  it("shows what the check looks for, the monthly records, and reviews a finding", async () => {
    let note = "";
    let findings: (typeof finding & { reviewedOn?: string })[] = [finding];
    server.use(
      http.get(`${API}/admin/compliance/monitoring`, () => HttpResponse.json({ thresholds, findings, records: [record] })),
      http.post(`${API}/admin/compliance/monitoring/f1/review`, async ({ request }) => {
        note = ((await request.json()) as { note: string }).note;
        findings = [{ ...finding, reviewedOn: "2026-11-02", reviewedByEmail: "arel@x.test", reviewNote: note }];
        return HttpResponse.json(findings[0]);
      }),
    );
    const { user } = renderWithProviders(<MonitoringPage />, { route: "/admin/compliance/monitoring", path: "/admin/compliance/monitoring", apex: true });
    expect(await screen.findByText(/more than 25 resident documents in one day, or more than 100 in a month/)).toBeInTheDocument();
    expect(screen.getByText("Automatic monitoring: October 2026")).toBeInTheDocument();
    const form = screen.getByRole("form", { name: /Review: Boss Admin opened 40 documents/ });
    await user.click(within(form).getByRole("button", { name: "Record the review" }));
    expect(within(form).getByText("Say whether the activity was expected, and what you did.")).toBeInTheDocument();
    await user.type(within(form).getByLabelText(/Your review/), "Expected: the season's renewals.");
    await user.click(within(form).getByRole("button", { name: "Record the review" }));
    expect(await screen.findByText("Review recorded.")).toBeInTheDocument();
    expect(note).toBe("Expected: the season's renewals.");
    expect(await screen.findByText("Nothing to review.")).toBeInTheDocument();
    expect(screen.getByText("Reviewed November 2, 2026 by arel@x.test")).toBeInTheDocument();
  });

  it("says when there is nothing yet, and shows a refused review", async () => {
    server.use(
      http.get(`${API}/admin/compliance/monitoring`, () => HttpResponse.json({ thresholds, findings: [finding], records: [] })),
      http.post(`${API}/admin/compliance/monitoring/f1/review`, () => HttpResponse.json({ message: "Use at most 5000 characters.", field: "note" }, { status: 400 })),
    );
    const { user } = renderWithProviders(<MonitoringPage />, { route: "/admin/compliance/monitoring", path: "/admin/compliance/monitoring", apex: true });
    expect(await screen.findByText("The first record appears after the server's next daily check.")).toBeInTheDocument();
    const form = screen.getByRole("form", { name: /Review:/ });
    await user.type(within(form).getByLabelText(/Your review/), "x");
    await user.click(within(form).getByRole("button", { name: "Record the review" }));
    expect(await screen.findAllByText("Use at most 5000 characters.")).not.toHaveLength(0);
  });
});
