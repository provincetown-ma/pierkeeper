import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server } from "../test/server";
import LogbookPage from "./LogbookPage";
import { Logbook, POLL_MS } from "./Logbook";
import type { ActivityItem } from "./feedState";

const MOORING = "00000000-0000-0000-0000-0000000000dd";
const PERMIT = "00000000-0000-0000-0000-0000000000ee";

const JANE = "00000000-0000-0000-0000-0000000000aa";
const PAT = "00000000-0000-0000-0000-0000000000bb";
const BOAT = "00000000-0000-0000-0000-0000000000cc";

function at(daysAgo: number, hour: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, 15, 0, 0);
  return d.toISOString();
}

function row(id: number, over: Partial<ActivityItem> = {}): ActivityItem {
  const when = over.occurredAt ?? at(0, 1);
  return {
    id,
    occurredAt: when,
    recordedAt: when,
    kind: "application.submitted",
    category: "applications",
    prominence: "major",
    actorKind: "resident",
    actorUserId: JANE,
    actorName: "Jane Doe",
    subjectUserId: JANE,
    subjectName: "Jane Doe",
    vesselName: "",
    summary: "Jane Doe applied for a Kayak rack permit",
    link: "/console/permits/app-1",
    detail: {},
    ...over,
  };
}

const FIRST: ActivityItem[] = [
  row(3, { occurredAt: at(0, 2) }),
  row(2, {
    occurredAt: at(0, 1),
    kind: "person.signed_in",
    category: "people",
    prominence: "minor",
    actorUserId: PAT,
    actorName: "Pat Lee",
    subjectUserId: undefined,
    subjectName: "",
    summary: "Pat Lee signed in",
    link: "",
  }),
  row(1, {
    occurredAt: at(2, 9),
    kind: "payment.succeeded",
    category: "payments",
    vesselId: BOAT,
    vesselName: "Sea Breeze",
    summary: "Jane Doe paid $50.00 by card for Sea Breeze",
    link: "/console/invoices/inv-1",
  }),
];

type Seen = URLSearchParams[];

// mockFeed answers the first page with FIRST (or opts.first) and a live poll (since=…) with `live()`.
function mockFeed(opts: { first?: ActivityItem[]; live?: () => ActivityItem[]; nextBefore?: number; older?: ActivityItem[] } = {}) {
  const pages: Seen = [];
  const polls: Seen = [];
  const counts: Seen = [];
  server.use(
    http.get("*/api/v1/admin/activity", ({ request }) => {
      const q = new URL(request.url).searchParams;
      const latestRecordedAt = new Date().toISOString();
      if (q.has("since")) {
        polls.push(q);
        return HttpResponse.json({ items: opts.live?.() ?? [], latestRecordedAt });
      }
      pages.push(q);
      if (q.has("before")) return HttpResponse.json({ items: opts.older ?? [], latestRecordedAt });
      return HttpResponse.json({ items: opts.first ?? FIRST, latestRecordedAt, nextBefore: opts.nextBefore });
    }),
    http.get("*/api/v1/admin/activity/counts", ({ request }) => {
      counts.push(new URL(request.url).searchParams);
      return HttpResponse.json({ counts: { applications: 4, payments: 2, people: 7 } });
    }),
    http.get("*/api/v1/admin/users", () =>
      HttpResponse.json([
        { id: JANE, email: "jane@example.com", displayName: "Jane Doe", role: "user", status: "active", createdAt: at(30, 9), emailVerified: true, vesselCount: 1 },
      ]),
    ),
    http.get("*/api/v1/admin/vessels", () =>
      HttpResponse.json([
        { id: BOAT, userId: JANE, ownerEmail: "jane@example.com", ownerName: "Jane Doe", vesselTypeId: "t", typeName: "Powerboat", name: "Sea Breeze", lengthFt: 24, commercial: false, fieldValues: {} },
      ]),
    ),
  );
  return { pages, polls, counts };
}

function page() {
  return renderWithProviders(<LogbookPage />, { route: "/console/activity", path: "/console/activity" });
}

afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(window, "scrollY", { value: 0, configurable: true, writable: true });
});

