import { describe, it, expect } from "vitest";
import { FEATURE_STYLES, selectModeFlags, DEPTH_RAMP, depthRampGradient, MOORING_STATUS_COLORS, MOORING_STATUS_LABELS, MOORING_STATUS_MARKERS, mooringMarkerStyle, mooringStatusColor, mooringPhysicalStateLabel, mooringMarkerText, HIDDEN_MOORING_STATUSES, MOORING_STATUS_OPTIONS, PATON_STATUS_MARKERS, patonIsAlertStatus, patonMarkerStyle, patonStatusLabel, patonMarkerText } from "./featureStyles";

describe("FEATURE_STYLES", () => {
  it("restricted is red with a translucent fill", () => {
    expect(FEATURE_STYLES.restricted.color).toBe("#dc2626");
    expect(FEATURE_STYLES.restricted.fillOpacity).toBe(0.3);
  });
  it("mooring-field is green, dashed, thin fill", () => {
    expect(FEATURE_STYLES["mooring-field"].color).toBe("#16a34a");
    expect(FEATURE_STYLES["mooring-field"].lineDash).toEqual([2, 2]);
    expect(FEATURE_STYLES["mooring-field"].fillOpacity).toBe(0.08);
  });
});

describe("MOORING_STATUS_COLORS", () => {
  it("has a distinct color for each of the 4 statuses plus a fallback", () => {
    expect(MOORING_STATUS_COLORS.available).toBe("#22c55e");
    expect(MOORING_STATUS_COLORS.applied_for).toBe("#f59e0b");
    expect(MOORING_STATUS_COLORS.assigned).toBe("#2563eb");
    expect(MOORING_STATUS_COLORS.inactive).toBe("#94a3b8");
    expect(MOORING_STATUS_COLORS.default).toBe("#64748b");
    const colors = ["available", "applied_for", "assigned", "inactive"].map((s) => MOORING_STATUS_COLORS[s as keyof typeof MOORING_STATUS_COLORS]);
    expect(new Set(colors).size).toBe(4); // all distinct
  });
  it("mooringStatusColor falls back to default for absent/unknown status", () => {
    expect(mooringStatusColor("assigned")).toBe(MOORING_STATUS_COLORS.assigned);
    expect(mooringStatusColor(undefined)).toBe(MOORING_STATUS_COLORS.default);
    expect(mooringStatusColor("")).toBe(MOORING_STATUS_COLORS.default);
    expect(mooringStatusColor("bogus")).toBe(MOORING_STATUS_COLORS.default);
    expect(mooringStatusColor("default")).toBe(MOORING_STATUS_COLORS.default);
  });

  it("expiration statuses (slice 3b) have distinct colors + labels + working mooringStatusColor", () => {
    expect(MOORING_STATUS_COLORS.expired_reserved).toBe("#f97316");
    expect(MOORING_STATUS_COLORS.expired).toBe("#9ca3af");
    expect(MOORING_STATUS_COLORS.removed).toBe("#6b7280");
    expect(MOORING_STATUS_COLORS.derelict).toBe("#7c2d12");
    expect(MOORING_STATUS_LABELS.expired_reserved).toBe("Expired – reserved");
    expect(MOORING_STATUS_LABELS.expired).toBe("Expired");
    expect(MOORING_STATUS_LABELS.removed).toBe("Removed");
    expect(MOORING_STATUS_LABELS.derelict).toBe("Derelict");
    // mooringStatusColor resolves them (not the default fallback).
    for (const s of ["expired_reserved", "expired", "removed", "derelict"] as const) {
      expect(mooringStatusColor(s)).toBe(MOORING_STATUS_COLORS[s]);
    }
    // every non-default color is distinct (all 8 real statuses).
    const reals = MOORING_STATUS_OPTIONS.map((s) => MOORING_STATUS_COLORS[s]);
    expect(new Set(reals).size).toBe(reals.length);
  });

  it("HIDDEN_MOORING_STATUSES lists expired/removed/derelict for optional filtering (all stay visible by default)", () => {
    expect([...HIDDEN_MOORING_STATUSES]).toEqual(["expired", "removed", "derelict"]);
    expect(HIDDEN_MOORING_STATUSES).not.toContain("expired_reserved");
  });

  it("MOORING_STATUS_MARKERS defines distinct shape and color cues for visitor visibility", () => {
    expect(MOORING_STATUS_MARKERS.available.shape).toBe("ring");
    expect(MOORING_STATUS_MARKERS.assigned.shape).toBe("dot");
    expect(MOORING_STATUS_MARKERS.expired.shape).toBe("ring");
    expect(MOORING_STATUS_MARKERS.removed.shape).toBe("small-ring");
    expect(MOORING_STATUS_MARKERS.derelict.shape).toBe("warning-dot");
    expect(MOORING_STATUS_MARKERS.derelict.stroke).toBe("#dc2626");
    expect(mooringMarkerStyle("removed")).toEqual(MOORING_STATUS_MARKERS.removed);
    expect(mooringMarkerStyle("unknown")).toEqual(MOORING_STATUS_MARKERS.default);
  });

  it("mooringPhysicalStateLabel maps all 7 physical states and returns null for unknown values", () => {
    expect(mooringPhysicalStateLabel("unknown")).toBe("Unknown");
    expect(mooringPhysicalStateLabel("planned")).toBe("Planned");
    expect(mooringPhysicalStateLabel("set_in_service")).toBe("Set in service");
    expect(mooringPhysicalStateLabel("out_of_water")).toBe("Out of water");
    expect(mooringPhysicalStateLabel("damaged")).toBe("Damaged");
    expect(mooringPhysicalStateLabel("derelict")).toBe("Derelict");
    expect(mooringPhysicalStateLabel("removed")).toBe("Removed");
    expect(mooringPhysicalStateLabel("bogus")).toBeNull();
  });

  it("MOORING_STATUS_OPTIONS covers the editable set incl. the new statuses, excludes 'default'", () => {
    expect([...MOORING_STATUS_OPTIONS]).toEqual([
      "available", "applied_for", "assigned", "inactive", "expired_reserved", "expired", "removed", "derelict",
    ]);
    expect(MOORING_STATUS_OPTIONS).not.toContain("default");
  });
});

