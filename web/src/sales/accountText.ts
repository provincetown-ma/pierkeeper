import { money } from "../lib/format";

type AccountState = { allowed: boolean; limitCents: number | null; unpaidCents: number };

// accountLine says where a customer's account stands, for the counter: what they owe on it
// (billed or not; the limit counts both) and the limit.
export function accountLine(a: AccountState): string {
  if (!a.allowed) return a.unpaidCents > 0 ? `Cannot buy on account (still owes ${money(a.unpaidCents)} on it)` : "Cannot buy on account";
  if (a.limitCents == null) return `On account: ${money(a.unpaidCents)} (no limit)`;
  return `On account: ${money(a.unpaidCents)} of ${money(a.limitCents)}`;
}

// purchasesLine says what a resident has bought on account and not been billed for yet.
export function purchasesLine(cents: number, count: number): string {
  return `On account: ${money(cents)} · ${count} ${count === 1 ? "purchase" : "purchases"}`;
}
