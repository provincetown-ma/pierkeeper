import { describe, it, expect } from "vitest";
import type { components } from "@harbor/core";
import { filterVessels } from "./filterVessels";

type AdminVessel = components["schemas"]["AdminVessel"];

const seaBreeze: AdminVessel = {
  id: "v1",
  userId: "u1",
  ownerEmail: "jane@x.test",
  ownerName: "Jane Doe",
  vesselTypeId: "t1",
  typeName: "Powerboat",
  name: "Sea Breeze",
  lengthFt: 24,
  commercial: true,
  fieldValues: { registration_number: "MA123" },
};
const otter: AdminVessel = {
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

describe("filterVessels", () => {
  it("returns everything for an empty query", () => {
    expect(filterVessels([seaBreeze, otter], "  ")).toEqual([seaBreeze, otter]);
  });
  it("matches the boat name, the owner and the registration, ignoring case", () => {
    expect(filterVessels([seaBreeze, otter], "OTTER")).toEqual([otter]);
    expect(filterVessels([seaBreeze, otter], "sam@x")).toEqual([otter]);
    expect(filterVessels([seaBreeze, otter], "ma123")).toEqual([seaBreeze]);
    expect(filterVessels([seaBreeze, otter], "jane doe")).toEqual([seaBreeze]);
  });
  it("gives nothing when nothing matches", () => {
    expect(filterVessels([seaBreeze, otter], "trawler")).toEqual([]);
  });
});
