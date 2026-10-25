import { useEffect, useMemo, useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { APPLICANT_CHOICES, HOLDER_CHOICES, toggle, type Audience } from "./messageText";

type PermitType = components["schemas"]["PermitType"];
type AdminUser = components["schemas"]["AdminUser"];

const box = "h-4 w-4 rounded-sm border-slate-300";

function Check({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (on: boolean) => void; hint?: string }) {
  return (
    <label className="flex items-start gap-2 text-sm text-slate-700">
      <input type="checkbox" className={`${box} mt-0.5`} checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {hint && <span className="block text-xs text-slate-500">{hint}</span>}
      </span>
    </label>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</legend>
      {children}
    </fieldset>
  );
}

// AudienceBuilder chooses who receives a message: everyone, or a group built from filters
// (every filter that is set must match), plus people picked by name.
export function AudienceBuilder({ value, onChange }: { value: Audience; onChange: (a: Audience) => void }) {
  const [types, setTypes] = useState<PermitType[]>([]);
  const [people, setPeople] = useState<AdminUser[]>([]);
  const [query, setQuery] = useState("");

  useEffect(() => {
    void api.GET("/admin/permit-types").then(({ data }) => setTypes(((data as PermitType[]) ?? []).filter((t) => t.active)));
    void api.GET("/admin/users", { params: { query: { role: "all" } } }).then(({ data }) =>
      setPeople(((data as AdminUser[]) ?? []).filter((u) => u.status === "active")),
    );
  }, []);

  const set = (patch: Partial<Audience>) => onChange({ ...value, ...patch });
  const picked = useMemo(() => new Set(value.userIds ?? []), [value.userIds]);
  const who = (u: AdminUser) => u.displayName || u.email;
  const q = query.trim().toLowerCase();
  const matches = q
    ? people.filter((u) => !picked.has(u.id) && (u.email.toLowerCase().includes(q) || (u.displayName ?? "").toLowerCase().includes(q))).slice(0, 8)
    : [];
  const mode = value.everyone ? "everyone" : "group";
  const holders = value.holderStatuses ?? [];
  const applicants = value.applicantStatuses ?? [];
  const role = value.roles?.length === 1 ? value.roles[0] : "all";

  return (
    <div className="space-y-4">
      <div role="radiogroup" aria-label="Who receives it" className="flex flex-wrap gap-2">
        {[
          { key: "everyone", label: "Everyone" },
          { key: "group", label: "Choose a group or people" },
        ].map((o) => (
          <label key={o.key} className={`cursor-pointer rounded-full border px-3 py-1 text-sm ${mode === o.key ? "border-slate-800 bg-slate-800 text-white" : "border-slate-300 text-slate-700"}`}>
            <input
              type="radio"
              name="audience-mode"
              className="sr-only"
              checked={mode === o.key}
              onChange={() => onChange(o.key === "everyone" ? { everyone: true } : { userIds: value.userIds })}
            />
            {o.label}
          </label>
        ))}
      </div>

      {mode === "everyone" ? (
        <p className="text-sm text-slate-500">Every active account at this municipality, residents and staff.</p>
      ) : (
        <div className="space-y-5">
          <p className="text-sm text-slate-500">A person must match every choice you make below. People you add by name always get it.</p>
          <div className="grid gap-5 sm:grid-cols-2">
            <Group title="Permit types">
              {types.length === 0 && <p className="text-sm text-slate-400">No permit types.</p>}
              {types.map((t) => (
                <Check
                  key={t.id}
                  label={t.name}
                  checked={(value.permitTypeIds ?? []).includes(t.id)}
                  onChange={(on) => set({ permitTypeIds: toggle(value.permitTypeIds, [t.id], on) })}
                />
              ))}
              <p className="text-xs text-slate-500">None checked = any permit type.</p>
            </Group>
            <div className="space-y-5">
              <Group title="Permit holders">
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {HOLDER_CHOICES.map((c) => (
                    <Check key={c.value} label={c.label} checked={holders.includes(c.value)}
                      onChange={(on) => set({ holderStatuses: toggle(value.holderStatuses, [c.value], on) })} />
                  ))}
                </div>
              </Group>
              <Group title="Applicants">
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {APPLICANT_CHOICES.map((c) => (
                    <Check key={c.key} label={c.label} checked={c.statuses.every((s) => applicants.includes(s))}
                      onChange={(on) => set({ applicantStatuses: toggle(value.applicantStatuses, c.statuses, on) })} />
                  ))}
                </div>
                <p className="text-xs text-slate-500">
                  With a permit type and no status checked, it goes to holders of an active permit.
                </p>
              </Group>
            </div>
          </div>

          <Group title="Also">
            <Check label="Owes money" hint="Has an unpaid charge." checked={!!value.owesMoney} onChange={(on) => set({ owesMoney: on || undefined })} />
            <Check label="Has a boat" hint="A boat is on record here: on an application, or a mooring permit." checked={!!value.hasVessel} onChange={(on) => set({ hasVessel: on || undefined })} />
            <label className="flex items-center gap-2 text-sm text-slate-700">
              Accounts
              <select
                className="rounded-sm border border-slate-300 px-2 py-1 text-sm"
                value={role}
                onChange={(e) => set({ roles: e.target.value === "all" ? undefined : [e.target.value as "admin" | "user"] })}
              >
                <option value="all">Residents and staff</option>
                <option value="user">Residents only</option>
                <option value="admin">Staff only</option>
              </select>
            </label>
          </Group>

          <Group title="People by name">
            {picked.size > 0 && (
              <ul className="flex flex-wrap gap-2" aria-label="People picked by name">
                {people.filter((u) => picked.has(u.id)).map((u) => (
                  <li key={u.id} className="flex items-center gap-1 rounded-full bg-slate-100 py-0.5 pl-3 pr-1 text-sm text-slate-700">
                    {who(u)}
                    <button type="button" aria-label={`Remove ${who(u)}`} className="rounded-full px-1.5 text-slate-500 hover:bg-slate-200"
                      onClick={() => set({ userIds: toggle(value.userIds, [u.id], false) })}>
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <input
              type="search"
              aria-label="Find a person by name or email"
              placeholder="Find a person by name or email"
              className="w-full rounded-sm border border-slate-300 px-3 py-1.5 text-sm"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {matches.length > 0 && (
              <ul className="divide-y divide-slate-100 rounded-sm border border-slate-200 bg-white">
                {matches.map((u) => (
                  <li key={u.id}>
                    <button type="button" className="w-full px-3 py-1.5 text-left text-sm hover:bg-slate-50"
                      onClick={() => { set({ userIds: toggle(value.userIds, [u.id], true) }); setQuery(""); }}>
                      {who(u)} {u.displayName && <span className="text-slate-500">· {u.email}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Group>
        </div>
      )}
    </div>
  );
}
