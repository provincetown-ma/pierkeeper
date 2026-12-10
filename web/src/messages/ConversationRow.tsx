import type { components } from "@harbor/core";
import { formatMoment } from "../lib/format";
import { RowLink } from "../ui/RowLink";
import { PersonAvatar } from "../people/PersonAvatar";
import { Card } from "../ui/Card";

type Conversation = components["schemas"]["Conversation"];

const KIND_LABEL: Record<Conversation["kind"], string> = {
  application: "Permit",
  vessel: "Vessel",
  office: "Office",
  announcement: "Announcement",
};

/**
 * ConversationRow is one conversation in an inbox, in both areas: the unread dot, the title,
 * who wrote last, the last message, the time, and "Needs your reply". The whole row opens the
 * conversation in the viewer's own area (the server gives the link). The admin inbox also shows
 * the resident (`showPerson`).
 */
export function ConversationRow({ c, showPerson, brand }: { c: Conversation; showPerson?: boolean; brand: string }) {
  const person = c.counterpartName || "";
  return (
    <RowLink to={c.link}>
      <div className="flex items-start gap-3">
        {showPerson && person && <PersonAvatar name={person} photoUrl={null} brand={brand} size="sm" />}
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            <span className={`truncate text-slate-800 ${c.unread ? "font-semibold" : ""}`}>
              {c.unread && <span className="mr-2 inline-block h-2 w-2 rounded-full bg-sky-500" aria-label="Unread" />}
              {showPerson && person && <span>{person} · </span>}
              {c.title}
            </span>
            <span className="shrink-0 text-xs text-slate-500">{formatMoment(c.lastAt)}</span>
          </div>
          <div className="flex flex-wrap items-baseline gap-2 text-sm">
            <span className="text-xs uppercase tracking-wide text-slate-400">{KIND_LABEL[c.kind]}</span>
            {c.needsReply && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">Needs your reply</span>
            )}
          </div>
          <div className="truncate text-sm text-slate-500">
            {c.lastFromName && <span className="text-slate-600">{c.lastFromName}: </span>}
            {c.lastSnippet}
          </div>
        </div>
      </div>
    </RowLink>
  );
}

// ConversationList draws an inbox page: the rows and "Load more". Shared by both inboxes.
export function ConversationList({
  items,
  hasMore,
  loadMore,
  loadingMore,
  brand,
  empty,
  showPerson,
}: {
  items: Conversation[] | null;
  hasMore: boolean;
  loadMore: () => Promise<void>;
  loadingMore: boolean;
  brand: string;
  empty: string;
  showPerson?: boolean;
}) {
  if (items === null) return <p className="text-sm text-slate-400">Loading…</p>;
  if (items.length === 0) return <Card className="p-6 text-sm text-slate-500">{empty}</Card>;
  return (
    <div className="space-y-3">
      <Card>
        <ul aria-label="Conversations" className="divide-y divide-slate-100">
          {items.map((c) => (
            <ConversationRow key={`${c.kind}-${c.id}`} c={c} brand={brand} showPerson={showPerson} />
          ))}
        </ul>
      </Card>
      {hasMore && (
        <button type="button" onClick={() => void loadMore()} disabled={loadingMore} className="text-sm font-medium underline text-slate-600">
          {loadingMore ? "Loading…" : "Load more"}
        </button>
      )}
    </div>
  );
}
