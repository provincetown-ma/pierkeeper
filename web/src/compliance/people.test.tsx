import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";
import TrainingPage from "./TrainingPage";
import OffboardingPage from "./OffboardingPage";
import IncidentsPage from "./IncidentsPage";
import { BRIEFING_VERSION } from "./briefing";
import { todayInMassachusetts } from "./shared";

const ORIGINAL_INNER_WIDTH = window.innerWidth;
function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: width });
  fireEvent(window, new Event("resize"));
}
afterEach(() => {
  setViewportWidth(ORIGINAL_INNER_WIDTH);
});

const API = `${window.location.origin}/api/v1`;
const AREL = "11111111-1111-1111-1111-111111111111";
const arel = { ...defaultMe, email: "arel@x.test", realm: "platform", role: "", isPlatformAdmin: true };

describe("training (AC 12)", () => {
  it("uses the same briefing version as the server", () => {
    const go = readFileSync(resolve(__dirname, "../../../backend/internal/compliance/people.go"), "utf8");
    expect(go).toContain(`const BriefingVersion = "${BRIEFING_VERSION}"`);
  });

  it("shows the briefing, confirms only after the box is ticked, and shows each super user", async () => {
    let confirmed = "";
    const before = { briefingVersion: BRIEFING_VERSION, people: [
      { id: AREL, name: "Arel English", email: "arel@x.test", state: "missing" },
      { id: "p2", name: "Pete Whinn", email: "pete@x.test", state: "ok", confirmedOn: "2026-10-01", dueOn: "2027-10-01", briefingVersion: BRIEFING_VERSION },
    ] };
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json(arel)),
      http.get(`${API}/admin/compliance/training`, () => HttpResponse.json(before)),
      http.post(`${API}/admin/compliance/training`, async ({ request }) => {
        confirmed = ((await request.json()) as { briefingVersion: string }).briefingVersion;
        return HttpResponse.json({ ...before, people: [{ ...before.people[0], state: "ok", confirmedOn: "2026-11-02", dueOn: "2027-11-02" }, before.people[1]] });
      }),
    );
    const { user } = renderWithProviders(<TrainingPage />, { route: "/console/compliance/training", path: "/console/compliance/training", apex: true });
    expect(await screen.findByRole("heading", { name: "When something goes wrong" })).toBeInTheDocument();
    expect(await screen.findByText("Not confirmed yet")).toBeInTheDocument();
    expect(screen.getByText("Confirmed October 1, 2026 · next by October 1, 2027")).toBeInTheDocument();
    const confirm = screen.getByRole("button", { name: "Confirm" });
    expect(confirm).toBeDisabled();
    await user.click(screen.getByLabelText(/I read and understood this briefing/));
    await user.click(confirm);
    expect(await screen.findByText("Thank you. Your confirmation is recorded.")).toBeInTheDocument();
    expect(confirmed).toBe(BRIEFING_VERSION);
    expect(await screen.findByText("You last confirmed on November 2, 2026. Next by November 2, 2027.")).toBeInTheDocument();
  });

  it("asks for a reload when the server has a newer briefing", async () => {
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json(arel)),
      http.get(`${API}/admin/compliance/training`, () => HttpResponse.json({ briefingVersion: "2099-01", people: [] })),
    );
    const { user } = renderWithProviders(<TrainingPage />, { route: "/console/compliance/training", path: "/console/compliance/training", apex: true });
    expect(await screen.findByText("This page is out of date. Reload it to read the current briefing.")).toBeInTheDocument();
    await user.click(screen.getByLabelText(/I read and understood this briefing/));
    expect(screen.getByRole("button", { name: "Confirm" })).toBeDisabled();
  });
});

