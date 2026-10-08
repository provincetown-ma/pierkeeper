import { money } from "../lib/format";

// balanceButton says what the resident bar's balance button shows, or null for no button.
// Money due now comes first (amber); with nothing due, account purchases not billed yet show
// quietly, because they are not due until the harbormaster bills them.
export function balanceButton(dueCents: number, unbilledCents: number): { text: string; label: string; due: boolean } | null {
  if (dueCents > 0) {
    return { text: `${money(dueCents)} due`, label: `Balance due ${money(dueCents)}. See your payments.`, due: true };
  }
  if (unbilledCents > 0) {
    return { text: `${money(unbilledCents)} on account`, label: `${money(unbilledCents)} on account, billed later. See your payments.`, due: false };
  }
  return null;
}
