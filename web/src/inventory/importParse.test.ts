/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import placesCsv from "./__fixtures__/places.csv?raw";
import {
  buildImport,
  columnLabels,
  detectHeaderRow,
  distinctValues,
  extractCode,
  groupFromCode,
  guessCode,
  guessMapping,
  looksPersonal,
  smallGroups,
  traitValueCounts,
  hasLeadingCode,
  matchChoice,
  parseCsv,
  parseGps,
  type ImportMapping,
} from "./importParse";

const LEVELS = ["Top", "Middle Upper", "Middle Lower", "Middle", "Bottom"];

function sheet() {
  const all = parseCsv(placesCsv);
  const h = detectHeaderRow(all);
  const header = all[h];
  const col = (name: string) => header.indexOf(name);
  return { all, h, header, col, data: all.slice(h + 1) };
}

describe("parseCsv", () => {
  it("reads quoted fields, embedded commas and CRLF", () => {
    const rows = parseCsv('a,b,c\r\n"x, y",2,"say ""hi"""\r\n\r\n');
    expect(rows).toEqual([
      ["a", "b", "c"],
      ["x, y", "2", 'say "hi"'],
    ]);
  });
  it("keeps blank rows inside the sheet, so an index is still the sheet line", () => {
    const { all } = sheet();
    expect(all[8].every((c) => c === "")).toBe(true); // line 9 is ",,,,"
    expect(all[9][0]).toBe("006 - Bay St. Top"); // line 10
    expect(parseCsv("a,b\n,\n\nc,d\n\n")).toEqual([["a", "b"], ["", ""], [""], ["c", "d"]]);
  });
});

describe("detectHeaderRow", () => {
  it("skips the title row and the stub row, and picks the full header", () => {
    const { h, header, all } = sheet();
    expect(all[0][0]).toBe("Table 1");
    expect(all[1].filter((c) => c !== "")).toEqual(["Property"]);
    expect(h).toBe(2);
    expect(header[0]).toBe("Property");
    expect(header).toContain("GPS");
    expect(header.filter((c) => c === "Property")).toHaveLength(2);
  });
  it("allows a repeated name in the header", () => {
    expect(detectHeaderRow([["only"], ["x", "x", "y"]])).toBe(1);
  });
  it("falls back to 0", () => {
    expect(detectHeaderRow([["only"]])).toBe(0);
  });
});

describe("columnLabels", () => {
  it("makes repeated names unique with the column number", () => {
    expect(columnLabels(["Property", "GPS", "Property", ""])).toEqual([
      "Property (col 1)",
      "GPS",
      "Property (col 3)",
      "Column 4",
    ]);
    const { header } = sheet();
    const labels = columnLabels(header);
    expect(new Set(labels).size).toBe(labels.length);
    expect(labels[0]).toBe("Property (col 1)");
  });
});

describe("distinctValues", () => {
  it("lists each non-empty value once, in order", () => {
    const { data, col } = sheet();
    expect(distinctValues(data, col("Type"))).toEqual(["Kayak Rack", "Dock", "Trailer", "Mooring"]);
  });
});

describe("extractCode", () => {
  it("takes the leading code before ' - '", () => {
    expect(extractCode("001 - Harbor Rd Top", true)).toBe("001");
    expect(extractCode("017  - Middle - Upper Middle Upper", true)).toBe("017");
    expect(hasLeadingCode("001 - Harbor Rd Top")).toBe(true);
    expect(hasLeadingCode("N. Floating 3")).toBe(false);
  });
  it("keeps the whole cell, with whitespace collapsed", () => {
    expect(extractCode("N. Floating 3", true)).toBe("N. Floating 3");
    expect(extractCode("Lantern Lot  Space 605", false)).toBe("Lantern Lot Space 605");
    expect(extractCode("001 - Harbor Rd Top", false)).toBe("001 - Harbor Rd Top");
  });
});

