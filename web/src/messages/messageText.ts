// Words for messages to customers: the audience choices and the delivery states. Pure, so
// they are unit-tested.
import type { components } from "@harbor/core";
import { formatMoment } from "../lib/format";

export type Audience = components["schemas"]["Audience"];
export type BroadcastDelivery = components["schemas"]["BroadcastDelivery"];
export type ApplicantStatus = NonNullable<Audience["applicantStatuses"]>[number];
export type HolderStatus = NonNullable<Audience["holderStatuses"]>[number];

export const HOLDER_CHOICES: { value: HolderStatus; label: string }[] = [
  { value: "active", label: "Active" },
  { value: "expired", label: "Expired" },
  { value: "revoked", label: "Revoked" },
];

// The applicant choices group the application statuses the way a harbormaster thinks of them.
export const APPLICANT_CHOICES: { key: string; label: string; statuses: ApplicantStatus[] }[] = [
  { key: "review", label: "In review", statuses: ["submitted", "under_review", "awaiting_applicant", "approved", "proposed"] },
  { key: "waitlist", label: "On the waitlist", statuses: ["waitlisted", "offered"] },
];

export const CHANNEL_LABEL: Record<string, string> = { email: "Email", in_app: "In the app", sms: "Text" };

// hasAudience tells if the choice reaches anybody at all (the server refuses an empty one).
export function hasAudience(a: Audience): boolean {
  return !!(
    a.everyone || a.owesMoney || a.hasVessel ||
    a.permitTypeIds?.length || a.holderStatuses?.length || a.applicantStatuses?.length ||
    a.roles?.length || a.userIds?.length
  );
}

// toggle adds or removes values from a list, giving undefined for an empty list so the
// request carries no empty filter.
export function toggle<T>(list: T[] | undefined, values: T[], on: boolean): T[] | undefined {
  const rest = (list ?? []).filter((v) => !values.includes(v));
  const next = on ? [...rest, ...values] : rest;
  return next.length ? next : undefined;
}

// deliveryWords says what happened to one delivery, e.g. "Opened Sep 30, 2026, 3:04 PM".
export function deliveryWords(d: BroadcastDelivery, readAt?: string | null): string {
  if (d.status === "pending" || d.status === "sending") return "Sending…";
  if (d.status === "skipped") return `Not sent: ${d.detail || "no address"}`;
  if (d.status === "failed") return `Failed${d.detail ? `: ${d.detail}` : ""}`;
  if (d.channel === "in_app") return readAt ? `Read ${formatMoment(readAt)}` : "Not read yet";
  if (d.channel === "email") {
    if (d.bouncedAt) return `Bounced ${formatMoment(d.bouncedAt)}`;
    if (d.openedAt) return `Opened ${formatMoment(d.openedAt)}`;
    if (d.deliveredAt) return `Delivered ${formatMoment(d.deliveredAt)}`;
  }
  return "Sent";
}

export function deliveryTone(d: BroadcastDelivery): "good" | "bad" | "muted" {
  if (d.status === "failed" || d.bouncedAt) return "bad";
  if (d.status === "skipped" || d.status === "pending" || d.status === "sending") return "muted";
  return "good";
}

// channelsSentence: "email and in the app" for the confirmation.
export function channelsSentence(channels: string[]): string {
  const words = channels.map((c) => (CHANNEL_LABEL[c] ?? c).toLowerCase());
  if (words.length <= 1) return words[0] ?? "";
  return words.slice(0, -1).join(", ") + " and " + words[words.length - 1];
}