describe("Logbook", () => {
  it("shows the rows under day headings, with minor rows muted", async () => {
    const { pages } = mockFeed();
    page();
    expect(await screen.findByText(/applied for a Kayak rack permit/)).toBeInTheDocument();
    await waitFor(() => expect(document.title).toContain("Logbook"));
    expect(screen.getByRole("heading", { name: "Logbook", level: 1 })).toBeInTheDocument();
    expect(pages[0].has("person")).toBe(false);
    expect(pages[0].has("vessel")).toBe(false);

    const today = screen.getByRole("region", { name: "Today" });
    expect(within(today).getAllByRole("listitem")).toHaveLength(2);
    const older = screen.getAllByRole("region").find((r) => r.getAttribute("aria-label") !== "Today")!;
    expect(older.getAttribute("aria-label")).toMatch(/^\w{3}, \w{3} \d+/);

    const minor = screen.getByTestId("activity-2");
    expect(minor).toHaveAttribute("data-prominence", "minor");
    expect(minor.className).toContain("text-sm");
    expect(minor.className).toContain("text-slate-500");
    expect(screen.getByTestId("activity-3").className).toContain("text-sm");

    // Names link to the person; Open links to the record; the status says Live.
    expect(within(screen.getByTestId("activity-2")).getByRole("link", { name: "Pat Lee" })).toHaveAttribute("href", `/console/users/${PAT}`);
    expect(within(screen.getByTestId("activity-1")).getByRole("link", { name: /^Open/ })).toHaveAttribute("href", "/console/invoices/inv-1");
    expect(within(screen.getByTestId("activity-2")).queryByRole("link", { name: /^Open/ })).toBeNull();
    expect(screen.getByRole("status", { name: "Feed status" })).toHaveTextContent("Live");
    // The counts fill the chips.
    expect(await screen.findByRole("button", { name: "People 7" })).toBeInTheDocument();
  });

  it("adds a polled row at the top with a highlight", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { polls } = mockFeed({ live: () => [row(4, { summary: "Jane Doe wrote a message", occurredAt: new Date().toISOString() }), FIRST[0]] });
    page();
    await screen.findByText(/applied for a Kayak rack permit/);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    await waitFor(() => expect(screen.getByTestId("activity-4")).toBeInTheDocument());
    expect(polls.length).toBeGreaterThan(0);
    // The window starts 5 minutes before the server clock.
    const since = new Date(polls[0].get("since")!).getTime();
    expect(Date.now() - since).toBeGreaterThanOrEqual(5 * 60 * 1000 - 1000);

    const today = screen.getByRole("region", { name: "Today" });
    const ids = within(today).getAllByRole("listitem").map((li) => li.getAttribute("data-testid"));
    expect(ids).toEqual(["activity-4", "activity-3", "activity-2"]); // no duplicate of row 3
    expect(screen.getByTestId("activity-4")).toHaveAttribute("data-highlight", "true");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2100);
    });
    expect(screen.getByTestId("activity-4")).not.toHaveAttribute("data-highlight");
  });

  it("pages through nextSinceKey in one poll", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const keys: (string | null)[] = [];
    mockFeed();
    server.use(
      http.get("*/api/v1/admin/activity", ({ request }) => {
        const q = new URL(request.url).searchParams;
        const latestRecordedAt = new Date().toISOString();
        if (!q.has("since")) return HttpResponse.json({ items: FIRST, latestRecordedAt });
        keys.push(q.get("sinceKey"));
        if (!q.get("sinceKey")) return HttpResponse.json({ items: [row(5)], latestRecordedAt, nextSinceKey: "k1" });
        return HttpResponse.json({ items: [row(6)], latestRecordedAt });
      }),
    );
    page();
    await screen.findByText(/applied for a Kayak rack permit/);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    await waitFor(() => expect(screen.getByTestId("activity-6")).toBeInTheDocument());
    expect(screen.getByTestId("activity-5")).toBeInTheDocument();
    expect(keys.slice(0, 2)).toEqual([null, "k1"]);
  });

  it("pauses when scrolled down and shows the new rows on request", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mockFeed({ live: () => [row(9, { summary: "Jane Doe paid $10.00", occurredAt: new Date().toISOString() })] });
    page();
    await screen.findByText(/applied for a Kayak rack permit/);

    Object.defineProperty(window, "scrollY", { value: 400, configurable: true, writable: true });
    fireEvent.scroll(window);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_MS);
    });
    const status = screen.getByRole("status", { name: "Feed status" });
    await waitFor(() => expect(status).toHaveTextContent("Paused — 1 new · Show"));
    expect(screen.queryByTestId("activity-9")).toBeNull();

    fireEvent.click(within(status).getByRole("button", { name: "Show" }));
    expect(screen.getByTestId("activity-9")).toBeInTheDocument();
    expect(status).toHaveTextContent("Live");
  });

  it("sends the category, Hide minor and person filters, and keeps them in the URL", async () => {
    const { pages, counts } = mockFeed();
    const { user } = page();
    await screen.findByText(/applied for a Kayak rack permit/);

    await user.click(screen.getByRole("button", { name: /^Payments/ }));
    await waitFor(() => expect(pages.at(-1)!.get("categories")).toBe("payments"));
    expect(screen.getByRole("button", { name: /^Payments/ })).toHaveAttribute("aria-pressed", "true");
    // The counts are for every category, so the chips keep their numbers.
    expect(counts.at(-1)!.has("categories")).toBe(false);

    await user.click(screen.getByRole("checkbox", { name: "Hide minor" }));
    await waitFor(() => expect(pages.at(-1)!.get("minor")).toBe("false"));
    expect(pages.at(-1)!.get("categories")).toBe("payments");

    await user.type(screen.getByRole("textbox", { name: "Search customers" }), "jane");
    await user.click(within(await screen.findByRole("listbox", { name: "Customers" })).getByRole("option", { name: /Jane Doe/ }));
    await waitFor(() => expect(pages.at(-1)!.get("person")).toBe(JANE));
    expect(screen.getByText("jane@example.com")).toBeInTheDocument();
  });

  it("filters by a vessel when its name is clicked in a row", async () => {
    const { pages } = mockFeed();
    const { user } = page();
    await screen.findByText(/applied for a Kayak rack permit/);
    await user.click(within(screen.getByTestId("activity-1")).getByRole("button", { name: "Sea Breeze" }));
    await waitFor(() => expect(pages.at(-1)!.get("vessel")).toBe(BOAT));
    expect(screen.getByRole("combobox", { name: "Vessel" })).toHaveValue(BOAT);
  });

  it("is paused on a past range and sends its bounds", async () => {
    const { pages } = mockFeed();
    const { user } = page();
    await screen.findByText(/applied for a Kayak rack permit/);
    await user.click(screen.getByRole("button", { name: "Yesterday" }));
    await waitFor(() => expect(pages.at(-1)!.get("to")).toBeTruthy());
    expect(new Date(pages.at(-1)!.get("from")!).getTime()).toBeLessThan(new Date(pages.at(-1)!.get("to")!).getTime());
    expect(await screen.findByRole("status", { name: "Feed status" })).toHaveTextContent("Paused — viewing a past range");
  });

  it("loads older rows with before", async () => {
    const { pages } = mockFeed({ nextBefore: 1, older: [row(0, { occurredAt: at(5, 9), summary: "Jane Doe joined" })] });
    const { user } = page();
    await screen.findByText(/applied for a Kayak rack permit/);
    await user.click(screen.getByRole("button", { name: "Load older" }));
    expect(await screen.findByTestId("activity-0")).toHaveTextContent("Jane Doe joined");
    expect(pages.at(-1)!.get("before")).toBe("1");
    expect(screen.queryByRole("button", { name: "Load older" })).toBeNull();
  });

  it("shows Superuser on behalf of Customer attribution in Logbook entries", async () => {
    mockFeed({
      first: [
        row(10, {
          occurredAt: at(0, 3),
          kind: "person.profile_updated",
          category: "people",
          actorKind: "resident",
          actorUserId: undefined,
          actorName: "Olive Ops",
          subjectUserId: JANE,
          subjectName: "Jane Doe",
          summary: "Olive Ops on behalf of Jane Doe updated their profile",
          link: `/console/users/${JANE}`,
          detail: {
            impersonatorName: "Olive Ops",
            impersonatedName: "Jane Doe",
            impersonatedUserId: JANE,
          },
        }),
        row(11, {
          occurredAt: at(0, 2),
          kind: "person.signed_in",
          category: "people",
          prominence: "minor",
          actorKind: "resident",
          actorUserId: undefined,
          actorName: "Olive Ops",
          subjectUserId: undefined,
          subjectName: "",
          summary: "signed in",
          link: "",
          detail: {
            impersonatorName: "Olive Ops",
            impersonatedName: "Pat Lee",
            impersonatedUserId: PAT,
          },
        }),
      ],
    });
    page();
    const row10 = await screen.findByTestId("activity-10");
    expect(row10).toHaveTextContent("Olive Ops on behalf of Jane Doe updated their profile");
    expect(within(row10).getByRole("link", { name: "Jane Doe" })).toHaveAttribute("href", `/console/users/${JANE}`);

    const row11 = screen.getByTestId("activity-11");
    expect(row11).toHaveTextContent("Olive Ops on behalf of Pat Lee: signed in");
    expect(within(row11).getByRole("link", { name: "Pat Lee" })).toHaveAttribute("href", `/console/users/${PAT}`);
  });

  it("renders Tideline subject pills with Geist Mono identifiers, shape-first cues, focus rings, and 390 px wrapping while omitting hidden subjects", async () => {
    Object.defineProperty(window, "innerWidth", { value: 390, configurable: true, writable: true });
    mockFeed({
      first: [
        row(20, {
          occurredAt: at(0, 4),
          kind: "permit.granted",
          category: "permits",
          subjectUserId: JANE,
          subjectName: "Jane Doe",
          vesselId: BOAT,
          vesselName: "Long Vessel Name That Must Wrap Cleanly On Narrow Phones",
          mooringId: MOORING,
          permitId: PERMIT,
          summary: "Granted mooring permit",
          link: `/console/permits/${PERMIT}`,
          detail: { mooringLabel: "M-114", permitNumber: "K-017" },
          subjects: [
            { kind: "person", id: JANE, link: `/console/users/${JANE}` },
            { kind: "vessel", id: BOAT, link: `/console/vessels/${BOAT}` },
            { kind: "mooring", id: MOORING, link: `/console/moorings/${MOORING}` },
            { kind: "permit", id: PERMIT, link: `/console/permits/${PERMIT}` },
            // Hidden/denied record from server (empty link) must never render a pill or name.
            { kind: "person", id: "00000000-0000-0000-0000-0000000000ff", link: "" },
          ],
        }),
      ],
    });
    page();
    const row20 = await screen.findByTestId("activity-20");

    // Timestamp uses tabular numerals; category badge pairs shape + word.
    const timeEl = row20.querySelector("time");
    expect(timeEl).toHaveClass("tideline-tabular");
    expect(row20.querySelector('[data-category-badge="permits"]')).toHaveTextContent("Permits");

    // Subject pills wrap cleanly and carry shape-first cues, Geist Mono on identifiers, and focus rings.
    const pillContainer = row20.querySelector('[data-subject-pills="true"]')!;
    expect(pillContainer).toHaveClass("flex-wrap", "min-w-0");

    const mooringLink = within(row20).getByRole("link", { name: /Mooring.*M-114/ });
    expect(mooringLink).toHaveAttribute("href", `/console/moorings/${MOORING}`);
    expect(mooringLink).toHaveClass("focus-visible:outline-tideline-magenta", "max-w-full");
    expect(within(mooringLink).getByText("M-114")).toHaveClass("tideline-mono");
    expect(mooringLink.querySelector('svg[data-subject-kind="mooring"][data-glyph-shape="ring"]')).toBeInTheDocument();

    const permitLink = within(row20).getByRole("link", { name: /Permit.*K-017/ });
    expect(permitLink).toHaveAttribute("href", `/console/permits/${PERMIT}`);
    expect(within(permitLink).getByText("K-017")).toHaveClass("tideline-mono");
    expect(permitLink.querySelector('svg[data-subject-kind="permit"][data-glyph-shape="square"]')).toBeInTheDocument();

    const vesselLink = within(row20).getByRole("link", { name: /Vessel.*Long Vessel Name/ });
    expect(vesselLink).toHaveAttribute("href", `/console/vessels/${BOAT}`);
    expect(vesselLink.querySelector('svg[data-subject-kind="vessel"][data-glyph-shape="diamond"]')).toBeInTheDocument();

    // Only the 4 authorized pills render; the hidden subject is completely omitted.
    expect(within(pillContainer as HTMLElement).getAllByRole("link")).toHaveLength(4);
  });

  it("supports mooring and permit scopes, omits the active scope pill, and avoids duplicate rows on retry", async () => {
    let olderCalls = 0;
    const reads: URLSearchParams[] = [];
    const counts: URLSearchParams[] = [];
    server.use(
      http.get("*/api/v1/admin/activity", ({ request }) => {
        const q = new URL(request.url).searchParams;
        reads.push(q);
        const latestRecordedAt = new Date().toISOString();
        if (q.has("before")) {
          olderCalls++;
          if (olderCalls === 1) {
            return HttpResponse.json({ message: "Temporary failure" }, { status: 503 });
          }
          // Retry returns an overlapping row plus a new older row; neither may duplicate.
          return HttpResponse.json({
            items: [
              row(30, { occurredAt: at(0, 3), summary: "Mooring M-114 assigned", mooringId: MOORING }),
              row(29, { occurredAt: at(2, 8), summary: "Mooring M-114 inspected", mooringId: MOORING }),
            ],
            latestRecordedAt,
          });
        }
        return HttpResponse.json({
          items: [
            row(30, {
              occurredAt: at(0, 3),
              kind: "mooring.inspection_recorded",
              category: "permits",
              mooringId: MOORING,
              permitId: PERMIT,
              vesselId: BOAT,
              vesselName: "Sea Breeze",
              summary: "Mooring M-114 assigned to Sea Breeze",
              detail: { mooringLabel: "M-114", permitNumber: "M-2026-1" },
              subjects: [
                { kind: "mooring", id: MOORING, link: `/console/moorings/${MOORING}` },
                { kind: "vessel", id: BOAT, link: `/console/vessels/${BOAT}` },
                { kind: "permit", id: PERMIT, link: `/console/permits/${PERMIT}` },
              ],
            }),
          ],
          latestRecordedAt,
          nextBefore: 30,
        });
      }),
      http.get("*/api/v1/admin/activity/counts", ({ request }) => {
        counts.push(new URL(request.url).searchParams);
        return HttpResponse.json({ counts: { permits: 2 } });
      }),
      http.get("*/api/v1/admin/users", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/vessels", () => HttpResponse.json([])),
    );

    const { user } = renderWithProviders(<Logbook scope={{ kind: "mooring", id: MOORING }} />, {
      route: `/console/moorings/${MOORING}`,
      path: "/console/moorings/:id",
    });

    const row30 = await screen.findByTestId("activity-30");
    // Mooring scope is sent on reads and counts, and the active mooring pill is omitted.
    expect(reads[0].get("mooring")).toBe(MOORING);
    expect(counts[0].get("mooring")).toBe(MOORING);
    // Mooring scope keeps Person, Vessel, and Search filters visible.
    expect(screen.getByRole("textbox", { name: "Search customers" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Vessel" })).toBeInTheDocument();
    const row30Pills = row30.querySelector('[data-subject-pills="true"]') as HTMLElement;
    expect(within(row30Pills).queryByRole("link", { name: /Mooring/ })).toBeNull();
    expect(within(row30Pills).getByRole("link", { name: /Vessel.*Sea Breeze/ })).toBeInTheDocument();
    expect(within(row30Pills).getByRole("link", { name: /Permit.*M-2026-1/ })).toBeInTheDocument();

    // Fail once on Load older, then retry: row 30 must not duplicate and row 29 appears once.
    await user.click(screen.getByRole("button", { name: "Load older" }));
    await waitFor(() => expect(olderCalls).toBe(1));
    await user.click(screen.getByRole("button", { name: "Load older" }));
    await waitFor(() => expect(screen.getByTestId("activity-29")).toBeInTheDocument());
    expect(screen.getAllByTestId("activity-30")).toHaveLength(1);
    expect(screen.getAllByTestId("activity-29")).toHaveLength(1);

    // Filter changes retain the mooring scope.
    await user.click(screen.getByRole("button", { name: /^Permits/ }));
    await waitFor(() => expect(reads.at(-1)!.get("mooring")).toBe(MOORING));
    expect(reads.at(-1)!.get("categories")).toBe("permits");
  });

  it("supports permit scope and omits the active permit pill", async () => {
    const reads: URLSearchParams[] = [];
    server.use(
      http.get("*/api/v1/admin/activity", ({ request }) => {
        const q = new URL(request.url).searchParams;
        reads.push(q);
        return HttpResponse.json({
          items: [
            row(40, {
              occurredAt: at(0, 3),
              permitId: PERMIT,
              mooringId: MOORING,
              summary: "Permit granted on mooring M-114",
              detail: { mooringLabel: "M-114", permitNumber: "M-2026-1" },
              subjects: [
                { kind: "permit", id: PERMIT, link: `/console/permits/${PERMIT}` },
                { kind: "mooring", id: MOORING, link: `/console/moorings/${MOORING}` },
              ],
            }),
          ],
          latestRecordedAt: new Date().toISOString(),
        });
      }),
      http.get("*/api/v1/admin/activity/counts", () => HttpResponse.json({ counts: { permits: 1 } })),
      http.get("*/api/v1/admin/users", () => HttpResponse.json([])),
      http.get("*/api/v1/admin/vessels", () => HttpResponse.json([])),
    );

    renderWithProviders(<Logbook scope={{ kind: "permit", id: PERMIT }} />, {
      route: `/console/permits/${PERMIT}`,
      path: "/console/permits/:key",
    });

    const row40 = await screen.findByTestId("activity-40");
    expect(reads[0].get("permit")).toBe(PERMIT);
    const row40Pills = row40.querySelector('[data-subject-pills="true"]') as HTMLElement;
    expect(within(row40Pills).queryByRole("link", { name: /Permit/ })).toBeNull();
    expect(within(row40Pills).getByRole("link", { name: /Mooring.*M-114/ })).toHaveAttribute("href", `/console/moorings/${MOORING}`);
  });
});
