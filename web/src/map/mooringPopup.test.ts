import { describe, it, expect } from "vitest";
import { mooringPopupHTML, townPopupHTML } from "./harborLayers";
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

  it("renders physical state when present and not unknown, and omits it when unknown", () => {
    const known = mooringPopupHTML({ status: "derelict", physicalState: "damaged", label: "M-9" });
    expect(known).toContain("Physical state: Damaged");
    const unknown = mooringPopupHTML({ status: "available", physicalState: "unknown", label: "M-10" });
    expect(unknown).not.toContain("Physical state:");
  });

  it("escapes user-supplied values", () => {
    const html = mooringPopupHTML({ status: "assigned", vesselName: "<script>x</script>" });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("renders a Details link only when a safe detailsHref is passed", () => {
    const adminHtml = mooringPopupHTML(
      { status: "available", label: "M-1" },
      "/provincetown/console/moorings/m1?a=1&b=\"x\"",
    );
    expect(adminHtml).toContain('href="/provincetown/console/moorings/m1?a=1&amp;b=&quot;x&quot;"');
    expect(adminHtml).toContain(">Details</a>");

    const visitorHtml = mooringPopupHTML({ status: "available", label: "M-1" });
    expect(visitorHtml).not.toContain("Details");

    for (const bad of ["javascript:alert(1)", "//evil.example/console/moorings/m1", "  "]) {
      expect(mooringPopupHTML({ status: "available", label: "M-1" }, bad)).not.toContain("<a ");
    }
  });
});

describe("townPopupHTML", () => {
  it("names the town and its state, says it does not use PierKeeper, and escapes the values", () => {
    const html = townPopupHTML({ name: "Truro <b>", state: "MA" });
    expect(html).toContain("Truro &lt;b&gt;");
    expect(html).toContain(", MA");
    expect(html).toContain("This town does not use PierKeeper yet.");
    expect(html).not.toContain("<a ");
  });

  it("links to an http or https website in a new tab", () => {
    const html = townPopupHTML({ name: "Truro", state: "MA", website: "https://www.truro-ma.gov/?a=1&b=\"x\"" });
    expect(html).toContain('href="https://www.truro-ma.gov/?a=1&amp;b=%22x%22"');
    expect(html).toContain('target="_blank" rel="noopener noreferrer"');
    expect(html).toContain("Visit the town's website");
  });

  it("drops a website that is not an http or https address", () => {
    for (const website of ["javascript:alert(1)", "not a url", "ftp://x.test/"]) {
      expect(townPopupHTML({ name: "Truro", website })).not.toContain("<a ");
    }
  });
});
