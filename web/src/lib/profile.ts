import { requiredAtSubmit } from "./fieldRequirement";
import type { components } from "@harbor/core";
import { formatPhone } from "./phone";
import type { AddressValue } from "../ui/DynamicField";

type ProfileField = components["schemas"]["ProfileField"];

/**
 * Whether a profile-field value counts as "empty" for required-field validation.
 * An address is filled iff its core parts (street + city + state + zip) are present;
 * a boolean is never empty; a scalar is empty iff a blank/whitespace string.
 * Shared by MyProfile (the full profile form) and the apply quick form (apply-time capture).
 */
export function isEmptyProfileValue(type: ProfileField["type"], v: unknown): boolean {
  if (type === "address") {
    const a = (v as AddressValue | undefined) ?? {};
    return !(a.street?.trim() && a.city?.trim() && a.state?.trim() && a.zip?.trim());
  }
  if (type === "document") {
    if (Array.isArray(v)) {
      return v.filter((x): x is string => typeof x === "string" && x.trim() !== "").length === 0;
    }
    return typeof v !== "string" || v.trim() === "";
  }
  if (typeof v === "boolean") return false;
  return typeof v !== "string" || v.trim() === "";
}

/**
 * The tenant's required profile fields that are still missing a value, given the
 * user's already-stored values. Used by the apply forms to ask for only the gaps.
 */
export function missingRequired(
  fields: ProfileField[],
  values: Record<string, unknown>,
): ProfileField[] {
  return fields.filter(
    (f) => requiredAtSubmit(f.requirement) && isEmptyProfileValue(f.type, values[f.key]),
  );
}

/**
 * Coerce stored jsonb profile values for the form inputs: numbers → strings (text
 * inputs), addresses/booleans/document id lists pass through; absent values are dropped. Mirrors
 * MyProfile's load coercion so the apply form can prefill the same way.
 */
export function coerceProfileValues(
  fields: ProfileField[],
  raw: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = raw[f.key];
    if (v == null) continue;
    if (f.type === "document") {
      if (Array.isArray(v)) {
        out[f.key] = v.filter((x): x is string => typeof x === "string" && x.trim() !== "");
      } else if (typeof v === "string") {
        out[f.key] = v;
      }
      continue;
    }
    // The profile phone is the phone of the account, stored as E.164; the form shows (508) 555-0142.
    out[f.key] = f.type === "address" || f.type === "boolean" ? v : f.key === "phone" ? formatPhone(String(v)) : String(v);
  }
  return out;
}

/**
 * Build the values payload from form state: number fields → numbers, addresses kept
 * only when non-empty, booleans coerced, document id strings or arrays kept when non-empty,
 * empty scalars dropped. Mirrors MyProfile's submit serialization. Returns only the keys
 * present in `fields`.
 */
export function serializeProfileValues(
  fields: ProfileField[],
  values: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const v = values[f.key];
    if (f.type === "boolean") out[f.key] = !!v;
    else if (f.type === "address") {
      if (v && !isEmptyProfileValue("address", v)) out[f.key] = v;
    } else if (f.type === "document") {
      if (Array.isArray(v)) {
        const ids = v.filter((x): x is string => typeof x === "string" && x.trim() !== "");
        if (ids.length > 0) out[f.key] = ids;
      } else if (typeof v === "string" && v.trim() !== "") {
        out[f.key] = v;
      }
    } else if (typeof v === "string" && v !== "") {
      out[f.key] = f.type === "number" ? Number(v) : v;
    }
  }
  return out;
}
