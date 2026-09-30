import type { components } from "@harbor/core";
import type { HMRecord } from "./records";

type Invoice = components["schemas"]["Invoice"];

// The person page's record tabs. A record can be in more than one: an active permit with money
// owed is both Active and Pending, because both are true.
export type RecordTab = "pending" | "active" | "expired";

const IN_PROGRESS = new Set(["submitted", "under_review", "approved", "awaiting_applicant", "proposed", "waitlisted", "offered"]);

// recordTabs says which tabs a record belongs to.
//   pending — something is outstanding: an application in progress, or a permit with money
//             owed, no permit number yet, or a conditional profile.
//   active  — an active permit.
//   expired — finished: an expired or revoked permit, a rejected or withdrawn application.
export function recordTabs(r: HMRecord): RecordTab[] {
  const tabs: RecordTab[] = [];
  if (r.statusKind === "application") {
    if (IN_PROGRESS.has(r.status)) tabs.push("pending");
    else if (r.status === "rejected" || r.status === "withdrawn") tabs.push("expired");
    return tabs;
  }
  if (r.status === "active") {
    tabs.push("active");
    const outstanding = r.paymentState === "open" || r.balanceCents > 0 || !r.permitNumber || r.conditional || r.paymentFailed;
    if (outstanding) tabs.push("pending");
  } else {
    tabs.push("expired");
  }
  return tabs;
}

// The invoice tabs. Due = open with money owed; Paid = settled; All = every invoice (void and
// refunded ones included, so nothing is ever unreachable).
export type InvoiceTab = "due" | "paid" | "all";

export function invoiceInTab(inv: Pick<Invoice, "status" | "balanceCents">, tab: InvoiceTab): boolean {
  if (tab === "due") return inv.status === "open" && inv.balanceCents > 0;
  if (tab === "paid") return inv.status === "paid";
  return true;
}

// invoiceInDates keeps an invoice issued between `from` and `to` (YYYY-MM-DD, both inclusive,
// either may be empty). It compares calendar days in the reader's time zone, like the page shows.
export function invoiceInDates(issuedAt: string, from: string, to: string): boolean {
  const d = new Date(issuedAt);
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
}
