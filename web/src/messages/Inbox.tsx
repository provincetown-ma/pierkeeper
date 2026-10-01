import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { formatMoment } from "../lib/format";
import { actionItemsChanged } from "../nav/useActionItems";
import { PageShell } from "../ui/PageShell";
import { Card } from "../ui/Card";
import { RowLink } from "../ui/RowLink";
import { Paragraphs } from "./Paragraphs";

type InboxMessage = components["schemas"]["InboxMessage"];

function useInbox() {
  const [rows, setRows] = useState<InboxMessage[] | null>(null);
  useEffect(() => {
    void api.GET("/me/messages").then(({ data }) => setRows((data as InboxMessage[]) ?? []));
  }, []);
  return rows;
}

// Inbox lists the messages the municipality sent to the person, newest first.
export function Inbox() {
  usePageTitle("Messages");
  const rows = useInbox();
  return (
    <PageShell title="Messages" subtitle="Messages from the harbormaster." maxWidth="max-w-3xl">
      {rows === null ? (
        <p className="text-sm text-slate-400">Loading…</p>
      ) : rows.length === 0 ? (
        <Card className="p-6 text-sm text-slate-500">No messages yet.</Card>
      ) : (
        <Card>
          <ul className="divide-y divide-slate-100">
            {rows.map((m) => (
              <RowLink key={m.id} to={`/account/messages/${m.id}`}>
                <div className="flex items-baseline justify-between gap-2">
                  <span className={`text-slate-800 ${m.readAt ? "" : "font-semibold"}`}>
                    {!m.readAt && <span className="mr-2 inline-block h-2 w-2 rounded-full bg-sky-500" aria-label="Unread" />}
                    {m.subject}
                  </span>
                  <span className="shrink-0 text-xs text-slate-500">{formatMoment(m.createdAt)}</span>
                </div>
                <div className="truncate text-sm text-slate-500">{m.body}</div>
              </RowLink>
            ))}
          </ul>
        </Card>
      )}
    </PageShell>
  );
}

// InboxMessagePage shows one message and marks it read, so the bell clears.
export function InboxMessagePage() {
  const { id = "" } = useParams();
  const rows = useInbox();
  const m = rows?.find((r) => r.id === id);
  usePageTitle(m?.subject ?? "Message");

  useEffect(() => {
    if (!m || m.readAt) return;
    void api.POST("/me/messages/{id}/read", { params: { path: { id } } }).then(() => actionItemsChanged());
  }, [m, id]);

  const back = { to: "/account/messages", label: "Messages" };
  if (rows === null) return <PageShell title="Message" backLink={back}><p className="text-sm text-slate-400">Loading…</p></PageShell>;
  if (!m) {
    return (
      <PageShell title="Message" backLink={back}>
        <Card className="p-6 text-sm text-slate-500">
          This message was not found. <Link to="/account/messages" className="underline">See all messages</Link>
        </Card>
      </PageShell>
    );
  }
  return (
    <PageShell title={m.subject} subtitle={`From the harbormaster · ${formatMoment(m.createdAt)}`} backLink={back} maxWidth="max-w-3xl">
      <Card className="p-6">
        <Paragraphs text={m.body} />
      </Card>
    </PageShell>
  );
}
