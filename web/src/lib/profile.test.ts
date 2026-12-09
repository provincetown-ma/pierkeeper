import { describe, it, expect } from "vitest";
import type { components } from "@harbor/core";
import { coerceProfileValues, isEmptyProfileValue, missingRequired, serializeProfileValues } from "./profile";

type ProfileField = components["schemas"]["ProfileField"];

describe("profile helpers", () => {
  const fields: ProfileField[] = [
    { key: "full_name", label: "Full name", type: "text", requirement: "required_to_submit", builtIn: true },
    {
      key: "residency_docs",
      label: "Residency proof",
      type: "document",
      requirement: "required_to_submit",
      config: { multiple: true, instructions: "Upload front and back." },
      builtIn: false,
    },
    {
      key: "single_doc",
      label: "ID card",
      type: "document",
      requirement: "optional",
      builtIn: false,
    },
  ];

  it("treats empty document arrays and blank strings as empty, and non-empty string[] as filled", () => {
    expect(isEmptyProfileValue("document", "")).toBe(true);
    expect(isEmptyProfileValue("document", "   ")).toBe(true);
    expect(isEmptyProfileValue("document", [])).toBe(true);
    expect(isEmptyProfileValue("document", ["", "   "])).toBe(true);
    expect(isEmptyProfileValue("document", ["doc-1", "doc-2"])).toBe(false);
    expect(isEmptyProfileValue("document", "doc-1")).toBe(false);

    expect(missingRequired(fields, { full_name: "Jo", residency_docs: [] }).map((f) => f.key)).toEqual([
      "residency_docs",
    ]);
    expect(missingRequired(fields, { full_name: "Jo", residency_docs: ["doc-1", "doc-2"] })).toEqual([]);
  });

  it("preserves string[] document IDs in coerceProfileValues without joining with commas", () => {
    const coerced = coerceProfileValues(fields, {
      full_name: "Jo Boater",
      residency_docs: ["doc-1", "doc-2", ""],
      single_doc: "doc-3",
    });
    expect(coerced).toEqual({
      full_name: "Jo Boater",
      residency_docs: ["doc-1", "doc-2"],
      single_doc: "doc-3",
    });
  });

  it("preserves non-empty string[] document IDs in serializeProfileValues and drops empty arrays", () => {
    expect(
      serializeProfileValues(fields, {
        full_name: "Jo Boater",
        residency_docs: ["doc-1", "doc-2"],
        single_doc: "",
      }),
    ).toEqual({
      full_name: "Jo Boater",
      residency_docs: ["doc-1", "doc-2"],
    });

    expect(
      serializeProfileValues(fields, {
        full_name: "Jo Boater",
        residency_docs: [],
      }),
    ).toEqual({
      full_name: "Jo Boater",
    });
  });
});