describe("groupFromCode", () => {
  it("drops the trailing number", () => {
    expect(groupFromCode("N. Floating 3")).toBe("N. Floating");
    expect(groupFromCode("S. Fixed 0.5")).toBe("S. Fixed");
    expect(groupFromCode("T Head 1")).toBe("T Head");
    expect(groupFromCode("Float Space 10W")).toBe("Float Space");
    expect(groupFromCode("Lantern Lot  Space 605")).toBe("Lantern Lot Space");
    expect(groupFromCode("001")).toBe("");
  });
  it("drops the separator before the number", () => {
    expect(groupFromCode("MFA-102")).toBe("MFA");
    expect(groupFromCode("Attenuator-1")).toBe("Attenuator");
    expect(groupFromCode("Dock_7")).toBe("Dock");
  });
});

describe("matchChoice", () => {
  it("takes the longest choice", () => {
    expect(matchChoice("002 - Harbor Rd Middle Upper", LEVELS)).toBe("Middle Upper");
    expect(matchChoice("005  - Harbor Rd Middle", LEVELS)).toBe("Middle");
    expect(matchChoice("009  - Bay - St Middle  Upper", LEVELS)).toBe("Middle Upper");
  });
  it("lets hyphens join the words of a choice", () => {
    expect(matchChoice("012 - Harbor Rd Middle-Upper", LEVELS)).toBe("Middle Upper");
    expect(matchChoice("013 - Harbor Rd Middle - Lower", LEVELS)).toBe("Middle Lower");
  });
  it("is case-insensitive and keeps the choice's spelling", () => {
    expect(matchChoice("004 - harbor rd BOTTOM", LEVELS)).toBe("Bottom");
  });
  it("matches whole words only", () => {
    expect(matchChoice("011 - Topsail Way Sideways", LEVELS)).toBeNull();
    expect(matchChoice("", LEVELS)).toBeNull();
  });
});

describe("parseGps", () => {
  it("reads degrees and decimal minutes", () => {
    const p = parseGps("N 42 3.087 , W 70 10.996");
    expect(p).not.toBeNull();
    expect(p![0]).toBeCloseTo(-(70 + 10.996 / 60), 6);
    expect(p![1]).toBeCloseTo(42 + 3.087 / 60, 6);
  });
  it("reads degrees and minutes without a comma and with leading zeros", () => {
    const p = parseGps("N 42 02.390 W 070 11.256");
    expect(p![0]).toBeCloseTo(-(70 + 11.256 / 60), 6);
    expect(p![1]).toBeCloseTo(42 + 2.39 / 60, 6);
  });
  it("reads decimal degrees, also with a stray space", () => {
    expect(parseGps("42.04354, -70.19080")).toEqual([-70.1908, 42.04354]);
    expect(parseGps("42.04354, -70 .19080")).toEqual([-70.1908, 42.04354]);
  });
  it("refuses what it cannot read", () => {
    expect(parseGps("not a place")).toBeNull();
    expect(parseGps("")).toBeNull();
    expect(parseGps("N 42 61.0 , W 70 10.0")).toBeNull();
    expect(parseGps("95.0, -70.0")).toBeNull();
  });
});