describe("offboarding (AC 13)", () => {
  const steps = [
    { key: "app_account", text: "Deactivate their PierKeeper account." },
    { key: "github", text: "Remove them from the GitHub organization and the repository." },
  ];
  const seth = { id: "o1", personName: "Seth Webster", personEmail: "", steps: { app_account: "open", github: "done" } as Record<string, string>, notes: "Removed from GitHub.", startedOn: "2026-11-02", recordedByEmail: "x" };

  it("shows the open steps, autosaves a step and notes, and shows the record complete with retry on failure", async () => {
    const bodies: { steps: Record<string, string>; notes: string }[] = [];
    let rec: typeof seth & { completedOn?: string } = seth;
    let fail = false;
    server.use(
      http.get(`${API}/admin/compliance/offboarding`, () => HttpResponse.json({ steps, records: [rec] })),
      http.put(`${API}/admin/compliance/offboarding/o1`, async ({ request }) => {
        const body = (await request.json()) as { steps: Record<string, string>; notes: string };
        bodies.push(body);
        if (fail) return HttpResponse.json({ message: "Could not reach server." }, { status: 500 });
        const allClosed = Object.values(body.steps).every((v) => v !== "open");
        rec = { ...seth, steps: body.steps, notes: body.notes, ...(allClosed ? { completedOn: "2026-11-02" } : {}) };
        return HttpResponse.json(rec);
      }),
    );
    const { user } = renderWithProviders(<OffboardingPage />, { route: "/console/compliance/offboarding", path: "/console/compliance/offboarding", apex: true });
    const card = (await screen.findByRole("heading", { name: "Seth Webster" })).closest("li")!;
    expect(within(card).getByText("1 step open")).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "Save" })).not.toBeInTheDocument();

    const app = within(card).getByRole("group", { name: /Deactivate their PierKeeper account/ });
    await user.click(within(app).getByLabelText("Not applicable"));
    expect(await within(card).findByText("Saved ✓")).toBeInTheDocument();
    expect(await within(card).findByText("Complete")).toBeInTheDocument();
    expect(bodies[0]).toEqual({ steps: { app_account: "not_applicable", github: "done" }, notes: "Removed from GitHub." });

    fail = true;
    const notesBox = within(card).getByLabelText("Notes: what was removed, and when");
    await user.type(notesBox, " No account.");
    fireEvent.blur(notesBox);
    expect(await within(card).findByText("Could not reach server.")).toBeInTheDocument();

    fail = false;
    await user.click(within(card).getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(within(card).getByText("Saved ✓")).toBeInTheDocument());
    expect(bodies.at(-1)).toEqual({ steps: { app_account: "not_applicable", github: "done" }, notes: "Removed from GitHub. No account." });
  });

  it("starts a checklist for a person who leaves", async () => {
    let started: Record<string, unknown> | null = null;
    server.use(
      http.get(`${API}/admin/compliance/offboarding`, () => HttpResponse.json({ steps, records: started ? [{ ...seth, id: "o2", personName: "Casey", steps: { app_account: "open", github: "open" }, notes: "" }] : [] })),
      http.post(`${API}/admin/compliance/offboarding`, async ({ request }) => {
        started = (await request.json()) as Record<string, unknown>;
        if (started.personEmail === "bad") return HttpResponse.json({ message: "Use at most 200 characters.", field: "personEmail" }, { status: 400 });
        return HttpResponse.json({ ...seth, id: "o2", personName: "Casey" });
      }),
    );
    const { user } = renderWithProviders(<OffboardingPage />, { route: "/console/compliance/offboarding", path: "/console/compliance/offboarding", apex: true });
    expect(await screen.findByText("No one has left yet.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Someone is leaving" }));
    const form = screen.getByRole("form", { name: "Someone is leaving" });
    await user.click(within(form).getByRole("button", { name: "Start the checklist" }));
    expect(within(form).getByText("Enter the name of the person who leaves.")).toBeInTheDocument();
    await user.type(within(form).getByLabelText(/^Name/), "Casey");
    await user.click(within(form).getByRole("button", { name: "Start the checklist" }));
    expect(await screen.findByText("Started. Work through each step below.")).toBeInTheDocument();
    expect(started).toMatchObject({ personName: "Casey", startedOn: todayInMassachusetts() });
    expect(await screen.findByText("2 steps open")).toBeInTheDocument();
  });

  it("shows a server field error, and Cancel closes the form", async () => {
    server.use(
      http.get(`${API}/admin/compliance/offboarding`, () => HttpResponse.json({ steps, records: [] })),
      http.post(`${API}/admin/compliance/offboarding`, () => HttpResponse.json({ message: "The date cannot be in the future.", field: "startedOn" }, { status: 400 })),
    );
    const { user } = renderWithProviders(<OffboardingPage />, { route: "/console/compliance/offboarding", path: "/console/compliance/offboarding", apex: true });
    await user.click(await screen.findByRole("button", { name: "Someone is leaving" }));
    const form = screen.getByRole("form", { name: "Someone is leaving" });
    await user.type(within(form).getByLabelText(/^Name/), "Casey");
    await user.type(within(form).getByLabelText(/^Email/), "casey@x.test");
    await user.click(within(form).getByRole("button", { name: "Start the checklist" }));
    expect(await screen.findAllByText("The date cannot be in the future.")).not.toHaveLength(0);
    await user.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form", { name: "Someone is leaving" })).not.toBeInTheDocument();
  });
});

