import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import { Route, Routes } from "react-router";
import { renderWithProviders, screen, within, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";
import { AppLayout } from "../nav/AppLayout";
import AdminInventoryRecords from "./AdminInventoryRecords";
const ROOT = "00000000-0000-0000-0000-0000000000a1";
const OTHER = "00000000-0000-0000-0000-0000000000a2";
const node = (id: string, parentId: string | null, kind: string, name: string, extra = {}) => ({
  id, parentId, kind, name, rootId: ROOT, position: 0, active: true, sharesLocation: false, traits: {}, code: "", slug: "",
  openCount: 0, totalCount: 0, ...extra,
});
const root = node(ROOT, null, "group", "Town Beach", { slug: "town-beach" });
const tree = { root, nodes: [root,
  node("rack", ROOT, "group", "Rack 1"),
  node("deep", "rack", "group", "Top shelf", { active: false }),
  node("unit1", "rack", "unit", "Slot 1", { code: "A-01", status: "open" }),
  node("unit2", "deep", "unit", "Slot 2", { status: "taken", holder: { permitId: "permit1", name: "Jane Smith", permitNumber: "K-007", periodEnd: "2027-09-30" } }),
  node("foreign", null, "unit", "Another tree item", { rootId: OTHER }),
], traitDefs: [], linkedTypes: [] };
function render() {
  return renderWithProviders(<Routes><Route element={<AppLayout />}>
    <Route path="/admin/inventory-records/:rootId" element={<AdminInventoryRecords />} />
    <Route path="/admin/inventory/:slug" element={<h1>Tree editor</h1>} />
    <Route path="/admin/permits/:id" element={<h1>Permit record</h1>} />
  </Route></Routes>, { route: `/admin/inventory-records/${ROOT}` });
}
describe("inventory record directory", () => {
  it("lists nested items, retired ancestry, holder details, search and its own active menu link", async () => {
    const reads: string[] = [];
    server.use(
      http.get("*/api/v1/admin/inventory", () => HttpResponse.json([root, { ...root, id: OTHER, name: "Dock" }])),
      http.get("*/api/v1/admin/inventory/:rootId", ({ params }) => { reads.push(String(params.rootId)); return HttpResponse.json(tree); }),
    );
    const { user } = render();
    expect(await screen.findByRole("heading", { name: "Town Beach" })).toBeInTheDocument();
    await waitFor(() => expect(document.title).toContain("Town Beach"));
    expect(reads).toEqual([ROOT]);
    expect(screen.getByText("2 items")).toBeInTheDocument();
    expect(screen.getByText("Town Beach › Rack 1 › A-01")).toBeInTheDocument();
    expect(screen.getByText("Town Beach › Rack 1 › Top shelf › Slot 2")).toBeInTheDocument();
    expect(screen.getByText("Retired")).toBeInTheDocument();
    expect(screen.getByText(/Ends Sep 30, 2027/)).toBeInTheDocument();
    expect(screen.queryByText("Another tree item")).toBeNull();
    const menu = screen.getByRole("complementary", { name: "Admin pages" });
    expect(await within(menu).findByRole("link", { name: "Town Beach" })).toHaveAttribute("aria-current", "page");
    expect(within(menu).getByRole("link", { name: "Dock" })).not.toHaveAttribute("aria-current");
    expect(within(menu).getByRole("link", { name: "Manage Inventory" })).not.toHaveAttribute("aria-current");
    await user.type(screen.getByRole("searchbox", { name: "Search items" }), "Jane");
    expect(screen.queryByRole("link", { name: "A-01" })).toBeNull();
    expect(screen.getByRole("link", { name: "Jane Smith · K-007" })).toHaveAttribute("href", "/admin/permits/permit1");
    await user.clear(screen.getByRole("searchbox")); await user.type(screen.getByRole("searchbox"), "missing");
    expect(screen.getByText("No items match your search.")).toBeInTheDocument();
    await user.clear(screen.getByRole("searchbox"));
    await user.click(screen.getByRole("link", { name: "A-01" }));
    expect(await screen.findByRole("heading", { name: "Tree editor" })).toBeInTheDocument();
  });

  it("shows an empty directory with a link to management", async () => {
    server.use(http.get("*/api/v1/admin/inventory/:rootId", () => HttpResponse.json({ ...tree, root: { ...root, active: false }, nodes: [root] })));
    render(); expect(await screen.findByText("No items in this tree yet.")).toBeInTheDocument();
    expect(screen.getByText("0 items · Retired inventory")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Manage this inventory" })).toHaveAttribute("href", "/admin/inventory/town-beach");
  });

  it("handles unavailable trees without showing another municipality's records", async () => {
    server.use(http.get("*/api/v1/admin/inventory/:rootId", () => new HttpResponse(null, { status: 404 })));
    render(); expect(await screen.findByText("This inventory tree is not available in this municipality.")).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("retries a failed read", async () => {
    let reads = 0;
    server.use(http.get("*/api/v1/admin/inventory/:rootId", () => ++reads === 1 ? new HttpResponse(null, { status: 500 }) : HttpResponse.json(tree)));
    const { user } = render();
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("link", { name: "A-01" })).toBeInTheDocument();
    expect(reads).toBe(2);
  });
});
