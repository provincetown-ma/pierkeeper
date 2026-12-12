import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { ACTION_ITEMS_CHANGED } from "../nav/useActionItems";
import { StateGlyph, type TidelineState } from "../tideline/StateGlyph";
import { formatMoment } from "../lib/format";

type ActionItem = components["schemas"]["ActionItem"];

type DeskCategory = "all" | "applications" | "messages" | "patons" | "invoices";

const CATEGORIES: { key: DeskCategory; label: string }[] = [
  { key: "all", label: "All" },
  { key: "applications", label: "Applications" },
  { key: "messages", label: "Messages" },
  { key: "patons", label: "PATON alerts" },
  { key: "invoices", label: "Invoices" },
];

function categoryForKind(kind: string): Exclude<DeskCategory, "all"> {
  switch (kind) {
    case "message":
    case "vessel_message":
      return "messages";
    case "paton_alert":
      return "patons";
    case "invoice_overdue":
      return "invoices";
    default:
      return "applications";
  }
}

function categoryLabel(cat: Exclude<DeskCategory, "all">): string {
  switch (cat) {
    case "applications":
      return "Application";
    case "messages":
      return "Message";
    case "patons":
      return "PATON alert";
    case "invoices":
      return "Invoice";
  }
}

function glyphStateForKind(kind: string): TidelineState {
  switch (kind) {
    case "paton_alert":
    case "payment_failed":
    case "invoice_overdue":
    case "renewal":
      return "lapses_soon";
    case "message":
    case "vessel_message":
      return "asked_for";
    default:
      return "offered";
  }
}

function deskHref(href: string): string {
  return href.startsWith("/admin/") ? "/console/" + href.slice("/admin/".length) : href;
}

export default function AdminDesk() {
  usePageTitle("Needs you");
  const navigate = useNavigate();
  const [items, setItems] = useState<ActionItem[]>([]);
  const [count, setCount] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);
  const [category, setCategory] = useState<DeskCategory>("all");

  const load = useCallback(async () => {
    setError(false);
    try {
      const { data, response } = await api.GET("/admin/action-items");
      if (!response.ok || !data) throw new Error("failed");
      setItems(data.items ?? []);
      setCount(data.count ?? 0);
    } catch {
      setError(true);
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const reload = () => void load();
    window.addEventListener(ACTION_ITEMS_CHANGED, reload);
    window.addEventListener("focus", reload);
    return () => {
      window.removeEventListener(ACTION_ITEMS_CHANGED, reload);
      window.removeEventListener("focus", reload);
    };
  }, [load]);

  const counts = useMemo(() => {
    const map: Record<DeskCategory, number> = {
      all: items.length,
      applications: 0,
      messages: 0,
      patons: 0,
      invoices: 0,
    };
    for (const item of items) {
      map[categoryForKind(item.kind)] += 1;
    }
    return map;
  }, [items]);

  const visible = useMemo(
    () => (category === "all" ? items : items.filter((item) => categoryForKind(item.kind) === category)),
    [items, category],
  );

  return (
    <main className="tideline-surface tideline-type min-h-full p-4 sm:p-6">
      <div className="mx-auto max-w-5xl space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="tideline-tabular text-2xl font-semibold tracking-tight text-tideline-abyss">
              {`Needs you · ${count}`}
            </h1>
            <p className="mt-1 text-sm text-tideline-slate">
              Decisions waiting for the harbormaster, with recent history next to each action.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate("/")}
            className="rounded-full border border-tideline-line bg-tideline-paper px-4 py-2 text-sm font-medium text-tideline-abyss hover:bg-tideline-deep focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta"
          >
            Return to live chart
          </button>
        </header>

        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter items">
          {CATEGORIES.map((c) => {
            const active = category === c.key;
            return (
              <button
                key={c.key}
                type="button"
                aria-pressed={active}
                onClick={() => setCategory(c.key)}
                className={`tideline-tabular rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "border-tideline-magenta bg-tideline-magenta text-white"
                    : "border-tideline-line bg-tideline-paper text-tideline-slate hover:bg-tideline-deep hover:text-tideline-abyss"
                }`}
              >
                {`${c.label} · ${counts[c.key]}`}
              </button>
            );
          })}
        </div>

        {!loaded ? (
          <p role="status" className="text-sm text-tideline-muted">
            Loading items…
          </p>
        ) : error ? (
          <div role="alert" className="rounded-xl border border-tideline-line bg-tideline-paper p-5 text-sm text-tideline-abyss">
            <p>Could not load your action items.</p>
            <button
              type="button"
              onClick={() => void load()}
              className="mt-2 font-medium text-tideline-magenta underline hover:text-tideline-magenta-hover"
            >
              Retry
            </button>
          </div>
        ) : visible.length === 0 ? (
          <div className="rounded-xl border border-tideline-line bg-tideline-paper p-6 text-sm text-tideline-slate">
            Nothing needs you right now.
          </div>
        ) : (
          <ul className="space-y-3" aria-label="Items needing action">
            {visible.map((item, idx) => {
              const cat = categoryForKind(item.kind);
              const history = item.history && item.history.length > 0
                ? item.history
                : [{ at: item.at, summary: item.detail }];
              return (
                <li
                  key={`${item.kind}-${item.href}-${idx}`}
                  className="grid gap-4 rounded-xl border border-tideline-line bg-tideline-paper p-4 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <StateGlyph state={glyphStateForKind(item.kind)} label={categoryLabel(cat)} size="sm" />
                      <span className="tideline-tabular text-xs text-tideline-muted">
                        {formatMoment(item.at)}
                      </span>
                    </div>
                    <h2 className="text-base font-semibold text-tideline-abyss">{item.title}</h2>
                    {item.detail && <p className="text-sm text-tideline-slate">{item.detail}</p>}
                    <div className="pt-1">
                      <Link
                        to={deskHref(item.href)}
                        className="inline-flex items-center rounded-lg bg-tideline-magenta px-3 py-1.5 text-xs font-semibold text-white hover:bg-tideline-magenta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta"
                      >
                        Open →
                      </Link>
                    </div>
                  </div>
                  <div className="border-t border-tideline-line pt-3 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-tideline-muted">History</p>
                    <ul className="mt-1.5 space-y-1.5">
                      {history.map((h, hIdx) => (
                        <li key={hIdx} className="text-xs text-tideline-slate">
                          <span className="tideline-tabular font-medium text-tideline-abyss">
                            {formatMoment(h.at)}
                          </span>
                          {" — "}
                          <span>{h.summary}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </main>
  );
}
