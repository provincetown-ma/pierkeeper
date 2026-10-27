import { useEffect, useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { usePageTitle } from "../usePageTitle";
import { PageShell } from "../ui/PageShell";
import { DetailGrid, DetailItem } from "../ui/DetailGrid";

type Entry = components["schemas"]["PublicWaitlistEntry"];
type PermitType = components["schemas"]["PublicWaitlistType"];
const absent = "Not published";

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
      if (!lists.length) setState("unavailable");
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
  return <PageShell title="Public waitlists" subtitle="Queue positions and published applicant details.">
    {types.length > 0 && <label className="mb-4 block text-sm">Waitlist
      <select className="ml-2 rounded-lg border p-2" value={selected} onChange={(event) => { setEntries([]); setState("loading"); setSelected(event.target.value); }}>
        {types.map((type) => <option key={type.id} value={type.id}>{type.name}</option>)}
      </select>
    </label>}
    {state === "loading" && <p role="status">Loading waitlist…</p>}
    {state === "unavailable" && <p>Public waitlist information is not available.</p>}
    {state === "error" && <p role="alert">The waitlist could not be loaded. Reload the page to try again.</p>}
    {state === "ready" && <>
      <p className="mb-4 text-sm text-slate-600">Deferrals count rejected mooring offers. Unanswered and expired offers do not count. Missing or withheld values show as “Not published”. Positions can have gaps where records are withheld.</p>
      {!entries.length && <p>No published entries.</p>}
      <div className="space-y-4">{entries.map((entry, index) => <DetailGrid key={`${selected}-${index}`} title={`Position ${entry.position}`}>
        <DetailItem label="First name">{entry.firstName ?? absent}</DetailItem>
        <DetailItem label="Last name">{entry.lastName ?? absent}</DetailItem>
        <DetailItem label="Town of residence">{entry.town ?? absent}</DetailItem>
        <DetailItem label="Vessel length (ft)">{entry.vesselLengthFt ?? absent}</DetailItem>
        <DetailItem label="Vessel draft (ft)">{entry.vesselDraftFt ?? absent}</DetailItem>
        <DetailItem label="Vessel weight (lb)">{entry.vesselWeightLb ?? absent}</DetailItem>
        <DetailItem label="Waitlist entry (UTC)">{entry.waitlistedAt ? <time dateTime={entry.waitlistedAt}>{new Date(entry.waitlistedAt).toLocaleString("en-US", { timeZone: "UTC", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })} UTC</time> : absent}</DetailItem>
        <DetailItem label="Deferrals">{entry.deferrals ?? absent}</DetailItem>
      </DetailGrid>)}</div>
    </>}
  </PageShell>;
}
