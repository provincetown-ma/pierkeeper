import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useBrand } from "../auth/ui";
import { formatMoment } from "../lib/format";
import { PageShell } from "../ui/PageShell";
import { Card } from "../ui/Card";
import { RowLink } from "../ui/RowLink";
import { Tabs } from "../ui/Tabs";
import { useAuth } from "../auth/AuthProvider";
import { can, PERMISSION_SEND_MESSAGES } from "../auth/permissions";
import { ChosenCustomer, CustomerSearch } from "../people/CustomerPicker";
import { CHANNEL_LABEL } from "./messageText";
import { ConversationList } from "./ConversationRow";
import { pickerOptions, useConversations, useDebounced, type InboxFilters } from "./useConversations";

type Broadcast = components["schemas"]["Broadcast"];

// deliverySummary: "12 sent · 1 failed · 2 not sent", or "Sending…".
export function deliverySummary(b: Broadcast): string {
  if (b.pending > 0) return `Sending… ${b.sent} of ${b.sent + b.pending + b.failed + b.skipped} done`;
  const parts = [`${b.sent} sent`];
  if (b.failed) parts.push(`${b.failed} failed`);
  if (b.skipped) parts.push(`${b.skipped} not sent`);
  return parts.join(" · ");
}

type AdminUser = components["schemas"]["AdminUser"];
type Tab = "conversations" | "groups";

// AdminMessages is the admin inbox in two tabs: Conversations (every resident thread at the
// municipality, for every admin) and Sent to groups (the broadcasts; only with the
// messages.send permission).
export default function AdminMessages() {
  usePageTitle("Messages");
  const brand = useBrand();
  const { me, loading } = useAuth();
  const mayBroadcast = can(me, PERMISSION_SEND_MESSAGES);
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get("tab") === "groups" && mayBroadcast ? "groups" : "conversations";
  const tabs: { key: Tab; label: string }[] = [
    { key: "conversations", label: "Conversations" },
    ...(mayBroadcast ? [{ key: "groups" as const, label: "Sent to groups" }] : []),
  ];

  return (
    <PageShell title="Messages" subtitle="Conversations with residents, and messages sent to groups." maxWidth="max-w-4xl">
      <div className="mb-4">
        <Tabs
          label="Messages"
          tabs={tabs}
          value={tab}
          brand={brand}
          onChange={(k) => setParams(k === "conversations" ? {} : { tab: k }, { replace: true })}
        />
      </div>
      {/* Wait for the signed-in state: the tabs depend on the permission. */}
      {loading ? (
        <p className="text-sm text-slate-400">Loading…</p>
      ) : tab === "conversations" ? (
        <Conversations brand={brand} />
      ) : (
        <SentToGroups brand={brand} />
      )}
    </PageShell>
  );
}

// Conversations lists every application, vessel, and office thread at the municipality.
function Conversations({ brand }: { brand: string }) {
  const [kind, setKind] = useState<"" | "application" | "vessel" | "office">("");
  const [person, setPerson] = useState<AdminUser | null>(null);
  const [vessel, setVessel] = useState("");
  const [unread, setUnread] = useState(false);
  const [search, setSearch] = useState("");
  const [users, setUsers] = useState<AdminUser[]>([]);
  const q = useDebounced(search);
  const filters = useMemo<InboxFilters>(
    () => ({ kind: kind || undefined, person: person?.id, vessel: vessel || undefined, unread, q }),
    [kind, person, vessel, unread, q],
  );
  const { items, hasMore, loadMore, loadingMore } = useConversations("admin", filters);
  const [options, setOptions] = useState(() => ({ vessels: new Map<string, string>(), permits: new Map<string, string>() }));
  useEffect(() => {
    if (items) setOptions((prev) => pickerOptions(items, prev));
  }, [items]);
  useEffect(() => {
    void api.GET("/admin/users", { params: { query: { role: "all" } } }).then(({ data }) => setUsers((data as AdminUser[] | undefined) ?? []));
  }, []);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          aria-label="Search conversations"
          placeholder="Search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="min-w-48 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
        />
        <select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm">
          <option value="">All conversations</option>
          <option value="application">Permits</option>
          <option value="vessel">Vessels</option>
          <option value="office">Office</option>
        </select>
        {options.vessels.size > 0 && (
          <select aria-label="Vessel" value={vessel} onChange={(e) => setVessel(e.target.value)} className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm">
            <option value="">Every vessel</option>
            {[...options.vessels].map(([id, name]) => (
              <option key={id} value={id}>{name}</option>
            ))}
          </select>
        )}
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={unread} onChange={(e) => setUnread(e.target.checked)} />
          Unread only
        </label>
      </div>
      <div className="max-w-md">
        <div className="mb-1 text-sm font-medium text-slate-700">Person</div>
        {person ? (
          <ChosenCustomer customer={person} onChange={() => setPerson(null)} />
        ) : (
          <CustomerSearch users={users} onPick={setPerson} brand={brand} autoFocus={false} />
        )}
      </div>
      <ConversationList
        items={items}
        hasMore={hasMore}
        loadMore={loadMore}
        loadingMore={loadingMore}
        brand={brand}
        empty="No conversations yet."
        showPerson
      />
    </div>
  );
}

// SentToGroups lists the messages sent to groups of customers, newest first.
function SentToGroups({ brand }: { brand: string }) {
  const [rows, setRows] = useState<Broadcast[] | null>(null);

  useEffect(() => {
    void api.GET("/admin/messages").then(({ data }) => setRows((data as Broadcast[]) ?? []));
  }, []);

  return (
    <div>
      <p className="mb-3 text-sm text-slate-500">Email, notify in the app, or text any group of customers.</p>
      <div className="mb-4">
        <Link to="/console/messages/new" className="inline-block rounded-lg px-4 py-2 font-medium text-white" style={{ background: brand }}>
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
              <RowLink key={b.id} to={`/console/messages/${b.id}`}>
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
    </div>
  );
}
