import { describe, it, expect, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import { api, apiFor } from "./csrf";
import { syncContextFromLocation } from "../tenant/context";
import { server } from "../test/server";

// A saved inventory change tells the admin menu to load the trees again (nav/AdminNav.tsx).
// The shared client dispatches "inventory-updated" after a successful write to the inventory
// API of the town. The client base carries the town, so the check reads the full path.
const TOWN = `${window.location.origin}/provincetown/api/v1`;

describe("the shared client and the inventory menu", () => {
  let events = 0;
  const onUpdate = () => { events++; };
  afterEach(() => {
    window.removeEventListener("inventory-updated", onUpdate);
    events = 0;
  });

  it("dispatches inventory-updated after a successful inventory write in the town", async () => {
    let posted = false;
    server.use(
      http.post(`${TOWN}/admin/inventory`, () => {
        posted = true;
        return HttpResponse.json({ id: "00000000-0000-0000-0000-000000000001", name: "Kayak racks", slug: "kayak-racks" });
      }),
    );
    window.addEventListener("inventory-updated", onUpdate);
    const { response } = await api.POST("/admin/inventory", { body: { name: "Kayak racks" } });
    expect(response.status).toBe(200);
    expect(posted).toBe(true);
    expect(events).toBe(1);
  });

  it("dispatches nothing after a refused write or a read", async () => {
    server.use(
      http.post(`${TOWN}/admin/inventory`, () => HttpResponse.json({ message: "Name the tree.", field: "name" }, { status: 400 })),
      http.get(`${TOWN}/admin/inventory`, () => HttpResponse.json([])),
    );
    window.addEventListener("inventory-updated", onUpdate);
    await api.POST("/admin/inventory", { body: { name: "" } });
    await api.GET("/admin/inventory");
    expect(events).toBe(0);
  });
});

// The shared client follows the context at each call (tenant/context.ts). setup.ts puts the
// start path back after each test.
describe("the shared client after a change of context", () => {
  it("sends each request to the API of the current town, with the CSRF token", async () => {
    const seen: { path: string; csrf: string | null }[] = [];
    const record = ({ request }: { request: Request }) => {
      seen.push({ path: new URL(request.url).pathname, csrf: request.headers.get("X-CSRF-Token") });
      return HttpResponse.json({ ok: true });
    };
    server.use(
      http.get("*/gloucester/api/v1/auth/csrf", () => HttpResponse.json({ token: "test-csrf" })),
      http.get("*/gloucester/api/v1/tenant", record),
      http.post("*/gloucester/api/v1/admin/inventory", record),
      http.get(`${TOWN}/tenant`, record),
    );
    let events = 0;
    const onUpdate = () => { events++; };
    window.addEventListener("inventory-updated", onUpdate);
    window.history.pushState(null, "", "/gloucester/apply");
    syncContextFromLocation();
    await api.GET("/tenant");
    await api.POST("/admin/inventory", { body: { name: "Kayak racks" } });
    window.removeEventListener("inventory-updated", onUpdate);
    // The inventory check reads the town at call time too.
    expect(events).toBe(1);
    // apiFor without a valid town is the client of the current context, as before.
    await apiFor(null).GET("/tenant");
    window.history.pushState(null, "", "/provincetown/");
    syncContextFromLocation();
    await api.GET("/tenant");
    expect(seen).toEqual([
      { path: "/gloucester/api/v1/tenant", csrf: null },
      { path: "/gloucester/api/v1/admin/inventory", csrf: "test-csrf" },
      { path: "/gloucester/api/v1/tenant", csrf: null },
      { path: "/provincetown/api/v1/tenant", csrf: null },
    ]);
  });
});
