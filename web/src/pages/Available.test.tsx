import { describe, it, expect, beforeEach } from "vitest";
import { http, HttpResponse } from "msw";
import type { AvailableInventory, InventoryNode } from "@harbor/core";
import Available from "./Available";
import { renderWithProviders, screen, waitFor, within } from "../test/renderWithProviders";
import { server, loggedOutMeHandler } from "../test/server";

function node(p: Partial<InventoryNode> & { id: string }): InventoryNode {
  return { parentId: null, rootId: "beach", kind: "unit", name: p.id, code: "", slug: "", position: 0, active: true, traits: {}, openCount: 0, totalCount: 0, sharesLocation: false, capacity: 1, unlimited: false, heldCount: 0, ...p };
}

// Town Beach → Rack 1 (4 slots, one taken) and Rack 2 (1 slot). Level is a select trait.
const kayak: AvailableInventory = {
  permitTypeId: "t-kayak",
  permitTypeName: "Kayak rack",
  slug: "kayak-rack",
  traitDefs: [{ rootId: "beach", key: "level", label: "Level", fieldType: "select", options: ["ground", "top"], position: 0 }],
  nodes: [
    node({ id: "beach", kind: "group", name: "Town Beach", slug: "town-beach", openCount: 4, totalCount: 5 }),
    node({ id: "r1", parentId: "beach", kind: "group", name: "Rack 1", position: 0, openCount: 3, totalCount: 4 }),
    node({ id: "r2", parentId: "beach", kind: "group", name: "Rack 2", position: 1, openCount: 1, totalCount: 1 }),
    node({ id: "s1", parentId: "r1", name: "Slot 1", position: 0, status: "open", traits: { level: "ground" } }),
    node({ id: "s2", parentId: "r1", name: "Slot 2", position: 1, status: "taken", traits: { level: "ground" },
      // The public read never sends a holder; the page must not show one even if it did.
      holder: { permitId: "p1", permitNumber: "K-1", name: "Pat Holder", periodEnd: null } }),
    node({ id: "s3", parentId: "r1", name: "Slot 3", position: 2, status: "open", traits: { level: "top" } }),
    node({ id: "s4", parentId: "r1", name: "Slot 4", position: 3, status: "open", traits: { level: "top" } }),
    node({ id: "s5", parentId: "r2", name: "Slot 5", status: "open", traits: { level: "ground" } }),
  ],
};
const dinghy: AvailableInventory = {
  permitTypeId: "t-dinghy", permitTypeName: "Dinghy dock", slug: "dinghy", traitDefs: [],
  nodes: [node({ id: "dock", rootId: "dock", kind: "group", name: "Main dock", slug: "main-dock" })],
};

beforeEach(() => {
  server.use(
    // /map fails, so the page shows no MapLibre map (jsdom cannot draw one).
    http.get("*/api/v1/map", () => new HttpResponse(null, { status: 500 })),
    http.get("*/api/v1/inventory/available", () => HttpResponse.json([kayak, dinghy])),
  );
});

describe("What's available", () => {
  it("lists permit types and the open count of each group, and sets the title", async () => {
    server.use(loggedOutMeHandler);
    renderWithProviders(<Available />);
    expect(await screen.findByRole("heading", { name: "What's available" })).toBeInTheDocument();
    expect(await screen.findByRole("radio", { name: "Kayak rack" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "Dinghy dock" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Rack 1 · 3 of 4 open/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Rack 2 · 1 of 1 open/ })).toBeInTheDocument();
    await waitFor(() => expect(document.title.startsWith("What's available")).toBe(true));
  });

  it("drills into a group, shows units with traits and status, and links open units to apply", async () => {
    const { user } = renderWithProviders(<Available />);
    await user.click(await screen.findByRole("button", { name: /Rack 1 · 3 of 4 open/ }));
    expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent("Town Beach › Rack 1");

    const rows = screen.getAllByRole("listitem");
    const slot1 = rows.find((r) => within(r).queryByText("Slot 1"))!;
    const slot2 = rows.find((r) => within(r).queryByText("Slot 2"))!;
    expect(within(slot1).getByText("Level: ground")).toBeInTheDocument();
    expect(within(slot1).getByText("Open")).toBeInTheDocument();
    expect(within(slot1).getByRole("link", { name: "Apply for this" })).toHaveAttribute("href", "/apply/kayak-rack?unit=s1");
    expect(within(slot2).getByText("Taken")).toBeInTheDocument();
    expect(within(slot2).queryByRole("link")).not.toBeInTheDocument();

    // Back up through the breadcrumb.
    await user.click(screen.getByRole("button", { name: "Town Beach" }));
    expect(await screen.findByRole("button", { name: /Rack 2/ })).toBeInTheDocument();
  });

  it("narrows the counts and the units with a trait filter", async () => {
    const { user } = renderWithProviders(<Available />);
    await screen.findByRole("button", { name: /Rack 1 · 3 of 4 open/ });
    await user.selectOptions(screen.getByRole("combobox", { name: "Level" }), "ground");
    expect(screen.getByRole("button", { name: /Rack 1 · 1 of 2 open/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Rack 1/ }));
    expect(screen.getByText("Slot 1")).toBeInTheDocument();
    expect(screen.queryByText("Slot 3")).not.toBeInTheDocument();
  });

  it("switches permit type and never shows a holder", async () => {
    const { user } = renderWithProviders(<Available />);
    await user.click(await screen.findByRole("button", { name: /Rack 1/ }));
    expect(screen.getByText("Slot 2")).toBeInTheDocument();
    expect(screen.queryByText(/Pat Holder/)).not.toBeInTheDocument();
    await user.click(await screen.findByRole("radio", { name: "Dinghy dock" }));
    await waitFor(() => expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent("Main dock"));
    expect(screen.queryByText(/Held by/)).not.toBeInTheDocument();
  });

  it("links each tree of the chosen type to its own page", async () => {
    const { user } = renderWithProviders(<Available />);
    const nav = await screen.findByRole("navigation", { name: "Places pages" });
    expect(within(nav).getByRole("link", { name: "Town Beach" })).toHaveAttribute("href", "/inventory/town-beach");
    await user.click(screen.getByRole("radio", { name: "Dinghy dock" }));
    expect(within(screen.getByRole("navigation", { name: "Places pages" })).getByRole("link", { name: "Main dock" })).toHaveAttribute(
      "href",
      "/inventory/main-dock",
    );
  });

  it("says so when there is nothing to show", async () => {
    server.use(http.get("*/api/v1/inventory/available", () => HttpResponse.json([])));
    renderWithProviders(<Available />);
    expect(await screen.findByText("Nothing to show yet.")).toBeInTheDocument();
  });
});
