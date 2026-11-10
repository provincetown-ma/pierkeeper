import type { AddressValue } from "../ui/DynamicField";

// Display helpers for a person's data (profile, vessel, insurance), shared by every page that
// shows it: the person's own pages, the user admin page and the permit record in both modes.

/** Title-case a snake_case field key: "hull_color" → "Hull Color". */
export function humanizeKey(key: string): string {
  return key
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

/** Any stored value as display text: "—" when empty, Yes/No for a boolean. */
export function formatValue(v: unknown): string {
  if (v == null || v === "") return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** An address object on one line, comma-joined: "1 Main St, Provincetown, MA, 02657". */
export function formatAddress(v: unknown): string {
  const a = (v as AddressValue | undefined) ?? {};
  const parts = [a.street, a.street2, a.city, a.state, a.zip]
    .map((p) => (typeof p === "string" ? p.trim() : ""))
    .filter(Boolean);
  return parts.length ? parts.join(", ") : "—";
}

/** A profile value of the given field type as display text. */
export function formatProfileValue(type: string, v: unknown, key?: string): string {
  if (type === "address") return formatAddress(v);
  if (key === "phone" && typeof v === "string") return formatPhone(v) || "—";
  return formatValue(v);
}

/** True when a YYYY-MM-DD date is before today. */
export function isPast(date: string | null | undefined): boolean {
  return !!date && date < new Date().toISOString().slice(0, 10);
}

import { formatPhone } from "../lib/phone";

type PersonContact = { displayName?: string | null; email?: string | null; phone?: string | null };

/** The name a list shows for a person: name, then email, then phone. A person may have no email. */
export function personLabel(p: PersonContact): string {
  return p.displayName || p.email || formatPhone(p.phone) || "Unnamed";
}

/** The quieter second line: the contact details that the label does not already show. */
export function personSubline(p: PersonContact): string {
  const label = personLabel(p);
  return [p.email, formatPhone(p.phone)].filter((c): c is string => !!c && c !== label).join(" · ");
}
