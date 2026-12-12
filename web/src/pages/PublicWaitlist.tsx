import { useEffect, useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { formatDay } from "../lib/format";
import { usePageTitle } from "../usePageTitle";
import { PageShell } from "../ui/PageShell";
import { DetailGrid, DetailItem } from "../ui/DetailGrid";

type Entry = components["schemas"]["PublicWaitlistEntry"];
type PermitType = components["schemas"]["PublicWaitlistType"];
const absent = "—";

export default function PublicWaitlist() {
  usePageTitle("Public waitlists");
  const [types, setTypes] = useState<PermitType[]>([]);
  const [selected, setSelected] = useState("");
  const [entries, setEntries] = useState<Entry[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "unavailable" | "error">("loading");
  useEffect(() => {
    let active = true;
    api.GET("/public/waitlists", { cache: "no-store" }).then(({ data, error, response }) => {
      if (!active) return;
      if (response.status === 404) { setState("unavailable"); return; }
      if (error || !data) { setState("error"); return; }
      const lists = data;
      setTypes(lists);
      setSelected(lists[0]?.id ?? "");
      if (!lists.length) setState("ready");
    }).catch(() => { if (active) setState("error"); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!selected) return;
    let active = true;
    setEntries([]);
    setState("loading");
    api.GET("/public/waitlist", { params: { query: { permitTypeId: selected } }, cache: "no-store" }).then(({ data, response }) => {
      if (!active) return;
      if (response.status === 404) { setState("unavailable"); return; }
      if (!data) { setState("error"); return; }
      setEntries(data);
      setState("ready");
    }).catch(() => { if (active) setState("error"); });
    return () => { active = false; };
  }, [selected]);
  return <PageShell title="Public waitlists" subtitle="Queue positions and waitlist entries.">
    {types.length > 0 && <label className="mb-4 block text-sm">Waitlist
      <select className="ml-2 rounded-lg border p-2" value={selected} onChange={(event) => { setEntries([]); setState("loading"); setSelected(event.target.value); }}>
        {types.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
      </select>
    </label>}
    {state === "loading" && <p role="status">Loading waitlist…</p>}
    {state === "unavailable" && <p>Public waitlist information is not available.</p>}
    {state === "error" && <p role="alert">The waitlist could not be loaded. Reload the page to try again.</p>}
    {state === "ready" && <>
      {!types.length ? <p>No active waitlists.</p> : <>
        <p className="mb-4 text-sm text-slate-600">Queue positions follow the date each applicant joined the waitlist. Positions have gaps when staff hide an entry.</p>
        {!entries.length && <p>No published entries.</p>}
        <div className="space-y-4">{entries.map((entry, index) => {
          const applicantName = entry.applicantName ?? ([entry.firstName, entry.lastName].filter(Boolean).join(" ") || null);
          const waitingSince = entry.waitingSince ?? entry.waitlistedAt ?? null;
          return <DetailGrid key={`${selected}-${entry.position}-${index}`} title={`Position ${entry.position}`}>
            <DetailItem label="Applicant name">{applicantName ?? absent}</DetailItem>
            <DetailItem label="Vessel name">{entry.vesselName ?? absent}</DetailItem>
            <DetailItem label="Vessel length (ft)">{entry.vesselLengthFt ?? absent}</DetailItem>
            <DetailItem label="Waiting since">{waitingSince ? <time dateTime={waitingSince}>{formatDay(waitingSince.slice(0, 10))}</time> : absent}</DetailItem>
          </DetailGrid>;
        })}</div>
      </>}
    </>}
  </PageShell>;
}
