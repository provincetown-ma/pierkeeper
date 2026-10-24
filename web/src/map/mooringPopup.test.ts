import { describe, it, expect } from "vitest";
import { mooringPopupHTML } from "./harborLayers";
import { MOORING_STATUS_COLORS } from "./featureStyles";

describe("mooringPopupHTML", () => {
  it("renders a status pill + label for an available mooring, no vessel/owner rows", () => {
    const html = mooringPopupHTML({ status: "available", label: "Mooring 12" });
    expect(html).toContain("Available");
    expect(html).toContain("Mooring 12");
    expect(html).toContain(MOORING_STATUS_COLORS.available); // the pill color
    expect(html).not.toContain("Owner:");
    expect(html).not.toContain("Permit #:");
    expect(html).not.toContain("🛥");
  });

  it("renders vessel · owner · permit number for an assigned mooring (plus the Assigned pill)", () => {
    const html = mooringPopupHTML({
      status: "assigned",
      label: "Mooring 3",
      vesselName: "Sea Breeze",
      vesselType: "Sailboat",
      vesselLoaFt: 28,
      holderName: "Jane Doe",
      permitNumber: "M-2024-007",
    });
    expect(html).toContain("Assigned");
    expect(html).toContain(MOORING_STATUS_COLORS.assigned);
    expect(html).toContain("Mooring 3");
    expect(html).toContain("Sea Breeze");
    expect(html).toContain("Sailboat");
    expect(html).toContain("28 ft");
    expect(html).toContain("Owner: Jane Doe");
    expect(html).toContain("Permit #: M-2024-007");
  });

  it("shows the admin-only ownerEmail when present", () => {
    const html = mooringPopupHTML({ status: "assigned", holderName: "Jane", ownerEmail: "jane@example.com" });
    expect(html).toContain("jane@example.com");
  });

  it("falls back to a slate 'Mooring' pill when status is absent (fully_hidden policy)", () => {
    const html = mooringPopupHTML({});
    expect(html).toContain(MOORING_STATUS_COLORS.default);
    expect(html).toContain("Mooring");
  });

  it("escapes user-supplied values", () => {
    const html = mooringPopupHTML({ status: "assigned", vesselName: "<script>x</script>" });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });
});
