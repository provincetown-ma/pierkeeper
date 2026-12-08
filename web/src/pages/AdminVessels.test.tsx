import { describe, it, expect } from "vitest";
import { http, HttpResponse } from "msw";
import AdminVessels from "./AdminVessels";
import { renderWithProviders, screen, waitFor } from "../test/renderWithProviders";
import { server } from "../test/server";

// Two AdminVessel rows: a commercial powerboat owned by jane, a kayak owned by sam.
const aPowerboat = {
  id: "v1",
  userId: "u1",
  ownerEmail: "jane@x.test",
  ownerName: null,
  vesselTypeId: "t1",
  typeName: "Powerboat",
  name: "Sea Breeze",
  lengthFt: 24,
  commercial: true,
  fieldValues: { registration_number: "MA123" },
};

const aKayak = {
  id: "v2",
  userId: "u2",
  ownerEmail: "sam@x.test",
  ownerName: null,
  vesselTypeId: "t2",
  typeName: "Kayak",
  name: "Little Otter",
  lengthFt: 10,
  commercial: false,
  fieldValues: {},
};

describe("AdminVessels", () => {
  it("lists every vessel with its owner, type, and a commercial indicator", async () => {
    server.use(
      http.get("*/api/v1/admin/vessels", () => HttpResponse.json([aPowerboat, aKayak])),
    );

    renderWithProviders(<AdminVessels />, {
      route: "/console/vessels",
      path: "/console/vessels",
    });

    // Loading clears → both owner emails render.
    expect(await screen.findByText("jane@x.test")).toBeInTheDocument();
    expect(screen.getByText("sam@x.test")).toBeInTheDocument();

    // Both type names render.
    expect(screen.getByText("Powerboat")).toBeInTheDocument();
    expect(screen.getByText("Kayak")).toBeInTheDocument();

    // The powerboat row carries a commercial indicator.
    await waitFor(() => {
      expect(screen.getByText(/commercial/i)).toBeInTheDocument();
    });
  });

  it("links each row to the admin vessel page, searches, and badges a removed vessel", async () => {
    const removed = { ...aKayak, id: "v3", name: "Gone Fishing", ownerEmail: "pat@x.test", removedAt: "2026-10-10T15:00:00Z", heroPhotoId: "p7" };
    server.use(http.get("*/api/v1/admin/vessels", () => HttpResponse.json([aPowerboat, aKayak, removed])));

    const { user } = renderWithProviders(<AdminVessels />, { route: "/console/vessels", path: "/console/vessels" });

    expect(await screen.findByRole("link", { name: /Sea Breeze/ })).toHaveAttribute("href", "/console/vessels/v1");
    const goneRow = screen.getByRole("link", { name: /Gone Fishing/ });
    expect(goneRow).toHaveAttribute("href", "/console/vessels/v3");
    expect(goneRow).toHaveTextContent("Removed");
    expect(screen.getByRole("img", { name: "Photo of Gone Fishing" }).getAttribute("src")).toContain(
      "/api/v1/admin/vessels/v3/photos/p7/image?size=thumb",
    );
    expect(screen.getByRole("img", { name: "No photo of Sea Breeze" })).toBeInTheDocument();

    await user.type(screen.getByRole("searchbox", { name: /Search by boat/ }), "otter");
    expect(screen.getByRole("link", { name: /Little Otter/ })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Sea Breeze/ })).not.toBeInTheDocument();

    await user.clear(screen.getByRole("searchbox", { name: /Search by boat/ }));
    await user.type(screen.getByRole("searchbox", { name: /Search by boat/ }), "trawler");
    expect(screen.getByText("No vessels match.")).toBeInTheDocument();
  });
});