describe("incidents and drills (AC 14)", () => {
  it("records a drill and lists it", async () => {
    let body: Record<string, unknown> | null = null;
    let rows: unknown[] = [];
    server.use(
      http.get(`${API}/admin/compliance/incidents`, () => HttpResponse.json(rows)),
      http.post(`${API}/admin/compliance/incidents`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        const row = { id: "i1", recordedByEmail: "arel@x.test", notices: "", ...body };
        rows = [row];
        return HttpResponse.json(row);
      }),
    );
    const { user } = renderWithProviders(<IncidentsPage />, { route: "/console/compliance/incidents", path: "/console/compliance/incidents", apex: true });
    expect(await screen.findByText("Nothing recorded yet. A drill is due once a year.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open the incident procedure" })).toHaveAttribute("href", expect.stringContaining("incident-response.md"));
    await user.click(screen.getByRole("button", { name: "Record a drill" }));
    const form = screen.getByRole("form", { name: "Record a drill" });
    expect(within(form).getByText(/Use a made-up case/)).toBeInTheDocument();
    expect(within(form).queryByLabelText(/Personal information may have been/)).not.toBeInTheDocument();
    await user.click(within(form).getByRole("button", { name: "Record the drill" }));
    expect(within(form).getByText("Enter a short title.")).toBeInTheDocument();
    await user.type(within(form).getByLabelText(/^Title/), "Lost laptop");
    await user.type(within(form).getByLabelText("The case you practiced"), "A laptop with a license scan is lost.");
    await user.type(within(form).getByLabelText("Who took part"), "Arel, Pete");
    await user.type(within(form).getByLabelText("What you did, and how long it took"), "Called the backup in 5 minutes.");
    await user.type(within(form).getByLabelText("Follow-up: what to fix, who, and by when"), "Save Pete's phone number.");
    await user.click(within(form).getByRole("button", { name: "Record the drill" }));
    expect(await screen.findByText("Drill recorded.")).toBeInTheDocument();
    expect(body).toMatchObject({ kind: "drill", title: "Lost laptop", participants: "Arel, Pete", personalInfoInvolved: false, occurredOn: todayInMassachusetts() });
    const card = (await screen.findByRole("heading", { name: "Lost laptop" })).closest("li")!;
    expect(within(card).getByText("Drill")).toBeInTheDocument();
    expect(within(card).getByText("Called the backup in 5 minutes.")).toBeInTheDocument();
  });

  it("shows the notice duties for a real incident with personal information", async () => {
    let body: Record<string, unknown> | null = null;
    server.use(
      http.get(`${API}/admin/compliance/incidents`, () => HttpResponse.json([])),
      http.post(`${API}/admin/compliance/incidents`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json({ message: "The date cannot be in the future.", field: "occurredOn" }, { status: 400 });
      }),
    );
    const { user } = renderWithProviders(<IncidentsPage />, { route: "/console/compliance/incidents", path: "/console/compliance/incidents", apex: true });
    await user.click(await screen.findByRole("button", { name: "Record a real incident" }));
    const form = screen.getByRole("form", { name: "Record a real incident" });
    expect(within(form).queryByRole("note")).not.toBeInTheDocument();
    await user.click(within(form).getByLabelText(/Personal information may have been/));
    expect(within(form).getByRole("note")).toHaveTextContent(/Attorney General/);
    await user.type(within(form).getByLabelText(/^Title/), "Wrong recipient");
    await user.type(within(form).getByLabelText("Notices: who decided, who was told, and when"), "Counsel called.");
    await user.click(within(form).getByRole("button", { name: "Record the incident" }));
    expect(await screen.findAllByText("The date cannot be in the future.")).not.toHaveLength(0);
    expect(body).toMatchObject({ kind: "incident", personalInfoInvolved: true, notices: "Counsel called." });
    await user.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("form", { name: "Record a real incident" })).not.toBeInTheDocument();
  });

  it("lists a real incident with its notices", async () => {
    server.use(http.get(`${API}/admin/compliance/incidents`, () => HttpResponse.json([{ id: "i2", kind: "incident", occurredOn: "2026-10-01",
      title: "Leaked key", summary: "A key was in a log.", participants: "Arel", actions: "Rotated it.", personalInfoInvolved: false,
      notices: "None needed.", followUp: "", recordedByEmail: "arel@x.test" }])));
    renderWithProviders(<IncidentsPage />, { route: "/console/compliance/incidents", path: "/console/compliance/incidents", apex: true });
    const card = (await screen.findByRole("heading", { name: "Leaked key" })).closest("li")!;
    expect(within(card).getByText("Incident")).toBeInTheDocument();
    expect(card.querySelector('svg[data-state="lapses_soon"][data-shape="ringed-dot"]')).not.toBeNull();
    expect(within(card).getByText(/no personal information involved/)).toBeInTheDocument();
    expect(within(card).getByText("None needed.")).toBeInTheDocument();
  });

  it("renders Training, Offboarding, and Incidents with Tideline surfaces, StateGlyphs, and responsive 1440 px / 390 px viewports", async () => {
    server.use(
      http.get(`${API}/auth/me`, () => HttpResponse.json(arel)),
      http.get(`${API}/admin/compliance/training`, () => HttpResponse.json({
        briefingVersion: BRIEFING_VERSION,
        people: [
          { id: AREL, name: "Arel English", email: "arel@x.test", state: "ok", confirmedOn: "2026-11-02", dueOn: "2027-11-02", briefingVersion: BRIEFING_VERSION },
          { id: "p2", name: "Pete Whinn", email: "pete@x.test", state: "missing" },
        ],
      })),
      http.get(`${API}/admin/compliance/offboarding`, () => HttpResponse.json({
        steps: [{ key: "github", text: "Remove from GitHub." }],
        records: [{ id: "o1", personName: "Seth Webster", personEmail: "seth@x.test", steps: { github: "open" }, notes: "", startedOn: "2026-11-02", recordedByEmail: "arel@x.test" }],
      })),
      http.get(`${API}/admin/compliance/incidents`, () => HttpResponse.json([
        { id: "i1", kind: "drill", occurredOn: "2026-10-01", title: "Drill 2026", summary: "Tabletop", participants: "Arel", actions: "Checked logs.", personalInfoInvolved: false, notices: "", followUp: "", recordedByEmail: "arel@x.test" },
      ])),
    );

    for (const width of [1440, 390]) {
      setViewportWidth(width);
      const t = renderWithProviders(<TrainingPage />, { route: "/console/compliance/training", path: "/console/compliance/training", apex: true });
      expect(await screen.findByText("Arel English")).toBeInTheDocument();
      expect(t.container.querySelector(".tideline-surface.tideline-type")).not.toBeNull();
      expect(t.container.querySelector('svg[data-state="held"][data-shape="dot"]')).not.toBeNull();
      expect(t.container.querySelector('svg[data-state="asked_for"][data-shape="halo-dot"]')).not.toBeNull();
      expect(screen.getByRole("button", { name: "Confirm" })).toHaveClass("bg-tideline-magenta!");
      t.unmount();

      const o = renderWithProviders(<OffboardingPage />, { route: "/console/compliance/offboarding", path: "/console/compliance/offboarding", apex: true });
      expect(await screen.findByRole("heading", { name: "Seth Webster" })).toBeInTheDocument();
      expect(o.container.querySelector(".tideline-surface.tideline-type")).not.toBeNull();
      expect(o.container.querySelector('svg[data-state="asked_for"][data-shape="halo-dot"]')).not.toBeNull();
      expect(screen.getByRole("button", { name: "Someone is leaving" })).toHaveClass("bg-tideline-magenta!");
      o.unmount();

      const inc = renderWithProviders(<IncidentsPage />, { route: "/console/compliance/incidents", path: "/console/compliance/incidents", apex: true });
      expect(await screen.findByRole("heading", { name: "Drill 2026" })).toBeInTheDocument();
      expect(inc.container.querySelector(".tideline-surface.tideline-type")).not.toBeNull();
      expect(inc.container.querySelector('svg[data-state="open"][data-shape="open-ring"]')).not.toBeNull();
      expect(screen.getByRole("button", { name: "Record a drill" })).toHaveClass("bg-tideline-magenta!");
      inc.unmount();
    }
  });
});
