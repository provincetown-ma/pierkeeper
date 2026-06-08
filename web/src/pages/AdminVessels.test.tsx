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
      route: "/admin/vessels",
      path: "/admin/vessels",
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
});