describe("buildImport", () => {
  it("builds a kayak import from the fixture", () => {
    const { data, col } = sheet();
    const mapping: ImportMapping = {
      root: { rootName: " Kayak racks " },
      filter: { col: col("Type"), value: "Kayak Rack" },
      codeCol: col("Property"),
      leadingCode: true,
      group: { kind: "column", col: col("Location") },
      traits: [{ label: "Level", fieldType: "select", source: { kind: "choices", col: col("Property"), choices: LEVELS } }],
      gpsCol: col("GPS"),
    };
    const { request, preview } = buildImport(data, mapping);

    expect(request.rootName).toBe("Kayak racks");
    expect(request.rootId).toBeUndefined();
    expect(request.traitDefs).toEqual([{ key: "level", label: "Level", fieldType: "select", options: LEVELS }]);
    expect(request.units.map((u) => u.code)).toEqual([
      "001", "002", "003", "004", "005", "006", "007", "008", "009", "010", "011", "012", "013", "014",
    ]);
    expect(request.units[0]).toEqual({ code: "001", group: "Harbor Rd", traits: { level: "Top" } });
    expect(request.units[1].traits).toEqual({ level: "Middle Upper" });
    expect(request.units[2].traits).toEqual({ level: "Middle Lower" });
    expect(request.units[4].traits).toEqual({ level: "Middle" });
    expect(request.units[9].point).toBeDefined();
    expect(request.units[9].traits).toBeUndefined();

    expect(preview.total).toBe(14);
    expect(preview.groups).toEqual([
      { name: "Harbor Rd", count: 6 },
      { name: "Bay St.", count: 6 },
      { name: "Bay - St", count: 2 },
    ]);
    expect(preview.smallGroups).toEqual([{ name: "Bay - St", count: 2 }]);
    // The blank row (data row 5) is neither a unit nor a skipped row.
    expect(preview.skipped.map((s) => [s.row, s.reason])).toEqual([[15, "test row"], [16, "empty code"]]);
    expect(preview.unmatched).toEqual([{ row: 10, code: "010", trait: "Level", cell: "010 - Bay St. Sideways" }]);
    expect(preview.unitRows.slice(4, 7)).toEqual([4, 6, 7]);
    expect(preview.badGps).toEqual([]);
    expect(preview.duplicateCodes).toEqual([]);
  });

  it("builds a dock import with groups from the code and GPS", () => {
    const { data, col } = sheet();
    const { request, preview } = buildImport(data, {
      root: { rootId: "root-1" },
      filter: { col: col("Type"), value: "Dock" },
      codeCol: col("Property"),
      leadingCode: false,
      group: { kind: "fromCode" },
      traits: [{ label: "Use", fieldType: "select", source: { kind: "column", col: col("Designation") } }],
      gpsCol: col("GPS"),
    });
    expect(request.rootId).toBe("root-1");
    expect(request.rootName).toBeUndefined();
    expect(request.traitDefs).toEqual([{ key: "use", label: "Use", fieldType: "select", options: ["Commercial"] }]);
    expect(request.units.map((u) => [u.code, u.group])).toEqual([
      ["N. Floating 3", "N. Floating"],
      ["N. Floating 4", "N. Floating"],
      ["S. Fixed 0.5", "S. Fixed"],
    ]);
    expect(request.units[0].point![1]).toBeCloseTo(42 + 3.087 / 60, 6);
    expect(request.units[1].point).toEqual([-70.1908, 42.04354]);
    expect(request.units[2].point).toBeUndefined();
    expect(preview.badGps).toEqual([{ row: 19, code: "S. Fixed 0.5", cell: "not a place" }]);
    expect(preview.unitRows).toEqual([17, 18, 19]);
  });

  it("flags duplicate codes and puts units without a group under the root", () => {
    const rows = [["A 1"], ["A 1"], ["B 2"]];
    const { request, preview } = buildImport(rows, {
      root: { rootName: "R" },
      codeCol: 0,
      leadingCode: false,
      group: { kind: "none" },
      traits: [],
    });
    expect(preview.duplicateCodes).toEqual(["A 1"]);
    expect(request.units.every((u) => u.group === undefined)).toBe(true);
    expect(preview.groups).toEqual([]);
  });

  it("never sends a person column", () => {
    const { data, col, header } = sheet();
    const { request } = buildImport(data, {
      root: { rootName: "Everything" },
      codeCol: col("Property"),
      leadingCode: true,
      group: { kind: "column", col: col("Location") },
      traits: [
        { label: "Level", fieldType: "select", source: { kind: "choices", col: col("Property"), choices: LEVELS } },
        { label: "Harbor", fieldType: "text", source: { kind: "column", col: col("Harbor") } },
      ],
      gpsCol: col("GPS"),
    });
    const body = JSON.stringify(request);
    const personCols = ["Owner", "Address", "Email", "Primary Phone", "Balance", "Notes"].map((n) => header.indexOf(n));
    const personValues = new Set(data.flatMap((r) => personCols.map((c) => r[c] ?? "")).filter((v) => v !== ""));
    expect(personValues.size).toBeGreaterThan(5);
    for (const v of personValues) expect(body).not.toContain(v);
    expect(body).not.toMatch(/example\.invalid|Fake|Phony|555-/);
    for (const u of request.units) expect(Object.keys(u).every((k) => ["code", "group", "traits", "point"].includes(k))).toBe(true);
  });

  it("drops a trait with no value in any row", () => {
    const rows = [["A 1", ""], ["A 2", ""]];
    const { request } = buildImport(rows, {
      root: { rootName: "R" },
      codeCol: 0,
      leadingCode: false,
      group: { kind: "none" },
      traits: [
        { label: "Use", fieldType: "select", source: { kind: "column", col: 1 } },
        { label: "Level", fieldType: "select", source: { kind: "choices", col: 0, choices: ["Top"] } },
      ],
    });
    expect(request.traitDefs).toEqual([]);
    expect(request.units.every((u) => u.traits === undefined)).toBe(true);
  });
});

