import { describe, it, expect, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import { api } from "./csrf";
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
