import { describe, it, expect, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import type { InventoryNode, components } from "@harbor/core";
import InventoryPage from "./InventoryPage";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server, loggedOutMeHandler } from "../test/server";

type PublicInventory = components["schemas"]["PublicInventory"];

function node(p: Partial<InventoryNode> & { id: string }): InventoryNode {
  return { parentId: "lot", rootId: "lot", kind: "unit", name: p.id, code: "", slug: "", position: 0, active: true, traits: {}, openCount: 0, totalCount: 0, sharesLocation: false, capacity: 1, unlimited: false, heldCount: 0, ...p };
}

// Ryder St. lot → North row (P1 open, P2 taken) and South row (P3 open). Residents may park in
// both rows; non-residents only in the South row.
function lot(): PublicInventory {
  return {
    root: { id: "lot", name: "Ryder St. lot", slug: "ryder-st-lot" },
    traitDefs: [],
    nodes: [
      node({ id: "lot", parentId: null, kind: "group", name: "Ryder St. lot", slug: "ryder-st-lot", openCount: 2, totalCount: 3 }),
      node({ id: "north", parentId: "lot", kind: "group", name: "North row", position: 0, openCount: 1, totalCount: 2 }),
      node({ id: "south", parentId: "lot", kind: "group", name: "South row", position: 1, openCount: 1, totalCount: 1 }),
      node({ id: "p1", parentId: "north", name: "P1", status: "open" }),
      node({ id: "p2", parentId: "north", name: "P2", position: 1, status: "taken" }),
      node({ id: "p3", parentId: "south", name: "P3", status: "open" }),
    ],
    permitTypes: [
      { id: "t-res", name: "Resident", slug: "resident-parking", nodeIds: ["lot"] },
      { id: "t-non", name: "Non-resident", slug: "non-resident-parking", nodeIds: ["south"] },
    ],
  };
}

let asked: string[] = [];
beforeEach(() => {
  asked = [];
  server.use(
    loggedOutMeHandler,
    // /map fails, so the page shows no MapLibre map (jsdom cannot draw one).
    http.get("*/api/v1/map", () => new HttpResponse(null, { status: 500 })),
    http.get("*/api/v1/inventory/by-slug/:slug", ({ params }) => {
      asked.push(String(params.slug));
      return params.slug === "ryder-st-lot" ? HttpResponse.json(lot()) : HttpResponse.json({ message: "not found" }, { status: 404 });
    }),
  );
});

function renderPage(slug: string) {
  return renderWithProviders(<InventoryPage />, { path: "/inventory/:slug", route: `/inventory/${slug}` });
}

describe("InventoryPage (the public page of one tree)", () => {
  it("shows the tree with its open counts and sets the title to its name", async () => {
    renderPage("ryder-st-lot");
    expect(await screen.findByRole("heading", { name: "Ryder St. lot" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /North row · 1 of 2 open/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /South row · 1 of 1 open/ })).toBeInTheDocument();
    expect(asked).toEqual(["ryder-st-lot"]);
    await waitFor(() => expect(document.title.startsWith("Ryder St. lot")).toBe(true));
  });

  it("links an open place sold by one type to its apply form, and a taken place to nothing", async () => {
    const { user } = renderPage("ryder-st-lot");
    await user.click(await screen.findByRole("button", { name: /North row/ }));
    const rows = screen.getAllByRole("listitem");
    const p1 = rows.find((r) => within(r).queryByText("P1"))!;
    const p2 = rows.find((r) => within(r).queryByText("P2"))!;
    expect(within(p1).getByRole("link", { name: "Apply for this" })).toHaveAttribute("href", "/apply/resident-parking?unit=p1");
    expect(within(p1).getAllByRole("link")).toHaveLength(1);
    expect(within(p2).queryByRole("link")).not.toBeInTheDocument();
  });

  it("has one Apply button per type when two types sell a place", async () => {
    const { user } = renderPage("ryder-st-lot");
    await user.click(await screen.findByRole("button", { name: /South row/ }));
    const p3 = screen.getAllByRole("listitem").find((r) => within(r).queryByText("P3"))!;
    expect(within(p3).getByRole("link", { name: "Apply · Resident" })).toHaveAttribute("href", "/apply/resident-parking?unit=p3");
    expect(within(p3).getByRole("link", { name: "Apply · Non-resident" })).toHaveAttribute("href", "/apply/non-resident-parking?unit=p3");
    expect(within(p3).queryByRole("link", { name: "Apply for this" })).not.toBeInTheDocument();
  });

  it("says so when no tree has the slug, with a link to what's available", async () => {
    renderPage("nowhere");
    expect(await screen.findByText(/We could not find these places/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See what's available" })).toHaveAttribute("href", "/available");
    expect(document.title.startsWith("Places")).toBe(true);
  });
});
