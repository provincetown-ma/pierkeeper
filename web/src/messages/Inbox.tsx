import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { formatMoment } from "../lib/format";
import { actionItemsChanged } from "../nav/useActionItems";
import { PageShell } from "../ui/PageShell";
import { Card } from "../ui/Card";
import { useBrand } from "../auth/ui";
import { ConversationList } from "./ConversationRow";
import { pickerOptions, useConversations, useDebounced, type InboxFilters } from "./useConversations";
import { Paragraphs } from "./Paragraphs";

type InboxMessage = components["schemas"]["InboxMessage"];

function useInbox() {
  const [rows, setRows] = useState<InboxMessage[] | null>(null);
  useEffect(() => {
    void api.GET("/me/messages").then(({ data }) => setRows((data as InboxMessage[]) ?? []));
  }, []);
  return rows;
}

const KIND_CHIPS: { key: InboxFilters["kind"]; label: string }[] = [
  { key: undefined, label: "All" },
  { key: "office", label: "Office" },
  { key: "application", label: "Permits" },
  { key: "vessel", label: "Vessels" },
  { key: "announcement", label: "Announcements" },
];

// Inbox lists every conversation the person has with the municipality: their permits and
// applications, their vessels, and the announcements. Unread first, then newest.
export function Inbox() {
  usePageTitle("Messages");
  const brand = useBrand();
  const [kind, setKind] = useState<InboxFilters["kind"]>(undefined);
  const [vessel, setVessel] = useState("");
  const [application, setApplication] = useState("");
  const [unread, setUnread] = useState(false);
  const [search, setSearch] = useState("");
  const q = useDebounced(search);
  const filters = useMemo<InboxFilters>(
    () => ({ kind, vessel: vessel || undefined, application: application || undefined, unread, q }),
    [kind, vessel, application, unread, q],
  );
  const { items, hasMore, loadMore, loadingMore } = useConversations("personal", filters);
  const [options, setOptions] = useState(() => ({ vessels: new Map<string, string>(), permits: new Map<string, string>() }));
  useEffect(() => {
    if (items) setOptions((prev) => pickerOptions(items, prev));
  }, [items]);

  return (
    <PageShell title="Messages" subtitle="Your conversations with the harbormaster." maxWidth="max-w-3xl">
      <Card className="mb-4">
        <Link
          to="/account/messages/office"
          className="flex items-center justify-between gap-4 p-4 hover:bg-slate-50 rounded-xl"
        >
          <div className="min-w-0">
            <div className="font-semibold text-slate-800">Harbormaster Office</div>
            <p className="text-sm text-slate-600">Send a direct message to the harbormaster&apos;s office.</p>
          </div>
          <span className="shrink-0 text-sm font-medium" style={{ color: brand }}>
            Open →
          </span>
        </Link>
      </Card>
      <div className="mb-4 space-y-3">
        <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
          {KIND_CHIPS.map((c) => {
            const active = kind === c.key;
            return (
              <button
                key={c.label}
                type="button"
                aria-pressed={active}
                onClick={() => setKind(c.key)}
                className={`rounded-full border px-3 py-1 text-sm ${active ? "text-white" : "text-slate-600 hover:bg-slate-50"}`}
                style={active ? { background: brand, borderColor: brand } : undefined}
              >
                {c.label}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="search"
            aria-label="Search messages"
            placeholder="Search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="min-w-48 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
          />
          {options.vessels.size > 0 && (
            <select aria-label="Vessel" value={vessel} onChange={(e) => setVessel(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm">
              <option value="">Every vessel</option>
              {[...options.vessels].map(([id, name]) => (
                <option key={id} value={id}>{name}</option>
              ))}
            </select>
          )}
          {options.permits.size > 0 && (
            <select aria-label="Permit" value={application} onChange={(e) => setApplication(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm">
              <option value="">Every permit</option>
              {[...options.permits].map(([id, name]) => (
                <option key={id} value={id}>{name}</option>
              ))}
            </select>
          )}
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={unread} onChange={(e) => setUnread(e.target.checked)} />
            Unread only
          </label>
        </div>
      </div>
      <ConversationList items={items} hasMore={hasMore} loadMore={loadMore} loadingMore={loadingMore} brand={brand} empty="No messages yet." />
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
