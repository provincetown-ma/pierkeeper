import { useEffect, useState } from "react";
import { Link } from "react-router";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { PageShell } from "../ui/PageShell";
import { StateBadge, formatDay } from "./shared";

type Overview = components["schemas"]["ComplianceOverview"];

// The Overview (#266): every requirement of the security program and its state today. A
// reminder email links here. Late items come first, then the ones not done, then due soon.
export default function ComplianceOverview() {
  usePageTitle("Compliance");
  const [data, setData] = useState<Overview | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    void api.GET("/admin/compliance/overview").then(({ data, error }) => {
      if (error || !data) setFailed(true);
      else setData(data);
    });
  }, []);

  const open = data?.items.filter((it) => it.state !== "ok") ?? [];
  return (
    <PageShell
      title="Compliance"
      subtitle="The company's security program under 201 CMR 17.00. Each line is one requirement and what to do next."
      maxWidth="max-w-4xl"
    >
      {failed && <p className="text-sm text-red-700">The overview could not be loaded. Reload the page to try again.</p>}
      {data && (
        <>
          <p className="mb-4 text-sm text-slate-600">
            {open.length === 0 ? "Everything is current." : `${open.length} of ${data.items.length} requirements need a super user.`}
          </p>
          <ul className="divide-y rounded-xl border bg-white">
            {data.items.map((it) => (
              <li key={it.key} className="flex flex-col gap-1 px-4 py-3 sm:flex-row sm:items-start sm:gap-4">
                <div className="sm:w-24 shrink-0"><StateBadge state={it.state} /></div>
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-slate-800">{it.title}</div>
                  {it.action && <div className="text-sm text-slate-600">{it.action}</div>}
                  {it.dueOn && <div className="text-xs text-slate-500">Due {formatDay(it.dueOn)}</div>}
                </div>
                <Link to={it.link} className="text-sm font-medium text-sky-700 hover:underline sm:shrink-0">
                  Open <span className="sr-only">{it.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </PageShell>
  );
}
