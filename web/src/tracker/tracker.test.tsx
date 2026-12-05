import { describe, it, expect, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import { renderWithProviders, screen, within, waitFor } from "../test/renderWithProviders";
import { server, defaultMe } from "../test/server";
import TrackerList from "./TrackerList";
import TrackerNew from "./TrackerNew";
import TrackerItemPage from "./TrackerItemPage";
import type { TrackerItem } from "./shared";

// The tracker of the platform console (#301): the list with its filters and search, the new
// item form (feature and bug templates), and the detail page (status, priority, areas, labels,
// duplicate, links).

const API = `${window.location.origin}/api/v1`;
const ops = { ...defaultMe, email: "ops@x.test", realm: "platform", role: "", isPlatformAdmin: true };
const PTOWN = "33333333-3333-3333-3333-333333333333";

const item = (over: Partial<TrackerItem> = {}): TrackerItem => ({
  id: "i1", number: 12, kind: "bug", title: "The map is blank", status: "backlog", areas: ["maps"], verified: false,
  partlyBuilt: false, reporterName: "ops@x.test", source: "console", createdAt: "2026-12-05T10:00:00Z",
  updatedAt: "2026-12-05T11:00:00Z", whatItDoes: "", howItDoesIt: "", whatHappened: "The map shows nothing.",
  whatShouldHaveHappened: "The moorings show.", stepsToRecreate: "Open the map.", pageUrl: "", links: [], ...over,
});

beforeEach(() => {
  server.use(
    http.get("*/api/v1/auth/me", () => HttpResponse.json(ops)),
    http.get(`${API}/admin/tenants`, () => HttpResponse.json([{ id: PTOWN, slug: "ptown", name: "Provincetown", primaryColor: "#000" }])),
  );
});

describe("the tracker list", () => {
  it("shows the open items, filters by the address, and searches", async () => {
    const queries: string[] = [];
    server.use(http.get(`${API}/admin/tracker/items`, ({ request }) => {
      const q = new URL(request.url).searchParams;
      queries.push(q.toString());
      if (q.get("q") === "nothing") return HttpResponse.json([]);
      return HttpResponse.json([item({ priority: "P1", verified: true }), item({ id: "i2", number: 13, kind: "feature", title: "Export the permits", status: "ready", areas: ["permits", "platform"] })]);
    }));
    const { user } = renderWithProviders(<TrackerList />, { route: "/admin/tracker", path: "/admin/tracker", apex: true });
    const list = await screen.findByRole("list", { name: "Tracker items" });
    const first = (await within(list).findByText("The map is blank")).closest("li")!;
    expect(within(first).getByText("#12")).toBeInTheDocument();
    expect(within(first).getByText("Bug")).toBeInTheDocument();
    expect(within(first).getByText("Backlog")).toBeInTheDocument();
    expect(within(first).getByText("P1")).toBeInTheDocument();
    expect(within(first).getByText("maps")).toBeInTheDocument();
    expect(within(first).getByText("verified")).toBeInTheDocument();
    expect(within(first).getByText(/Filed by ops@x.test/)).toBeInTheDocument();
    expect(within(first).getByRole("link")).toHaveAttribute("href", "/admin/tracker/12");
    expect(queries[0]).toBe("status=open");

    await user.selectOptions(screen.getByLabelText("Kind"), "bug");
    await waitFor(() => expect(queries.at(-1)).toBe("kind=bug&status=open"));
    await user.selectOptions(screen.getByLabelText("Status"), "all");
    await waitFor(() => expect(queries.at(-1)).toBe("kind=bug"));
    await user.selectOptions(screen.getByLabelText("Area"), "maps");
    await user.selectOptions(screen.getByLabelText("Priority"), "P1");
    await waitFor(() => expect(queries.at(-1)).toBe("kind=bug&priority=P1&area=maps"));
    await user.type(screen.getByLabelText("Search"), "nothing{Enter}");
    expect(await screen.findByText("No items match.")).toBeInTheDocument();
    expect(queries.at(-1)).toContain("q=nothing");
  });
});

describe("a new item", () => {
  it("files a feature with its two parts, and opens it", async () => {
    let body: Record<string, unknown> | null = null;
    server.use(
      http.post(`${API}/admin/tracker/items`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(item({ number: 14, kind: "feature", title: "Export" }), { status: 201 });
      }),
      http.get(`${API}/admin/tracker/items/14`, () => HttpResponse.json(item({ number: 14, kind: "feature", title: "Export" }))),
    );
    const { user } = renderWithProviders(<></>, {
      route: "/admin/tracker/new", apex: true,
      routes: [{ path: "/admin/tracker/new", element: <TrackerNew /> }, { path: "/admin/tracker/:number", element: <TrackerItemPage /> }],
    });
    const form = await screen.findByRole("form", { name: "New tracker item" });
    // A feature asks for the feature template; the bug template is hidden.
    expect(within(form).getByLabelText(/^What it does/)).toBeInTheDocument();
    expect(within(form).queryByLabelText("What happened")).toBeNull();
    await user.click(within(form).getByRole("button", { name: "File the item" }));
    expect(within(form).getByText("Enter a title.")).toBeInTheDocument();
    expect(within(form).getByText("Write what the feature does.")).toBeInTheDocument();

    await user.type(within(form).getByLabelText(/^Title/), "Export");
    await user.type(within(form).getByLabelText(/^What it does/), "Exports the permits.");
    await user.type(within(form).getByLabelText(/How it does it/), "A button.");
    await user.selectOptions(within(form).getByLabelText("Priority"), "P2");
    await user.selectOptions(within(form).getByLabelText(/Municipality/), PTOWN);
    await user.click(within(form).getByLabelText("platform"));
    await user.click(within(form).getByLabelText("permits"));
    await user.click(within(form).getByRole("button", { name: "File the item" }));
    expect(await screen.findByRole("heading", { name: "#14 Export" })).toBeInTheDocument();
    expect(body).toMatchObject({ kind: "feature", title: "Export", whatItDoes: "Exports the permits.", howItDoesIt: "A button.",
      priority: "P2", municipalityId: PTOWN, areas: ["permits", "platform"] });
  });

  it("files a bug with its three parts, and shows the server's field error", async () => {
    server.use(http.post(`${API}/admin/tracker/items`, () =>
      HttpResponse.json({ message: "Enter the full address of the page, starting with https://.", field: "pageUrl" }, { status: 400 })));
    const { user } = renderWithProviders(<TrackerNew />, { route: "/admin/tracker/new", path: "/admin/tracker/new", apex: true });
    const form = await screen.findByRole("form", { name: "New tracker item" });
    await user.click(within(form).getByLabelText("Bug"));
    expect(within(form).queryByLabelText(/^What it does/)).toBeNull();
    await user.type(within(form).getByLabelText(/^Title/), "Blank map");
    await user.type(within(form).getByLabelText(/^What happened/), "Nothing shows.");
    await user.type(within(form).getByLabelText(/What should have happened/), "Moorings show.");
    await user.type(within(form).getByLabelText(/Steps to recreate/), "Open the map.");
    await user.click(within(form).getByRole("button", { name: "File the item" }));
    expect(await within(form).findByText("Enter the full address of the page, starting with https://.")).toBeInTheDocument();
  });
});

