import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { formatMoment } from "../lib/format";
import { PageShell } from "../ui/PageShell";
import { Card } from "../ui/Card";
import { RowLink } from "../ui/RowLink";
import { CHANNEL_LABEL } from "./messageText";

type Broadcast = components["schemas"]["Broadcast"];

// deliverySummary: "12 sent · 1 failed · 2 not sent", or "Sending…".
export function deliverySummary(b: Broadcast): string {
  if (b.pending > 0) return `Sending… ${b.sent} of ${b.sent + b.pending + b.failed + b.skipped} done`;
  const parts = [`${b.sent} sent`];
  if (b.failed) parts.push(`${b.failed} failed`);
  if (b.skipped) parts.push(`${b.skipped} not sent`);
  return parts.join(" · ");
}

// AdminMessages lists the messages sent to customers, newest first.
export default function AdminMessages() {
  usePageTitle("Messages");
  const brand = useBrand();
  const [rows, setRows] = useState<Broadcast[] | null>(null);

  useEffect(() => {
    void api.GET("/admin/messages").then(({ data }) => setRows((data as Broadcast[]) ?? []));
  }, []);

  return (
    <PageShell title="Messages" subtitle="Email, notify in the app, or text any group of customers." maxWidth="max-w-4xl">
      <div className="mb-4">
        <Link to="/admin/messages/new" className="inline-block rounded-lg px-4 py-2 font-medium text-white" style={{ background: brand }}>
          New message
        </Link>
      </div>
      {rows === null ? (
        <p className="text-sm text-slate-400">Loading…</p>
      ) : rows.length === 0 ? (
        <Card className="p-6 text-sm text-slate-500">No messages sent yet.</Card>
      ) : (
        <Card>
          <ul className="divide-y divide-slate-100">
            {rows.map((b) => (
              <RowLink key={b.id} to={`/admin/messages/${b.id}`}>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium text-slate-800">{b.subject}</span>
                  <span className="text-xs text-slate-500">{formatMoment(b.createdAt)}</span>
                </div>
                <div className="text-sm text-slate-600">
                  {b.recipientCount} {b.recipientCount === 1 ? "person" : "people"} · {b.audienceSummary}
                </div>
                <div className="text-xs text-slate-500">
                  {b.channels.map((c) => CHANNEL_LABEL[c] ?? c).join(", ")} · {deliverySummary(b)} · by {b.senderEmail}
                </div>
              </RowLink>
            ))}
          </ul>
        </Card>
      )}
    </PageShell>
  );
}
