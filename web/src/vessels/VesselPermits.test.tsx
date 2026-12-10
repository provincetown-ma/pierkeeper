import { beforeEach, expect, it, vi } from "vitest";
import { http, HttpResponse } from "msw";
import type { components } from "@harbor/core";
import { renderWithProviders, screen, within, waitFor } from "../test/renderWithProviders";
import { defaultMe, server } from "../test/server";
import { mapMock } from "../test/maplibreMock";
import VesselPage from "./VesselPage";

vi.mock("maplibre-gl", async () => (await import("../test/maplibreMock")).maplibreModule);
type Record = components["schemas"]["VesselPermitRecord"];
const location = { kind: "mooring", label: "M-114", point: '{"type":"Point","coordinates":[-70.18,42.05]}' };
const record = (key: string, overrides: Partial<Record["record"]> = {}): Record => ({
  key, createdAt: "2026-10-26T12:00:00Z", paymentState: "paid",
  record: { phase: "granted", permitTypeName: "Mooring permit", permitNumber: key.toUpperCase(), status: "active",
    fieldValues: {}, charges: [], balanceCents: 0, periodStart: "2020-01-01", periodEnd: "2099-12-31", location, ...overrides },
});

beforeEach(() => {
  mapMock.reset();
  server.use(
    http.get("*/api/v1/auth/me", () => HttpResponse.json({ ...defaultMe, permissions: ["sales.record"] })),
    http.get("*/api/v1/admin/vessels/v1", () => HttpResponse.json({
      id: "v1", userId: "ident-1", ownerMemberId: "m1", ownerName: "Jane", ownerEmail: "jane@example.test",
      vesselTypeId: "vt", typeName: "Sailboat", name: "Sea Breeze", lengthFt: 24, commercial: false, fieldValues: {},
    })),
    http.get("*/api/v1/admin/vessels/v1/photos", () => HttpResponse.json([])),
    http.get("*/api/v1/map", () => HttpResponse.json({ settings: {}, moorings: { type: "FeatureCollection", features: [] } })),
  );
});

function renderPage() { return renderWithProviders(<VesselPage mode="admin" />, { route: "/console/vessels/v1", path: "/console/vessels/:id" }); }

it("summarizes several permits and distinct locations without choosing one arbitrarily", async () => {
  server.use(http.get("*/api/v1/admin/vessels/v1/records", () => HttpResponse.json([
    record("p1"), record("p2", { location: { ...location, label: "M-115", point: '{"type":"Point","coordinates":[-70.19,42.06]}' } }),
    { ...record("a3", { phase: "application", status: "withdrawn", reference: "2026-0003", permitNumber: undefined, location: undefined }), paymentState: "unbilled" },
  ])));
  renderPage();
  expect(await screen.findByText("2 active permits")).toBeInTheDocument();
  expect(screen.getByText("2 permitted locations")).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Open map →" })).toBeNull();
  const permits = screen.getByRole("region", { name: "Permits & waitlists" });
  expect(within(permits).getByRole("link", { name: "Open Mooring permit 2026-0003" })).toHaveAttribute("href", "/console/permits/a3");
  expect(within(permits).getByText("Not billed")).toBeInTheDocument();
  expect(within(permits).getByRole("link", { name: "M-114" })).toHaveAttribute("href", "/?lng=-70.18&lat=42.05");
  expect(within(permits).getByRole("link", { name: "+ Issue a permit" })).toHaveAttribute("href", "/console/issue?customer=m1&vessel=v1");
  expect(within(permits).getByRole("link", { name: "+ Issue a permit" })).toHaveClass("bg-tideline-magenta");
});

it("deduplicates a shared permitted location and previews its actual coordinates", async () => {
  server.use(http.get("*/api/v1/admin/vessels/v1/records", () => HttpResponse.json([record("p1"), record("p2")])));
  renderPage();
  expect(await screen.findByRole("link", { name: "Open map →" })).toHaveAttribute("href", "/?lng=-70.18&lat=42.05");
  expect(screen.queryByText("2 permitted locations")).toBeNull();
  await waitFor(() => expect(mapMock.maps.some((map) => JSON.stringify(map.options.center) === JSON.stringify([-70.18, 42.05]))).toBe(true));
});

it("shows failed permit reads as unavailable and retries without inventing an empty history", async () => {
  let reads = 0;
  server.use(http.get("*/api/v1/admin/vessels/v1/records", () => ++reads === 1
    ? HttpResponse.json({ message: "Unavailable" }, { status: 503 }) : HttpResponse.json([])));
  const { user } = renderPage();
  expect(await screen.findByText("Permit details unavailable")).toBeInTheDocument();
  expect(screen.queryByText("No active permits")).toBeNull();
  await user.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("No active permits")).toBeInTheDocument();
});
