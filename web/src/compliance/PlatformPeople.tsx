import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { formatPhone } from "../lib/phone";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";

type Person = components["schemas"]["PlatformPerson"];
type Pending = { id: string; kind: "revoke" | "deactivate" };

// Super users (#266): find an account, give or remove the super user role, deactivate or
// reactivate it. The server enforces the rules (own role, last super user, the program's
// people) and says why; the page shows that message.
export default function PlatformPeople() {
  usePageTitle("Super users");
  const flash = useFlash();
  const { me } = useAuth();
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState("");
  const [rows, setRows] = useState<Person[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);

  const load = useCallback(async (q: string) => {
    const { data } = await api.GET("/admin/platform/people", { params: { query: q ? { q } : {} } });
    setRows(data ?? []);
    setSearched(q);
  }, []);

  useEffect(() => {
    void load("");
  }, [load]);

  function search(e: FormEvent) {
    e.preventDefault();
    setPending(null);
    void load(query.trim());
  }

  async function setRole(p: Person, superUser: boolean) {
    setBusy(p.id);
    await apiCall(() => api.PUT("/admin/platform/people/{id}/super-user", { params: { path: { id: p.id } }, body: { superUser } }), {
      flash,
      success: superUser ? `${p.name} is now a super user. They get an email that says so.` : `${p.name} is no longer a super user.`,
      onSuccess: () => void load(searched),
    });
    setBusy(null);
    setPending(null);
  }

  async function setStatus(p: Person, status: "active" | "deactivated") {
    setBusy(p.id);
    await apiCall(() => api.PUT("/admin/platform/people/{id}/status", { params: { path: { id: p.id } }, body: { status } }), {
      flash,
      success: status === "deactivated" ? `${p.name} is blocked from HarborMaster. They cannot sign in anywhere.` : `${p.name}'s account is active again.`,
      onSuccess: () => void load(searched),
    });
    setBusy(null);
    setPending(null);
  }

  return (
    <PageShell
      title="Super users"
      subtitle="Super users manage the municipalities, the other super users and the security program. Search for an account to change its access."
      maxWidth="max-w-3xl"
    >
      <form onSubmit={search} role="search" className="mb-6 flex gap-2">
        <label className="flex-1">
          <span className="sr-only">Email or name</span>
          <input
            type="search"
            value={query}
            maxLength={100}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Email or name"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 outline-hidden focus:ring-2 focus:ring-slate-400"
          />
        </label>
        <Button>Search</Button>
      </form>

      <h2 className="mb-2 text-sm font-semibold text-slate-700">{searched ? `Accounts that match "${searched}"` : "Current super users"}</h2>
      <ul className="divide-y rounded-xl border bg-white">
        {rows?.map((p) => {
          const self = me?.email.toLowerCase() === p.email.toLowerCase(); // me.id is a membership id at a municipality
          const confirming = pending?.id === p.id ? pending.kind : null;
          return (
            <li key={p.id} className="px-4 py-3">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="font-medium text-slate-800">
                    {p.name}
                    {self && <span className="ml-2 text-xs text-slate-500">(you)</span>}
                  </div>
                  <div className="truncate text-sm text-slate-500">{p.email || formatPhone(p.phone)}</div>
                  <div className="mt-1 flex gap-2 text-xs">
                    {p.superUser && <span className="rounded-full bg-violet-100 px-2 py-0.5 text-violet-800">Super user</span>}
                    {p.status === "deactivated" && <span className="rounded-full bg-slate-200 px-2 py-0.5 text-slate-700">Blocked</span>}
                  </div>
                </div>
                {!confirming && (
                  <div className="flex flex-wrap gap-2">
                    {p.superUser ? (
                      <Button variant="secondary" size="sm" disabled={busy === p.id || self} onClick={() => setPending({ id: p.id, kind: "revoke" })}>
                        Remove super user role
                      </Button>
                    ) : (
                      p.status === "active" && (
                        <Button size="sm" disabled={busy === p.id} onClick={() => void setRole(p, true)}>Make super user</Button>
                      )
                    )}
                    {p.status === "active" ? (
                      <Button variant="secondary" size="sm" disabled={busy === p.id || self} onClick={() => setPending({ id: p.id, kind: "deactivate" })}>
                        Block from HarborMaster
                      </Button>
                    ) : (
                      <Button variant="secondary" size="sm" disabled={busy === p.id} onClick={() => void setStatus(p, "active")}>Unblock</Button>
                    )}
                  </div>
                )}
              </div>
              {confirming && (
                <div role="group" aria-label="Confirm" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
                  <p className="mb-2">
                    {confirming === "revoke"
                      ? `Remove ${p.name}'s super user role? They keep their account but lose the platform console.`
                      : `Block ${p.name} from HarborMaster? They cannot sign in at any municipality until you unblock them.`}
                  </p>
                  <div className="flex gap-2">
                    <Button size="sm" disabled={busy === p.id} onClick={() => void (confirming === "revoke" ? setRole(p, false) : setStatus(p, "deactivated"))}>
                      {confirming === "revoke" ? "Remove the role" : "Block from HarborMaster"}
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => setPending(null)}>Cancel</Button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
        {rows?.length === 0 && (
          <li className="px-4 py-3 text-sm text-slate-500">
            {searched ? "No account matches. The person must create an account first." : "No super users."}
          </li>
        )}
      </ul>
    </PageShell>
  );
}
