import { useCallback, useEffect, useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { ACTION_ITEMS_CHANGED } from "../nav/useActionItems";

type Conversation = components["schemas"]["Conversation"];
type InboxPage = components["schemas"]["InboxPage"];

export type InboxFilters = {
  kind?: Conversation["kind"];
  vessel?: string;
  application?: string;
  person?: string;
  unread?: boolean;
  q?: string;
};

/** inboxQuery drops the unset filters, so the server sees only what the viewer chose. */
export type InboxQuery = {
  kind?: Conversation["kind"];
  vessel?: string;
  application?: string;
  person?: string;
  unread?: boolean;
  q?: string;
  before?: string;
};

export function inboxQuery(f: InboxFilters, before?: string): InboxQuery {
  const out: InboxQuery = {};
  if (f.kind) out.kind = f.kind;
  if (f.vessel) out.vessel = f.vessel;
  if (f.application) out.application = f.application;
  if (f.person) out.person = f.person;
  if (f.unread) out.unread = true;
  const q = f.q?.trim();
  if (q) out.q = q;
  if (before) out.before = before;
  return out;
}

/** useDebounced gives `value` after it has not changed for `ms` milliseconds. */
export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/**
 * useConversations reads one inbox page by page: "personal" (/me/inbox) or "admin"
 * (/admin/inbox). A change of filters reads from the start again; `loadMore` reads the next
 * page with the server's cursor. A thread marked read elsewhere (ACTION_ITEMS_CHANGED) reads
 * the first page again.
 */
export function useConversations(area: "personal" | "admin", filters: InboxFilters, enabled = true) {
  const [items, setItems] = useState<Conversation[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const key = JSON.stringify(filters);

  const fetchPage = useCallback(
    async (before?: string): Promise<InboxPage> => {
      const query = inboxQuery(JSON.parse(key) as InboxFilters, before);
      // The admin inbox has no announcements and no application filter.
      const { kind, application, person, ...rest } = query;
      const res =
        area === "admin"
          ? await api.GET("/admin/inbox", {
              params: { query: { ...rest, person, kind: kind === "announcement" ? undefined : kind } },
            })
          : await api.GET("/me/inbox", { params: { query: { ...rest, kind, application } } });
      return (res.data as InboxPage | undefined) ?? { items: [] };
    },
    [area, key],
  );

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setItems(null);
    void fetchPage().then((p) => {
      if (!active) return;
      setItems(p.items);
      setNext(p.nextBefore ?? null);
    });
    const reload = () =>
      void fetchPage().then((p) => {
        if (!active) return;
        setItems(p.items);
        setNext(p.nextBefore ?? null);
      });
    window.addEventListener(ACTION_ITEMS_CHANGED, reload);
    return () => {
      active = false;
      window.removeEventListener(ACTION_ITEMS_CHANGED, reload);
    };
  }, [fetchPage, enabled]);

  const loadMore = useCallback(async () => {
    if (!next) return;
    setLoadingMore(true);
    try {
      const p = await fetchPage(next);
      setItems((cur) => [...(cur ?? []), ...p.items]);
      setNext(p.nextBefore ?? null);
    } finally {
      setLoadingMore(false);
    }
  }, [fetchPage, next]);

  return { items, hasMore: !!next, loadMore, loadingMore };
}

/**
 * pickerOptions collects the vessels and the permits named in the conversations seen so far,
 * for the vessel and permit filters. It merges into `prev`, so choosing a filter (which
 * narrows the list) never removes the other choices.
 */
export function pickerOptions(
  items: Conversation[],
  prev: { vessels: Map<string, string>; permits: Map<string, string> },
): { vessels: Map<string, string>; permits: Map<string, string> } {
  const vessels = new Map(prev.vessels);
  const permits = new Map(prev.permits);
  for (const c of items) {
    if (c.vesselId && c.vesselName) vessels.set(c.vesselId, c.vesselName);
    if (c.kind === "application" && c.applicationId) permits.set(c.applicationId, c.permitNumber ? `${c.title} · ${c.permitNumber}` : c.title);
  }
  return { vessels, permits };
}