describe("the item page", () => {
  it("saves the status, priority, areas and labels in place", async () => {
    let body: Record<string, unknown> | null = null;
    let current = item();
    server.use(
      http.get(`${API}/admin/tracker/items/12`, () => HttpResponse.json(current)),
      http.put(`${API}/admin/tracker/items/12`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        current = item({ status: "in_progress", priority: "P1", areas: ["maps", "mobile"], verified: true, updatedAt: "2026-12-05T12:00:00Z" });
        return HttpResponse.json(current);
      }),
    );
    const { user } = renderWithProviders(<TrackerItemPage />, { route: "/admin/tracker/12", path: "/admin/tracker/:number", apex: true });
    expect(await screen.findByRole("heading", { name: "#12 The map is blank" })).toBeInTheDocument();
    const form = screen.getByRole("form", { name: "Edit the item" });
    expect(within(form).getByLabelText(/^What happened/)).toHaveValue("The map shows nothing.");
    const save = within(form).getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    await user.selectOptions(within(form).getByLabelText("Status"), "in_progress");
    await user.selectOptions(within(form).getByLabelText("Priority"), "P1");
    await user.click(within(form).getByLabelText("mobile"));
    await user.click(within(form).getByLabelText("verified"));
    await user.click(save);
    expect(await within(form).findByRole("button", { name: "Saved ✓" })).toBeInTheDocument();
    expect(body).toMatchObject({ status: "in_progress", priority: "P1", areas: ["maps", "mobile"], verified: true, partlyBuilt: false });
    expect(body).not.toHaveProperty("duplicateOf");
    expect(screen.getAllByText("In progress").length).toBeGreaterThan(0);
  });

  it("closes an item as a duplicate of another item", async () => {
    let body: Record<string, unknown> | null = null;
    server.use(
      http.get(`${API}/admin/tracker/items/12`, () => HttpResponse.json(item())),
      http.put(`${API}/admin/tracker/items/12`, async ({ request }) => {
        body = (await request.json()) as Record<string, unknown>;
        return HttpResponse.json(item({ status: "duplicate", duplicateOf: 7, closedAt: "2026-12-05T12:00:00Z" }));
      }),
    );
    const { user } = renderWithProviders(<TrackerItemPage />, { route: "/admin/tracker/12", path: "/admin/tracker/:number", apex: true });
    const form = await screen.findByRole("form", { name: "Edit the item" });
    await user.selectOptions(within(form).getByLabelText("Status"), "duplicate");
    await user.click(within(form).getByRole("button", { name: "Save" }));
    expect(within(form).getByText("Enter the number of the item that this item duplicates.")).toBeInTheDocument();
    await user.type(within(form).getByLabelText(/^A duplicate of item/), "#7");
    await user.click(within(form).getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("link", { name: "item 7" })).toHaveAttribute("href", "/admin/tracker/7");
    expect(body).toMatchObject({ status: "duplicate", duplicateOf: 7 });
  });

  it("adds and removes a link, and shows a refused address", async () => {
    let current = item();
    server.use(
      http.get(`${API}/admin/tracker/items/12`, () => HttpResponse.json(current)),
      http.post(`${API}/admin/tracker/items/12/links`, async ({ request }) => {
        const { url } = (await request.json()) as { url: string };
        if (!url.startsWith("https://github.com/")) {
          return HttpResponse.json({ message: "Enter the address of a pull request or a commit on github.com.", field: "url" }, { status: 400 });
        }
        current = item({ links: [{ id: "l1", kind: "pull_request", url, createdAt: "2026-12-05T12:00:00Z" }] });
        return HttpResponse.json(current);
      }),
      http.delete(`${API}/admin/tracker/items/12/links/l1`, () => {
        current = item();
        return HttpResponse.json(current);
      }),
    );
    const { user } = renderWithProviders(<TrackerItemPage />, { route: "/admin/tracker/12", path: "/admin/tracker/:number", apex: true });
    const links = await screen.findByRole("region", { name: "Links" });
    expect(within(links).getByText("No links yet.")).toBeInTheDocument();
    const add = within(links).getByRole("form", { name: "Add a link" });
    await user.type(within(add).getByLabelText(/^Address on github.com/), "https://example.com/pull/1");
    await user.click(within(add).getByRole("button", { name: "Add the link" }));
    expect(await within(add).findByText("Enter the address of a pull request or a commit on github.com.")).toBeInTheDocument();
    await user.clear(within(add).getByLabelText(/^Address on github.com/));
    await user.type(within(add).getByLabelText(/^Address on github.com/), "https://github.com/arelplane/harbormaster/pull/301");
    await user.click(within(add).getByRole("button", { name: "Add the link" }));
    expect(await within(links).findByRole("link", { name: "arelplane/harbormaster/pull/301" })).toHaveAttribute("href", "https://github.com/arelplane/harbormaster/pull/301");
    expect(within(links).getByText("Pull request")).toBeInTheDocument();
    await user.click(within(links).getByRole("button", { name: /Remove/ }));
    expect(await within(links).findByText("No links yet.")).toBeInTheDocument();
    // The link form is not inside the item form (convention #19).
    expect(document.querySelectorAll("form form")).toHaveLength(0);
  });

  it("says when the item does not exist", async () => {
    server.use(http.get(`${API}/admin/tracker/items/99`, () => new HttpResponse(null, { status: 404 })));
    renderWithProviders(<TrackerItemPage />, { route: "/admin/tracker/99", path: "/admin/tracker/:number", apex: true });
    expect(await screen.findByRole("heading", { name: "Item not found" })).toBeInTheDocument();
    expect(screen.getByText("There is no tracker item 99.")).toBeInTheDocument();
  });
});
