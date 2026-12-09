import { describe, it, expect } from "vitest";
import { clickTarget, type ClickHits } from "./clickTarget";

const none: ClickHits = { inventoryUnit: false, inventoryGroup: false, place: false, mooring: false, block: false, picking: false };
const hit = (h: Partial<ClickHits>) => clickTarget({ ...none, ...h });

describe("clickTarget (the one click order)", () => {
  it("gives the click to the inventory first: a unit, then a group", () => {
    expect(hit({ inventoryUnit: true, inventoryGroup: true, place: true, mooring: true })).toBe("inventory-unit");
    expect(hit({ inventoryGroup: true, place: true, mooring: true })).toBe("inventory-group");
  });

  it("then a place, then placing", () => {
    expect(hit({ place: true, mooring: true, picking: true })).toBe("place");
    expect(hit({ mooring: true, picking: true })).toBe("pick-mooring");
    expect(hit({ picking: true })).toBe("pick-point");
  });

  it("ignores the inventory while a mooring is being placed", () => {
    expect(hit({ inventoryUnit: true, picking: true })).toBe("pick-point");
    expect(hit({ inventoryGroup: true, mooring: true, picking: true })).toBe("pick-mooring");
  });

  it("never places a mooring on a survey block", () => {
    expect(hit({ block: true, picking: true })).toBe("popup-block");
  });

  it("shows no pop-up on a drawing page", () => {
    expect(hit({ mooring: true, drawing: true })).toBe("depth");
    expect(hit({ block: true, drawing: true })).toBe("depth");
  });

  it("shows the pop-up when not placing, else reads the depth", () => {
    expect(hit({ mooring: true, paton: true, structure: true, block: true, permitArea: true })).toBe("popup-mooring");
    expect(hit({ paton: true, structure: true, block: true, permitArea: true })).toBe("popup-paton");
    expect(hit({ structure: true, block: true, permitArea: true })).toBe("popup-structure");
    expect(hit({ block: true, permitArea: true })).toBe("popup-block");
    expect(hit({ permitArea: true })).toBe("popup-permit-area");
    expect(hit({ permitArea: true, picking: true })).toBe("pick-point");
    expect(hit({ permitArea: true, drawing: true })).toBe("depth");
    expect(hit({ paton: true, picking: true })).toBe("pick-point");
    expect(hit({ paton: true, drawing: true })).toBe("depth");
    expect(hit({ structure: true, picking: true })).toBe("pick-point");
    expect(hit({ structure: true, drawing: true })).toBe("depth");
    expect(hit({})).toBe("depth");
  });

  it("gives a town the click last, before the depth, and never while placing or drawing", () => {
    expect(hit({ town: true })).toBe("town");
    expect(hit({ town: true, mooring: true })).toBe("popup-mooring");
    expect(hit({ town: true, block: true })).toBe("popup-block");
    expect(hit({ town: true, place: true })).toBe("place");
    expect(hit({ town: true, inventoryUnit: true })).toBe("inventory-unit");
    expect(hit({ town: true, picking: true })).toBe("pick-point");
    expect(hit({ town: true, drawing: true })).toBe("depth");
  });

  it("gives another town's harbor the click after the own pop-ups and before the town", () => {
    expect(hit({ otherTown: true })).toBe("other-town");
    expect(hit({ otherTown: true, town: true })).toBe("other-town");
    expect(hit({ otherTown: true, mooring: true })).toBe("popup-mooring");
    expect(hit({ otherTown: true, block: true })).toBe("popup-block");
    expect(hit({ otherTown: true, picking: true })).toBe("pick-point");
    expect(hit({ otherTown: true, inventoryUnit: true })).toBe("inventory-unit");
    expect(hit({ otherTown: true, place: true })).toBe("place");
    expect(hit({ otherTown: true, drawing: true })).toBe("depth");
  });
});
