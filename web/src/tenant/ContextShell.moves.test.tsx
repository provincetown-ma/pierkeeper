import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";

// MapLibre cannot run in jsdom (convention #17): the shared fake records what the map drew.
vi.mock("maplibre-gl", async () => (await import("../test/maplibreMock")).maplibreModule);
// The console's town page shows a location picker. MapLibre cannot start it under jsdom.
vi.mock("../map/LocationPicker", () => ({
  DEFAULT_LOCATION: { centerLng: -70.5, centerLat: 42.3, zoom: 8 },
  LocationPicker: () => <div data-testid="location-picker" />,
}));

import App from "../App";
import { ContextShell } from "./ContextShell";
import { ContextLink } from "./ContextLink";
import { canonicalHref, currentSlug, syncContextFromLocation } from "./context";
import { goNext } from "../auth/safeNext";
import { mapMock } from "../test/maplibreMock";
import { server, defaultMe, defaultTenant } from "../test/server";
import { appHost } from "../lib/appBase";
import { resetRegionCache } from "../map/useRegionTowns";

// Each cross-context move of the app, through the real ContextShell and the real App: the root
// map, the list of municipalities, the console, the sign-in doors and the sign-in page. Each
// move must change the context without a document load (no location.assign or replace).
// Runs in the "root" Vitest project: jsdom starts at /. A test that starts in a town moves the
// address first. setup.ts puts the start path back after each test.
const ORIGIN = window.location.origin;
const ROOT = `${ORIGIN}/api/v1`;
const TOWN = `${ORIGIN}/provincetown/api/v1`;

const townMe = { ...defaultMe, role: "user" };
const rootMe = { ...defaultMe, role: "" };
const memberships = {
  identity: { displayName: "Sam Boater", email: "sam@x.test" },
  isPlatformAdmin: false,
  municipalities: [{ tenantId: "00000000-0000-0000-0000-00000000000a", slug: "provincetown", name: "Provincetown Harbor", role: "user", hasActivity: true }],
};
const towns = {
  type: "FeatureCollection",
  features: [
    { type: "Feature", id: "2500155500", geometry: { type: "Point", coordinates: [-70.2, 42.05] }, properties: { geoid: "2500155500", name: "Provincetown", state: "MA", slug: "provincetown", municipality: "Provincetown Harbor", color: "#0369a1" } },
  ],
};

// jsdom's location.assign and location.replace cannot be spied on. This proxy keeps the real
// location (so the router reads the real path) and records assign and replace.
let realLocation: Location | null = null;
function spyLocation() {
  const real = window.location;
  realLocation = real;
  const assign = vi.fn();
  const replace = vi.fn();
  const proxy = new Proxy(real, {
    get(target, prop) {
      if (prop === "assign") return assign;
      if (prop === "replace") return replace;
      const v = Reflect.get(target, prop, target);
      return typeof v === "function" ? v.bind(target) : v;
    },
  });
  Object.defineProperty(window, "location", { value: proxy, writable: true, configurable: true });
  return { assign, replace };
}

// start puts the address at `url`, reads the context from it, and renders the app in the shell,
// as main.tsx does. It returns the spies on a document load.
function start(url: string) {
  window.history.replaceState(null, "", url);
  syncContextFromLocation();
  const spies = spyLocation();
  render(
    <ContextShell>
      <App />
    </ContextShell>,
  );
  return { ...spies, user: userEvent.setup() };
}

// inTown waits until the town's harbor page shows (its <h1> is the town's name).
async function inTown() {
  expect(await screen.findByRole("heading", { level: 1, name: defaultTenant.name })).toBeInTheDocument();
  expect(currentSlug()).toBe("provincetown");
}

let rootSignedIn = true;