describe("PATON styles", () => {
  it("encodes shape plus color with Chart magenta #C8197C reserved for alert statuses", () => {
    expect(PATON_STATUS_MARKERS.on_station.shape).toBe("diamond");
    expect(PATON_STATUS_MARKERS.off_station.fill).toBe("#C8197C");
    expect(PATON_STATUS_MARKERS.missing.stroke).toBe("#C8197C");
    expect(PATON_STATUS_MARKERS.damaged.shape).toBe("alert-triangle");
    expect(patonIsAlertStatus("on_station")).toBe(false);
    expect(patonIsAlertStatus("unchecked")).toBe(false);
    expect(patonIsAlertStatus("off_station")).toBe(true);
    expect(patonIsAlertStatus("missing")).toBe(true);
    expect(patonIsAlertStatus("damaged")).toBe(true);
    expect(patonStatusLabel("off_station")).toBe("Off station");
    expect(patonMarkerStyle("unknown")).toEqual(PATON_STATUS_MARKERS.unchecked);
  });

  it("formats patonMarkerText with LLNR and alert status", () => {
    expect(patonMarkerText({ aidName: "Buoy 1", llnrOrLocalId: "LLNR-10", latestStatus: "on_station" })).toBe("Buoy 1 (LLNR-10)");
    expect(patonMarkerText({ aidName: "Buoy 2", latestStatus: "off_station" })).toBe("Buoy 2\nOff station");
  });
});

describe("mooringMarkerText (expiration statuses)", () => {
  it("renders the bare label for expired/removed/derelict (no holder/boat lines)", () => {
    expect(mooringMarkerText({ label: "Mooring 4", status: "expired" })).toBe("Mooring 4");
    expect(mooringMarkerText({ label: "Mooring 5", status: "derelict", holderName: "x", vesselName: "y" })).toBe("Mooring 5");
  });
});

describe("mooringMarkerText", () => {
  it("assigned mooring: line 1 = number + holder, line 2 = boat name + length", () => {
    expect(mooringMarkerText({ label: "Mooring 12", status: "assigned", holderName: "Pete Whinn", vesselName: "Sea Breeze", vesselLoaFt: 24 })).toBe("Mooring 12 - Pete Whinn\nSea Breeze · 24 ft");
  });
  it("assigned without a length shows just the boat name on line 2", () => {
    expect(mooringMarkerText({ label: "Mooring 3", status: "assigned", holderName: "Jo", vesselName: "Otter" })).toBe("Mooring 3 - Jo\nOtter");
  });
  it("assigned without a holder name shows the bare label on line 1", () => {
    expect(mooringMarkerText({ label: "Mooring 5", status: "assigned", vesselName: "Otter", vesselLoaFt: 18 })).toBe("Mooring 5\nOtter · 18 ft");
  });
  it("unoccupied moorings show the label only (no holder/boat)", () => {
    expect(mooringMarkerText({ label: "Mooring 7", status: "available" })).toBe("Mooring 7");
    expect(mooringMarkerText({ label: "Mooring 9", status: "applied_for", holderName: "ignored", vesselName: "ignored", vesselLoaFt: 30 })).toBe("Mooring 9");
  });
  it("falls back to 'Mooring' when the label is blank/absent", () => {
    expect(mooringMarkerText({ status: "available" })).toBe("Mooring");
    expect(mooringMarkerText({ status: "assigned", holderName: "Ann", vesselName: "Boat", vesselLoaFt: 10 })).toBe("Mooring - Ann\nBoat · 10 ft");
  });
});

describe("selectModeFlags", () => {
  it("polygon flags allow vertex drag, draggable midpoints, and vertex delete", () => {
    const f = selectModeFlags("polygon");
    expect(f.polygon?.feature?.draggable).toBe(true);
    expect(f.polygon?.feature?.coordinates?.midpoints?.draggable).toBe(true);
    expect(f.polygon?.feature?.coordinates?.deletable).toBe(true);
  });
  it("point flags allow whole-feature drag (keyed under 'point')", () => {
    const f = selectModeFlags("point");
    expect(f.point?.feature?.draggable).toBe(true);
  });
});

describe("depth ramp", () => {
  it("runs warm (shallow) → blue (deep)", () => {
    expect(DEPTH_RAMP[0]).toBe("#d73027"); // shallow = warm red (server RdYlBu stop 1)
    expect(DEPTH_RAMP[DEPTH_RAMP.length - 1]).toBe("#313695"); // deep = dark blue (server stop 5)
  });
  it("builds a left-to-right CSS gradient from the ramp stops", () => {
    const g = depthRampGradient();
    expect(g).toMatch(/^linear-gradient\(to right,/);
    for (const stop of DEPTH_RAMP) expect(g).toContain(stop);
  });
});