describe("guessMapping", () => {
  it("guesses the type, location and GPS columns of the fixture; over every row the leading code is off", () => {
    const { header, data } = sheet();
    // Docks, the trailer lot and moorings outnumber the kayak rows and have no " - ".
    expect(guessMapping(header, data)).toEqual({
      codeCol: 0,
      leadingCode: false,
      filterCol: header.indexOf("Type"),
      group: { kind: "column", col: header.indexOf("Location") },
      gpsCol: header.indexOf("GPS"),
    });
  });
  it("falls back to the first column and groups from the code", () => {
    expect(guessMapping(["Space", "Notes"], [["N. Floating 3", ""]])).toEqual({
      codeCol: 0,
      leadingCode: false,
      filterCol: null,
      group: { kind: "fromCode" },
      gpsCol: null,
    });
  });
});

describe("guessCode", () => {
  it("turns the leading code on for the kayak rows only", () => {
    const { header, data, col } = sheet();
    const kayak = data.filter((r) => r[col("Type")] === "Kayak Rack");
    expect(guessCode(header, kayak)).toEqual({ codeCol: 0, leadingCode: true });
    expect(guessCode(header, data)).toEqual({ codeCol: 0, leadingCode: false });
  });
});

describe("smallGroups", () => {
  it("flags a group under half the median size, and any group of 1", () => {
    const g = (name: string, count: number) => ({ name, count });
    // The Provincetown case: the typo group has 4 places, the others 6 to 36 (median 12).
    expect(smallGroups([g("A", 36), g("B", 6), g("Middle - Upper", 4), g("C", 12), g("D", 20)])).toEqual([g("Middle - Upper", 4)]);
    expect(smallGroups([g("A", 10), g("B", 8), g("C", 6), g("D", 12)])).toEqual([]);
    expect(smallGroups([g("A", 1)])).toEqual([g("A", 1)]);
    expect(smallGroups([])).toEqual([]);
  });
});

describe("looksPersonal", () => {
  it("knows person headers", () => {
    for (const h of ["Owner", "Name", "Email", "E-mail", "Primary Phone", "Address", "Balance", "Occupant"]) expect(looksPersonal(h)).toBe(true);
    for (const h of ["Property", "Location", "Type", "GPS", "Harbor"]) expect(looksPersonal(h)).toBe(false);
  });
});

describe("traitValueCounts", () => {
  it("counts each value of each trait, choices first in their order", () => {
    const counts = traitValueCounts({
      rootName: "R",
      traitDefs: [
        { key: "level", label: "Level", fieldType: "select", options: ["Top", "Middle", "Bottom"] },
        { key: "shed", label: "Shed", fieldType: "boolean" },
      ],
      units: [
        { code: "1", traits: { level: "Bottom", shed: true } },
        { code: "2", traits: { level: "Top" } },
        { code: "3", traits: { level: "Bottom", shed: false } },
        { code: "4" },
      ],
    });
    expect(counts).toEqual([
      { label: "Level", values: [{ value: "Top", count: 1 }, { value: "Bottom", count: 2 }] },
      { label: "Shed", values: [{ value: "Yes", count: 1 }, { value: "No", count: 1 }] },
    ]);
  });
});