beforeEach(() => {
  rootSignedIn = true;
  resetRegionCache();
  mapMock.reset();
  localStorage.clear();
  server.use(
    http.get(`${ROOT}/auth/me`, () => (rootSignedIn ? HttpResponse.json(rootMe) : new HttpResponse(null, { status: 401 }))),
    http.get(`${ROOT}/auth/memberships`, () => HttpResponse.json(memberships)),
    http.get(`${ROOT}/towns`, () => HttpResponse.json(towns)),
    http.get(`${TOWN}/tenant`, () => HttpResponse.json(defaultTenant)),
    http.get(`${TOWN}/auth/me`, () => (rootSignedIn ? HttpResponse.json(townMe) : new HttpResponse(null, { status: 401 }))),
    http.get(`${TOWN}/auth/memberships`, () => HttpResponse.json(memberships)),
    http.get(`${TOWN}/auth/csrf`, () => HttpResponse.json({ token: "test-csrf" })),
    http.get(`${TOWN}/map`, () => new HttpResponse(null, { status: 404 })),
    http.get(`${TOWN}/inventory/available`, () => HttpResponse.json([])),
    http.get(`${TOWN}/me/action-items`, () => HttpResponse.json({ items: [], count: 0 })),
    http.get(`${TOWN}/me/inbox/count`, () => HttpResponse.json({ unread: 0, capped: false })),
    http.get(`${TOWN}/me/account`, () => HttpResponse.json({ balanceCents: 0, overdueCents: 0, currency: "usd" })),
    http.get(`${TOWN}/applications/mine`, () => HttpResponse.json([])),
    http.get(`${TOWN}/permits/mine`, () => HttpResponse.json([])),
    http.get(`${TOWN}/charges/mine`, () => HttpResponse.json([])),
  );
});

afterEach(() => {
  if (realLocation) {
    Object.defineProperty(window, "location", { value: realLocation, writable: true, configurable: true });
    realLocation = null;
  }
});

