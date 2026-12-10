import type { components } from "@harbor/core";

export type FactorKind = components["schemas"]["FactorKind"];

// The name of each kind of second factor. One word for one meaning on every page.
export const FACTOR_KIND_LABEL: Record<FactorKind, string> = {
  passkey: "Passkey",
  totp: "Authenticator app",
  email: "Email codes",
};

// factorKindsText says which kinds of second factor a person has, for an admin list (#635).
// It never shows a label or a secret.
export function factorKindsText(kinds?: readonly FactorKind[] | null): string {
  if (!kinds || kinds.length === 0) return "No two-factor";
  return "Two-factor: " + kinds.map((k) => FACTOR_KIND_LABEL[k]).join(", ");
}
