import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { FieldError } from "../lib/formErrors";
import { formatPhone } from "../lib/phone";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { selectClass } from "./shared";

type Person = components["schemas"]["PlatformPerson"];
type Pending = { id: string; kind: "revoke" | "deactivate" };

const roleLabel = { responsible: "responsible person", backup: "backup" } as const;

// Super users (#266): find an account, give or remove the super user role, deactivate or
// reactivate it. The server enforces the rules (own role, last super user, the program's
// people) and says why; the page shows that message. When the person is the program's
// responsible person or backup, the confirm step asks for the new person, and the server
// names them and makes the change in one step. The user never has to leave the page.
export default function PlatformPeople() {
  usePageTitle("Super users");
  const flash = useFlash();
  const { me } = useAuth();
  const [query, setQuery] = useState("");
  const [searched, setSearched] = useState("");
  const [rows, setRows] = useState<Person[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [supers, setSupers] = useState<Person[]>([]); // the current super users: the people who can take a program role
  const [replacementId, setReplacementId] = useState("");
  const [replacementError, setReplacementError] = useState<string | undefined>();

  const load = useCallback(async (q: string) => {
    const [found, current] = await Promise.all([
      api.GET("/admin/platform/people", { params: { query: q ? { q } : {} } }),
      q ? api.GET("/admin/platform/people", { params: { query: {} } }) : null,
    ]);
    setRows(found.data ?? []);
    setSupers((current ?? found).data ?? []);
    setSearched(q);
  }, []);

  function confirm(next: Pending | null) {
    setPending(next);
    setReplacementId("");
    setReplacementError(undefined);
  }

  // A refusal on replacementId shows under the choice of the new person, not as a flash.
  const onReplacementError = (_status: number, body?: unknown) => {
    if (serverField(body) !== "replacementId") return false;
    setReplacementError(serverMessage(body));
    return true;
  };
  const replacement = () => (replacementId ? { replacementId } : {});

  useEffect(() => {
    void load("");
  }, [load]);

  function search(e: FormEvent) {
    e.preventDefault();
    confirm(null);
    void load(query.trim());
  }

  async function setRole(p: Person, superUser: boolean) {
    setBusy(p.id);
    let refused = false;
    await apiCall(() => api.PUT("/admin/platform/people/{id}/super-user", { params: { path: { id: p.id } }, body: { superUser, ...replacement() } }), {
      flash,
      success: superUser ? `${p.name} is now a super user. They get an email that says so.` : `${p.name} is no longer a super user.${named()}`,
      onSuccess: () => void load(searched),
      onError: (status, body) => (refused = onReplacementError(status, body)),
    });
    setBusy(null);
    if (!refused) confirm(null);
  }

  async function setStatus(p: Person, status: "active" | "deactivated") {
    setBusy(p.id);
    let refused = false;
    await apiCall(() => api.PUT("/admin/platform/people/{id}/status", { params: { path: { id: p.id } }, body: { status, ...replacement() } }), {
      flash,
      success: status === "deactivated" ? `${p.name} is blocked from PierKeeper. They cannot sign in anywhere.${named()}` : `${p.name}'s account is active again.`,
      onSuccess: () => void load(searched),
      onError: (st, body) => (refused = onReplacementError(st, body)),
    });
    setBusy(null);
    if (!refused) confirm(null);
  }

  // The success message names the new person when the change replaced someone in the program.
  function named() {
    const who = supers.find((s) => s.id === replacementId);
    const role = rows?.find((r) => r.id === pending?.id)?.programRole;
    return who && role ? ` ${who.name} is now the program's ${roleLabel[role]}.` : "";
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
          const role = p.programRole;
          // Who can take the role: another active super user who holds no program role.
          const candidates = supers.filter((s) => s.superUser && s.status === "active" && s.id !== p.id && !s.programRole);
          const needsReplacement = confirming !== null && role !== undefined;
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
                    {role && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-sky-800">Program {roleLabel[role]}</span>}
                  </div>
                </div>
                {!confirming && (
                  <div className="flex flex-wrap gap-2">
                    {p.superUser ? (
                      <Button variant="secondary" size="sm" disabled={busy === p.id || self} onClick={() => confirm({ id: p.id, kind: "revoke" })}>
                        Remove super user role
                      </Button>
                    ) : (
                      p.status === "active" && (
                        <Button size="sm" disabled={busy === p.id} onClick={() => void setRole(p, true)}>Make super user</Button>
                      )
                    )}
                    {p.status === "active" ? (
                      <Button variant="secondary" size="sm" disabled={busy === p.id || self} onClick={() => confirm({ id: p.id, kind: "deactivate" })}>
                        Block from PierKeeper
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
                      : `Block ${p.name} from PierKeeper? They cannot sign in at any municipality until you unblock them.`}
                  </p>
                  {needsReplacement && role && (
                    <div className="mb-3">
                      <p className="mb-2">
                        {p.name} is the program's {roleLabel[role]}. Choose the new {roleLabel[role]}. PierKeeper names them and makes this change in one step.
                      </p>
                      {candidates.length > 0 ? (
                        <label className="block">
                          <span className="mb-1 block font-medium">New {roleLabel[role]}</span>
                          <select
                            className={selectClass}
                            value={replacementId}
                            onChange={(e) => {
                              setReplacementId(e.target.value);
                              setReplacementError(undefined);
                            }}
                          >
                            <option value="">Choose a super user</option>
                            {candidates.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </select>
                        </label>
                      ) : (
                        <p>No other super user can take this role. Search for an account above and make that person a super user first.</p>
                      )}
                      <FieldError msg={replacementError} />
                    </div>
                  )}
                  <div className="flex gap-2">
                    <Button size="sm" disabled={busy === p.id || (needsReplacement && !replacementId)} onClick={() => void (confirming === "revoke" ? setRole(p, false) : setStatus(p, "deactivated"))}>
                      {confirming === "revoke" ? "Remove the role" : "Block from PierKeeper"}
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => confirm(null)}>Cancel</Button>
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