describe("cross-context moves without a document load", () => {
  it("redirects /towns to the root chart without a document load, and returns to / from the top-bar brand link", async () => {
    const { assign, replace, user } = start("/towns");
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    await waitFor(() => expect(mapMock.last().getSource("towns")?.data).toEqual(towns));
    expect(currentSlug()).toBeNull();
    expect(assign).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();

    const map = mapMock.last();
    map.queryRenderedFeatures = (() => [{ layer: { id: "towns-fill" }, properties: towns.features[0].properties }]) as never;
    act(() => map.fire("click", { point: { x: 0, y: 0 }, lngLat: { lng: -70.2, lat: 42.05 } }));
    await user.click(await screen.findByRole("button", { name: "Show the moorings" }));
    await inTown();
    expect(window.location.pathname).toBe("/provincetown/");

    const bar = screen.getByRole("navigation", { name: "Main" });
    await user.click(within(bar).getByRole("link", { name: "Provincetown Harbor" }));
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    expect(currentSlug()).toBeNull();
    expect(assign).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it("redirects /<slug>/towns to the root chart without a document load", async () => {
    const { assign, replace } = start("/provincetown/towns");
    await waitFor(() => expect(window.location.pathname).toBe("/"));
    await waitFor(() => expect(mapMock.last().getSource("towns")?.data).toEqual(towns));
    expect(currentSlug()).toBeNull();
    expect(assign).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it("signs in at the root and lands on the page of the town named in next", async () => {
    rootSignedIn = false;
    server.use(
      http.post(`${ROOT}/auth/login`, () => {
        rootSignedIn = true;
        return HttpResponse.json({});
      }),
    );
    const { assign, replace, user } = start("/login?next=%2Fprovincetown%2Fapplications");
    await user.type(await screen.findByLabelText(/email/i), "sam@x.test");
    await user.type(screen.getByLabelText(/password/i), "supersecret12");
    await user.click(screen.getByRole("button", { name: /sign in/i }));
    expect(await screen.findByRole("heading", { name: "My permits & applications" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/provincetown/applications");
    expect(currentSlug()).toBe("provincetown");
    expect(assign).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it("syncs an alias slug in ?next to the canonical slug without a document load", async () => {
    rootSignedIn = false;
    const ALIAS = `${ORIGIN}/ptown/api/v1`;
    server.use(
      http.post(`${ROOT}/auth/login`, () => {
        rootSignedIn = true;
        return HttpResponse.json({});
      }),
      http.get(`${ALIAS}/tenant`, () => HttpResponse.json(defaultTenant)),
      http.get(`${ALIAS}/auth/me`, () => HttpResponse.json(townMe)),
      http.get(`${ALIAS}/me/action-items`, () => HttpResponse.json({ items: [], count: 0 })),
      http.get(`${ALIAS}/me/inbox/count`, () => HttpResponse.json({ unread: 0, capped: false })),
      http.get(`${ALIAS}/me/account`, () => HttpResponse.json({ balanceCents: 0, overdueCents: 0, currency: "usd" })),
      http.get(`${ALIAS}/applications/mine`, () => HttpResponse.json([])),
      http.get(`${ALIAS}/permits/mine`, () => HttpResponse.json([])),
      http.get(`${ALIAS}/charges/mine`, () => HttpResponse.json([])),
    );
    const { assign, replace, user } = start("/login?next=%2Fptown%2Fapplications%3Fx%3D1");
    await user.type(await screen.findByLabelText(/email/i), "sam@x.test");
    await user.type(screen.getByLabelText(/password/i), "supersecret12");
    await user.click(screen.getByRole("button", { name: /sign in/i }));
    expect(await screen.findByRole("heading", { name: "My permits & applications" })).toBeInTheDocument();
    expect(window.location.pathname + window.location.search).toBe("/provincetown/applications?x=1");
    expect(currentSlug()).toBe("provincetown");
    expect(canonicalHref("/ptown/some/path?x=1")).toBe("/provincetown/some/path?x=1");

    const nav = vi.fn();
    goNext(nav, "/ptown/invoices?y=2");
    expect(nav).toHaveBeenCalledWith("/invoices?y=2", undefined);
    expect(assign).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it("opens a town from the root map", async () => {
    const { assign, replace, user } = start("/");
    await waitFor(() => expect(mapMock.last().getSource("towns")?.data).toEqual(towns));
    const map = mapMock.last();
    map.queryRenderedFeatures = (() => [{ layer: { id: "towns-fill" }, properties: towns.features[0].properties }]) as never;
    act(() => map.fire("click", { point: { x: 0, y: 0 }, lngLat: { lng: -70.2, lat: 42.05 } }));
    await user.click(await screen.findByRole("button", { name: "Show the moorings" }));
    await inTown();
    expect(window.location.pathname).toBe("/provincetown/");
    expect(assign).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  // The root map at zoom 12 on Provincetown draws its harbor (useRegionTowns). A click anywhere
  // in a linked town is the gentle click: it opens that town on the same map, and nothing else.
  const harbor = {
    settings: { defaultZoom: 12, defaultReservedRadiusM: 15, ownershipVisibility: "occupancy_only", centerLng: -70.2, centerLat: 42.05 },
    harbors: { type: "FeatureCollection", features: [] },
    restrictedAreas: null,
    mooringFields: null,
    moorings: { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: [-70.19, 42.05] }, properties: { id: "m-7", label: "A-7", status: "available" } }] },
  };
  async function zoomInOnProvincetown() {
    server.use(http.get(`${TOWN}/map`, () => HttpResponse.json(harbor)));
    const moves = start("/");
    await waitFor(() => expect(mapMock.last().getSource("towns")?.data).toEqual(towns));
    const map = mapMock.last();
    act(() => {
      map.jumpTo({ center: [-70.2, 42.05], zoom: 12 });
      map.fire("moveend", {});
    });
    await waitFor(() => expect(map.getLayer("t:provincetown:moorings-pt")).toBeTruthy());
    return { ...moves, map };
  }

  it("opens the town on the same map when a mooring is clicked on the root map, and moves nothing else", async () => {
    const { assign, replace, map } = await zoomInOnProvincetown();
    const view = { center: map.getCenter(), zoom: map.getZoom() };
    const fitted = map.fitted; // the root map framed the active towns once, when it was made
    map.queryRenderedFeatures = (() => [{ layer: { id: "t:provincetown:moorings-pt" }, properties: { id: "m-7" } }]) as never;
    act(() => map.fire("click", { point: { x: 0, y: 0 }, lngLat: { lng: -70.19, lat: 42.05 } }));
    await inTown();
    // The address is the town home: no ?mooring, no card, no move of the camera, the same map.
    expect(window.location.pathname + window.location.search).toBe("/provincetown/");
    expect(mapMock.maps).toHaveLength(1);
    expect(map.removed).toBe(false);
    expect(map.getCenter()).toEqual(view.center);
    expect(map.getZoom()).toBe(view.zoom);
    expect(map.fitted).toBe(fitted);
    expect(mapMock.popups).toHaveLength(0);
    expect(assign).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
    // A second click on the mooring, now in the current town, opens its card.
    await waitFor(() => expect(map.getLayer("t:provincetown:moorings-pt")).toBeTruthy());
    map.queryRenderedFeatures = (() => [{ layer: { id: "t:provincetown:moorings-pt" }, properties: { id: "m-7", label: "A-7", status: "available" } }]) as never;
    act(() => map.fire("click", { point: { x: 0, y: 0 }, lngLat: { lng: -70.19, lat: 42.05 } }));
    expect(mapMock.popups.some((p) => p.html.includes("A-7"))).toBe(true);
  });

  it("opens the town, not the page of the tree, when an inventory dot is clicked on the root map", async () => {
    const { assign, replace, map } = await zoomInOnProvincetown();
    map.queryRenderedFeatures = (() => [{ layer: { id: "t:provincetown:inventory-groups-pt" }, properties: { id: "g1", treeSlug: "kayak-racks" } }]) as never;
    act(() => map.fire("click", { point: { x: 0, y: 0 }, lngLat: { lng: -70.19, lat: 42.05 } }));
    await inTown();
    expect(window.location.pathname).toBe("/provincetown/");
    expect(currentSlug()).toBe("provincetown");
    expect(mapMock.maps).toHaveLength(1);
    expect(assign).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it("opens a town from its address in the console", async () => {
    server.use(
      http.get(`${ROOT}/auth/me`, () => HttpResponse.json({ ...rootMe, isPlatformAdmin: true })),
      http.get(`${ROOT}/admin/tenants/by-slug/provincetown`, () =>
        HttpResponse.json({ id: "m1", slug: "provincetown", name: "Provincetown Harbor", primaryColor: "#0ea5e9", createdAt: "2026-01-01T00:00:00Z", admins: [] }),
      ),
      http.get(`${ROOT}/admin/authorities/provincetown/research`, () =>
        HttpResponse.json({
          authority: {
            slug: "provincetown",
            name: "Provincetown Harbor",
            active: true,
            primaryColor: "#0ea5e9",
            coastal: true,
            researchStatus: "not_researched",
            needsReviewCount: 0,
          },
          approvedFacts: [],
          proposedFacts: [],
          proposedFields: [],
          approvedFields: [],
          auditLog: [],
          settings: { autoApproveEnabled: false, autoApproveThreshold: 0.9 },
        }),
      ),
    );
    const { assign, replace, user } = start("/console/authorities/provincetown");
    await user.click(await screen.findByRole("link", { name: `${appHost()}/provincetown` }));
    await inTown();
    expect(assign).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it("moves from the town's Sign in door to the root sign-in page with the town in next", async () => {
    rootSignedIn = false;
    const { assign, replace, user } = start("/provincetown/");
    await inTown();
    const door = (await screen.findAllByRole("link", { name: "Sign in" }))[0];
    expect(door).toHaveAttribute("href", "/login?next=%2Fprovincetown%2F");
    await user.click(door);
    expect(await screen.findByLabelText(/password/i)).toBeInTheDocument();
    expect(window.location.pathname + window.location.search).toBe("/login?next=%2Fprovincetown%2F");
    expect(currentSlug()).toBeNull();
    expect(assign).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it("sends a town's sign-in address to the root sign-in and replaces the history entry", async () => {
    rootSignedIn = false;
    const before = window.history.length;
    const { assign, replace } = start("/provincetown/login?next=%2Finvoices%2Finv-9");
    expect(await screen.findByLabelText(/password/i)).toBeInTheDocument();
    expect(window.location.pathname + window.location.search).toBe("/login?next=%2Fprovincetown%2Finvoices%2Finv-9");
    expect(window.history.length).toBe(before);
    expect(assign).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it("opens the root from the page of an unknown town", async () => {
    server.use(http.get(`${ORIGIN}/nowhere/api/v1/tenant`, () => new HttpResponse(null, { status: 404 })));
    const { assign, replace, user } = start("/nowhere/");
    await user.click(await screen.findByRole("link", { name: "Go to the PierKeeper home page" }));
    await waitFor(() => expect(mapMock.last().getSource("towns")?.data).toEqual(towns));
    expect(window.location.pathname).toBe("/");
    expect(currentSlug()).toBeNull();
    expect(assign).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });
});

describe("ContextLink", () => {
  function renderLink(props: Partial<Parameters<typeof ContextLink>[0]> = {}) {
    window.history.replaceState(null, "", "/towns");
    syncContextFromLocation();
    render(
      <ContextShell>
        <ContextLink href="/provincetown/apply" {...props}>
          Apply
        </ContextLink>
      </ContextShell>,
    );
    return screen.getByRole("link", { name: "Apply" });
  }

  // fireEvent returns false when a handler called preventDefault. A modified click keeps the
  // browser's own action (a new tab or a new window), so the app does not move.
  it.each([
    ["Ctrl", { ctrlKey: true }],
    ["Cmd", { metaKey: true }],
    ["Shift", { shiftKey: true }],
    ["Alt", { altKey: true }],
    ["the middle button", { button: 1 }],
  ])("keeps the browser's action for a click with %s", (_name, init) => {
    const link = renderLink();
    expect(fireEvent.click(link, init)).toBe(true);
    expect(window.location.pathname).toBe("/towns");
    expect(currentSlug()).toBeNull();
  });

  it("keeps the browser's action for a link that opens a new tab", () => {
    const link = renderLink({ target: "_blank" });
    expect(fireEvent.click(link)).toBe(true);
    expect(window.location.pathname).toBe("/towns");
  });

  it("moves with a plain click", () => {
    const link = renderLink();
    expect(fireEvent.click(link)).toBe(false);
    expect(window.location.pathname).toBe("/provincetown/apply");
    expect(currentSlug()).toBe("provincetown");
  });

  it("does not move when its own onClick prevents the default", () => {
    const link = renderLink({ onClick: (e) => e.preventDefault() });
    fireEvent.click(link);
    expect(window.location.pathname).toBe("/towns");
  });

  it("clears stale root viewer cache on Return to my account so RequireSuperAdmin renders PlatformPeople", async () => {
    const OPS = "11111111-1111-1111-1111-111111111111";
    const ZERO = "00000000-0000-0000-0000-000000000000";
    let stopped = false;
    const superRootMe = {
      ...defaultMe,
      id: ZERO,
      email: "ops@harbor.app",
      displayName: "Olive Ops",
      realm: "platform" as const,
      role: "",
      isPlatformAdmin: true,
    };
    const impersonatedZeroMe = {
      ...defaultMe,
      id: ZERO,
      email: "guest@x.test",
      displayName: "Gus Guest",
      role: "",
      isPlatformAdmin: false,
      impersonation: {
        impersonatorId: OPS,
        impersonatorName: "Olive Ops",
        targetName: "Gus Guest",
        expiresAt: "2026-12-09T18:00:00Z",
      },
    };
    server.use(
      http.get(`${ROOT}/tenant`, () => HttpResponse.json(null, { status: 404 })),
      http.get(`${ROOT}/towns`, () => HttpResponse.json(towns)),
      http.get(`${ROOT}/auth/me`, () => HttpResponse.json(stopped ? superRootMe : impersonatedZeroMe)),
      http.get(`${ROOT}/auth/csrf`, () => HttpResponse.json({ token: "csrf" })),
      http.get(`${ROOT}/admin/platform/people`, () => HttpResponse.json({ accounts: [], total: 0, page: 1, pageSize: 50 })),
      http.get(`${TOWN}/tenant`, () => HttpResponse.json(defaultTenant)),
      http.get(`${TOWN}/auth/me`, () => HttpResponse.json(stopped ? { ...superRootMe, role: "" } : impersonatedZeroMe)),
      http.get(`${TOWN}/auth/csrf`, () => HttpResponse.json({ token: "csrf" })),
      http.get(`${TOWN}/map`, () => HttpResponse.json({ type: "FeatureCollection", features: [] })),
      http.get(`${TOWN}/me/balance`, () => HttpResponse.json({ owedCents: 0, unbilledCents: 0 })),
      http.get(`${TOWN}/me/inbox/unread`, () => HttpResponse.json({ unread: 0 })),
      http.get(`${TOWN}/applications`, () => HttpResponse.json([])),
      http.post(`${TOWN}/auth/impersonation/stop`, () => {
        stopped = true;
        return HttpResponse.json({ ...superRootMe, role: "" });
      }),
    );

    // 1. Visit root first while impersonating so townCache.viewers.get("") holds impersonatedZeroMe.
    const { assign, replace, user } = start("/");
    const barRoot = await screen.findByRole("region", { name: "Impersonation status" });
    expect(within(barRoot).getByText("You are signed in as Gus Guest")).toBeInTheDocument();

    // 2. Move into a town where target also has no users row (same zero UUID id!).
    act(() => {
      window.history.pushState(null, "", "/provincetown/applications");
      syncContextFromLocation();
    });
    const barTown = await screen.findByRole("region", { name: "Impersonation status" });

    // 3. Click "Return to my account" -> must clear stale root viewer cache & render User Accounts under RequireSuperAdmin.
    await user.click(within(barTown).getByRole("button", { name: "Return to my account" }));
    expect(await screen.findByRole("heading", { name: "User Accounts", level: 1 })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/console/platform/people");
    expect(assign).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });
});
