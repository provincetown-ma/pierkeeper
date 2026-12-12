import type { components } from "@harbor/core";
import type { HMRecord } from "./records";
import { formatDay, formatPeriod } from "./format";
import { queueWaitlist, waitlistRank } from "./queueLane";

type Application = components["schemas"]["Application"];
type Permit = components["schemas"]["Permit"];
type Charge = components["schemas"]["Charge"];

// A MyRecord is one of the person's own records as a card on My permits: the shared RecordCard
// shape (HMRecord) with a personal URL, plus what the card needs to let the person act.
export type MyRecord = {
  record: HMRecord;
  // The next step says what the person must do; `needsAction` colors it.
  needsAction: boolean;
  // An invoice with money owed on this record: the card offers "Pay $X".
  payInvoiceId?: string;
  waitlistedAt?: string | null;
  app?: Application;
  permit?: Permit;
};

// paymentStateForCharges describes a record's charges as one state, with the precedence the
// server's billing.StatusForLines uses: all void → void; any owed → open; else any paid → paid;
// else any refunded → refunded. A record with no charges is unbilled. Never infer it from the
// balance: unbilled, refunded and void all have a zero balance and none of them is paid.
export function paymentStateForCharges(charges: Pick<Charge, "status">[]): string {
  if (charges.length === 0) return "unbilled";
  const count = (s: string) => charges.filter((c) => c.status === s).length;
  if (count("void") === charges.length) return "void";
  if (count("owed") > 0) return "open";
  if (count("paid") > 0) return "paid";
  if (count("refunded") > 0) return "refunded";
  return "unbilled";
}

// The money of a record, from its own charges. The fee is the permit's owed and paid lines
// (the card processing fee and refunded/void lines excluded); the balance is every owed line.
function money_(charges: Charge[]) {
  const fee = charges.filter((c) => c.kind !== "convenience_fee" && (c.status === "owed" || c.status === "paid"));
  return {
    paymentState: charges.length ? paymentStateForCharges(charges) : undefined,
    feeCents: fee.length ? fee.reduce((n, c) => n + c.amountCents, 0) : null,
    paidCents: fee.filter((c) => c.status === "paid").reduce((n, c) => n + c.amountCents, 0),
    balanceCents: charges.filter((c) => c.status === "owed").reduce((n, c) => n + c.amountCents, 0),
    payInvoiceId: charges.find((c) => c.status === "owed" && c.invoiceId)?.invoiceId ?? undefined,
  };
}

// applicationNext is the next step of an application in progress, in the applicant's words.
function applicationNext(a: Application): { next: string; needsAction: boolean } {
  switch (a.status) {
    case "awaiting_applicant":
      return { next: "The harbormaster asked for more information. Reply below.", needsAction: true };
    case "proposed":
      return { next: "Accept or decline the proposed location.", needsAction: true };
    case "offered":
      return { next: "A spot is available. Accept or decline it.", needsAction: true };
    case "waitlisted": {
      const rank = waitlistRank(a.waitlistPosition, a.waitlistSize);
      return { next: `On the waitlist${rank ? ` (${rank})` : ""}.`, needsAction: false };
    }
    case "approved":
      return { next: "Approved. The harbormaster will issue your permit.", needsAction: false };
    case "rejected":
      return { next: "Not approved.", needsAction: false };
    case "withdrawn":
      return { next: "Withdrawn.", needsAction: false };
    case "granted":
      return { next: "", needsAction: false };
    default:
      return { next: "The harbormaster is reviewing your application.", needsAction: false };
  }
}

// permitNext is the next step for a permit, in the holder's words.
function permitNext(p: Permit, balanceCents: number): { next: string; needsAction: boolean } {
  // Money owed: the card's Pay button says it, so there is no line to repeat it.
  if (p.status === "active" && balanceCents > 0) return { next: "", needsAction: true };
  if (p.status === "active" && p.conditional) return { next: "Complete your profile to finalize this permit.", needsAction: true };
  if (p.status === "active" && !p.permitNumber) return { next: "The harbormaster will assign your permit number.", needsAction: false };
  if (p.status === "active") return { next: p.periodEnd ? `Valid until ${formatDay(p.periodEnd)}.` : "No expiry.", needsAction: false };
  if (p.status === "expired") return { next: p.periodEnd ? `Expired ${formatDay(p.periodEnd)}.` : "Expired.", needsAction: false };
  if (p.status === "revoked") return { next: "Revoked by the harbormaster.", needsAction: false };
  return { next: "", needsAction: false };
}

// myApplicationRecord builds the card for an application in progress.
export function myApplicationRecord(a: Application, charges: Charge[]): MyRecord {
  const m = money_(charges);
  const { next, needsAction } = applicationNext(a);
  const wl = queueWaitlist(a);
  return {
    record: {
      key: a.id,
      href: `/permits/${a.id}`,
      applicationId: a.id,
      who: "",
      typeName: a.permitTypeName ?? "Mooring",
      reference: a.reference ?? undefined,
      status: a.status,
      statusKind: "application",
      conditional: false,
      paymentState: m.paymentState,
      balanceCents: m.balanceCents,
      feeCents: m.feeCents,
      paidCents: m.paidCents,
      paymentFailed: false,
      year: a.reference ? a.reference.slice(0, 4) : null,
      lane: needsAction ? "action" : "waiting",
      next,
      waitlistPosition: wl?.position ?? null,
      waitlistSize: wl?.size ?? null,
      waitlistedAt: wl?.waitlistedAt ?? null,
      app: undefined,
    },
    needsAction,
    payInvoiceId: m.payInvoiceId,
    waitlistedAt: wl?.waitlistedAt ?? null,
    app: a,
  };
}

// myPermitRecord builds the card for a permit.
export function myPermitRecord(p: Permit, charges: Charge[]): MyRecord {
  const m = money_(charges);
  const { next, needsAction } = permitNext(p, m.balanceCents);
  return {
    record: {
      key: p.id,
      href: `/permits/${p.permitNumber || p.id}`,
      permitId: p.id,
      who: "",
      typeName: p.permitTypeName,
      permitNumber: p.permitNumber || undefined,
      status: p.status,
      statusKind: "permit",
      conditional: !!p.conditional,
      paymentState: m.paymentState,
      balanceCents: m.balanceCents,
      feeCents: m.feeCents,
      paidCents: m.paidCents,
      paymentFailed: false,
      year: (p.periodStart || p.periodEnd || "").slice(0, 4) || null,
      period: p.periodStart || p.periodEnd ? formatPeriod(p.periodStart, p.periodEnd) : undefined,
      periodStart: p.periodStart,
      periodEnd: p.periodEnd,
      spotLabel: p.spotLabel,
      lane: needsAction ? "action" : "done",
      next,
    },
    needsAction,
    payInvoiceId: m.payInvoiceId,
    permit: p,
  };
}
