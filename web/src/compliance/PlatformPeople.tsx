import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { landingFor } from "../auth/landing";
import { goNext } from "../auth/safeNext";
import { tenantSlugFromPath } from "../tenant/base";
import { currentSlug } from "../tenant/context";
import { useBrand } from "../auth/ui";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverField, serverMessage } from "../lib/apiCall";
import { FieldError, useFormErrors } from "../lib/formErrors";
import { formatPhone } from "../lib/phone";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";
import { Segmented } from "../ui/Segmented";
import { TextField } from "../ui/TextField";
import { selectClass } from "./shared";

type Person = components["schemas"]["PlatformPerson"];
type PeoplePage = components["schemas"]["PlatformPeoplePage"];
type Filter = "" | "super_users" | "blocked" | "locked" | "no_password" | "unverified";
type Kind = "revoke" | "deactivate" | "email" | "password" | "unlock" | "signout" | "impersonate";
type Pending = { id: string; kind: Kind };

const roleLabel = { responsible: "responsible person", backup: "backup" } as const;

const FILTERS: { value: Filter; label: string }[] = [
  { value: "", label: "All" },
  { value: "super_users", label: "Super users" },
  { value: "blocked", label: "Blocked" },
  { value: "locked", label: "Locked" },
  { value: "no_password", label: "No password" },
  { value: "unverified", label: "Email not verified" },
];

function isFilter(v: string | null): v is Filter {
  return FILTERS.some((f) => f.value === v);
}

// Accounts (#266, #315): every account on PierKeeper, in pages, with a search and filters. A super
// user gives or removes the super user role, blocks an account, and helps a person who cannot
// sign in: a password email, a password typed two times, unlock, sign out everywhere. The server
// enforces the rules and says why; the page shows that message. The search, the filter and the
// page live in the address. When the person is the program's responsible person or backup, the
// confirm step to remove the role or block the account asks for the new person, and the server
// names them and makes the change in one step. The user never has to leave the page.
export default function PlatformPeople() {
  usePageTitle("Accounts");
  const flash = useFlash();
  const brand = useBrand();
  const nav = useNavigate();
  const { me, impersonate, fetchMemberships } = useAuth();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const filterParam = params.get("filter");
  const filter: Filter = isFilter(filterParam) ? filterParam : "";
  const page = Math.max(1, Number(params.get("page")) || 1);
  const [query, setQuery] = useState(q);
  const [result, setResult] = useState<PeoplePage | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null); // the row whose actions are open
  const [supers, setSupers] = useState<Person[]>([]); // the current super users: the people who can take a program role
  const [replacementId, setReplacementId] = useState("");
  const [replacementError, setReplacementError] = useState<string | undefined>();

  const load = useCallback(async () => {
    const query: { q?: string; filter?: Exclude<Filter, "">; page?: number } = {};
    if (q) query.q = q;
    if (filter) query.filter = filter;
    if (page > 1) query.page = page;
    const [found, current] = await Promise.all([
      api.GET("/admin/platform/people", { params: { query } }),
      api.GET("/admin/platform/people", { params: { query: { filter: "super_users" } } }),
    ]);
    setResult(found.data ?? { accounts: [], total: 0, page, pageSize: 50 });
    setSupers(current.data?.accounts ?? []);
  }, [q, filter, page]);

  function confirm(next: Pending | null) {
    setMenuFor(null);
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
    void load();
  }, [load]);

  function go(next: { q?: string; filter?: Filter; page?: number }) {
    const p = new URLSearchParams();
    const nq = next.q ?? q;
    const nf = next.filter ?? filter;
    const np = next.page ?? 1;
    if (nq) p.set("q", nq);
    if (nf) p.set("filter", nf);
    if (np > 1) p.set("page", String(np));
    confirm(null);
    setParams(p);
  }

  function search(e: FormEvent) {
    e.preventDefault();
    go({ q: query.trim() });
  }

  // run sends one action and reloads the list when it succeeds.
  async function run<T>(p: Person, call: () => Promise<{ data?: T; error?: unknown; response: Response }>, success: string) {
    setBusy(p.id);
    const res = await apiCall(call, {
      flash,
      success,
      onSuccess: () => void load(),
      onError: (status, body) => onReplacementError(status, body),
    });
    setBusy(null);
    if (res.response.ok) confirm(null);
  }

  // The success message names the new person when the change replaced someone in the program.
  function named(p: Person) {
    const who = supers.find((s) => s.id === replacementId);
    return who && p.programRole ? ` ${who.name} is now the program's ${roleLabel[p.programRole]}.` : "";
  }

  const path = (p: Person) => ({ params: { path: { id: p.id } } });
  const setRole = (p: Person, superUser: boolean) =>
    run(p, () => api.PUT("/admin/platform/people/{id}/super-user", { ...path(p), body: { superUser, ...replacement() } }),
      superUser ? `${p.name} is now a super user. They get an email that says so.` : `${p.name} is no longer a super user.${named(p)}`);
  const setStatus = (p: Person, status: "active" | "deactivated") =>
    run(p, () => api.PUT("/admin/platform/people/{id}/status", { ...path(p), body: { status, ...replacement() } }),
      status === "deactivated" ? `${p.name} is blocked from PierKeeper. They cannot sign in anywhere.${named(p)}` : `${p.name}'s account is active again.`);
  const sendEmail = (p: Person) =>
    run(p, () => api.POST("/admin/platform/people/{id}/password-email", path(p)),
      p.hasPassword ? `PierKeeper sent a password reset email to ${p.email}.` : `PierKeeper sent a set-password email to ${p.email}.`);
  const unlock = (p: Person) =>
    run(p, () => api.POST("/admin/platform/people/{id}/unlock", path(p)), `${p.name} can sign in again.`);
  const signOut = (p: Person, self: boolean) =>
    run(p, () => api.POST("/admin/platform/people/{id}/sign-out", path(p)),
      self ? "Your other sessions ended. This session stays open." : `${p.name} is signed out everywhere.`);

  async function signInAs(p: Person) {
    setBusy(p.id);
    const res = await impersonate(p.id, { deferViewer: true });
    if (!res.ok) {
      setBusy(null);
      flash.error(res.message ?? "Could not sign in as this account.");
      return;
    }
    let to = "/";
    try {
      const ml = await fetchMemberships();
      if (ml) to = landingFor(ml);
    } catch {
      // Fallback to root when memberships cannot be read.
    }
    setBusy(null);
    confirm(null);
    // Switching into a town mounts a fresh ContextShell AuthProvider; deferring apply()
    // when leaving root prevents <RequireSuperAdmin> from redirecting to "/" prematurely.
    if (tenantSlugFromPath(to.split(/[?#]/)[0]) !== currentSlug()) {
      goNext(nav, to);
      return;
    }
    res.apply?.();
    goNext(nav, to);
  }

  const rows = result?.accounts;
  const pages = result ? Math.max(1, Math.ceil(result.total / result.pageSize)) : 1;
  const heading = q ? `Accounts that match "${q}"` : "Every account";

  return (
    <PageShell
      title="Accounts"
      subtitle="Every account on PierKeeper. Give or remove the super user role, block an account, or help a person who cannot sign in."
      maxWidth="max-w-4xl"
    >
      <form onSubmit={search} role="search" className="mb-4 flex gap-2">
        <label className="flex-1">
          <span className="sr-only">Email, name or phone</span>
          <input
            type="search"
            value={query}
            maxLength={100}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Email, name or phone"
            className="w-full rounded-lg border border-slate-300 px-3 py-2 outline-hidden focus:ring-2 focus:ring-slate-400"
          />
        </label>
        <Button>Search</Button>
      </form>
      <div className="mb-6 overflow-x-auto">
        <Segmented label="Show" value={filter} onChange={(f) => go({ filter: f })} options={FILTERS} brand={brand} />
      </div>

      <h2 className="mb-2 text-sm font-semibold text-slate-700">
        {heading}
        {result && <span className="ml-2 font-normal text-slate-500">({result.total})</span>}
      </h2>
      <ul className="divide-y rounded-xl border bg-white">
        {rows?.map((p) => {
          const self = !!me?.email && me.email.toLowerCase() === p.email.toLowerCase(); // me.id is a membership id at a municipality
          const confirming = pending?.id === p.id ? pending.kind : null;
          const ask = (kind: Kind) => confirm({ id: p.id, kind });
          const active = p.status === "active";
          const role = p.programRole;
          // Who can take the role: another active super user who holds no program role.
          const candidates = supers.filter((s) => s.superUser && s.status === "active" && s.id !== p.id && !s.programRole);
          const needsReplacement = (confirming === "revoke" || confirming === "deactivate") && role !== undefined;
          return (
            <li key={p.id} className="px-4 py-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-medium text-slate-800">
                    {p.name}
                    {self && <span className="ml-2 text-xs text-slate-500">(you)</span>}
                  </div>
                  <div className="truncate text-sm text-slate-500">{p.email || formatPhone(p.phone)}</div>
                  {p.municipalities.length > 0 && (
                    <div className="text-xs text-slate-500">{p.municipalities.map((m) => m.name).join(", ")}</div>
                  )}
                  <div className="mt-1 flex flex-wrap gap-2 text-xs">
                    {p.superUser && <span className="rounded-full bg-violet-100 px-2 py-0.5 text-violet-800">Super user</span>}
                    {!active && <span className="rounded-full bg-slate-200 px-2 py-0.5 text-slate-700">Blocked</span>}
                    {role && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-sky-800">Program {roleLabel[role]}</span>}
                    {p.locked && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-900">Locked</span>}
                    {!p.hasPassword && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">No password yet</span>}
                    {p.email && !p.emailVerified && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-600">Email not verified</span>}
                  </div>
                </div>
                {!confirming && (
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-expanded={menuFor === p.id}
                    aria-controls={`manage-${p.id}`}
                    aria-label={`Manage ${p.name}`}
                    onClick={() => setMenuFor(menuFor === p.id ? null : p.id)}
                  >
                    {menuFor === p.id ? "Close" : "Manage"}
                  </Button>
                )}
              </div>
              {menuFor === p.id && !confirming && (
                <div id={`manage-${p.id}`} className="mt-3 grid gap-4 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-2">
                  <Choices
                    title="Sign-in help"
                    choices={[
                      active && p.email && {
                        label: "Send password email",
                        description: p.hasPassword ? "Email a link to choose a new password." : "Email a link to set a first password.",
                        onSelect: () => ask("email"),
                      },
                      active && {
                        label: self ? "Set my password" : "Set password",
                        description: self ? "Type a new password. Your other sessions end." : "Type a new password for the person. Their sessions end.",
                        onSelect: () => ask("password"),
                      },
                      p.locked && {
                        label: "Unlock",
                        description: "End the lock after five failed sign-ins now.",
                        onSelect: () => ask("unlock"),
                      },
                      {
                        label: "Sign out everywhere",
                        description: self ? "End your other sessions. This session stays open." : "End every session of the person.",
                        onSelect: () => ask("signout"),
                      },
                      {
                        label: "Sign in as",
                        description: p.superUser
                          ? "You cannot sign in as a super user."
                          : p.email
                            ? "See PierKeeper as this person for one hour. PierKeeper emails them a notice."
                            : "See PierKeeper as this person for one hour. This account has no email, so no email is sent.",
                        disabled: p.superUser,
                        onSelect: () => ask("impersonate"),
                      },
                    ]}
                    busy={busy === p.id}
                  />
                  <Choices
                    title="Access"
                    choices={[
                      p.superUser
                        ? {
                            label: "Remove super user role",
                            description: self
                              ? "Another super user must remove your role."
                              : `The person keeps the account but loses the platform console.${role ? ` You choose the new program ${roleLabel[role]} in the next step.` : ""}`,
                            disabled: self,
                            onSelect: () => ask("revoke"),
                          }
                        : active && {
                            label: "Make super user",
                            description: "Give the person the platform console. They get an email that says so.",
                            onSelect: () => { setMenuFor(null); void setRole(p, true); },
                          },
                      active
                        ? {
                            label: "Block from PierKeeper",
                            description: self
                              ? "Another super user must block your account."
                              : `The person cannot sign in at any municipality.${role ? ` You choose the new program ${roleLabel[role]} in the next step.` : ""}`,
                            disabled: self,
                            danger: true,
                            onSelect: () => ask("deactivate"),
                          }
                        : {
                            label: "Unblock",
                            description: "The person can sign in again.",
                            onSelect: () => { setMenuFor(null); void setStatus(p, "active"); },
                          },
                    ]}
                    busy={busy === p.id}
                  />
                </div>
              )}
              {confirming === "password" ? (
                <SetPasswordForm person={p} self={self} onDone={() => { confirm(null); void load(); }} onCancel={() => confirm(null)} />
              ) : (
                confirming && (
                  <Confirm
                    question={question(confirming, p, self)}
                    action={actionLabel(confirming)}
                    busy={busy === p.id}
                    blocked={needsReplacement && !replacementId}
                    onConfirm={() =>
                      void ({
                        revoke: () => setRole(p, false),
                        deactivate: () => setStatus(p, "deactivated"),
                        email: () => sendEmail(p),
                        unlock: () => unlock(p),
                        signout: () => signOut(p, self),
                        impersonate: () => signInAs(p),
                      })[confirming]()
                    }
                    onCancel={() => confirm(null)}
                  >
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
                          <p>No other super user can take this role. Use the filter "Super users" or search above, and make another person a super user first.</p>
                        )}
                        <FieldError msg={replacementError} />
                      </div>
                    )}
                  </Confirm>
                )
              )}
            </li>
          );
        })}
        {rows?.length === 0 && (
          <li className="px-4 py-3 text-sm text-slate-500">
            {q ? "No account matches. The person must create an account first." : "No account matches this filter."}
          </li>
        )}
      </ul>
      {result && pages > 1 && (
        <nav aria-label="Pages" className="mt-4 flex items-center justify-between text-sm text-slate-600">
          <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => go({ page: page - 1 })}>Previous</Button>
          <span>Page {page} of {pages}</span>
          <Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => go({ page: page + 1 })}>Next</Button>
        </nav>
      )}
    </PageShell>
  );
}

function question(kind: Exclude<Kind, "password">, p: Person, self: boolean): string {
  switch (kind) {
    case "revoke":
      return `Remove ${p.name}'s super user role? They keep their account but lose the platform console.`;
    case "deactivate":
      return `Block ${p.name} from PierKeeper? They cannot sign in at any municipality until you unblock them.`;
    case "email":
      return p.hasPassword
        ? `Send a password reset email to ${p.email}? The link lets the person choose a new password.`
        : `Send a set-password email to ${p.email}? The person has no password yet. The link lets them choose one.`;
    case "unlock":
      return `Unlock ${p.name}'s account? The lock after five failed sign-ins ends now.`;
    case "signout":
      return self
        ? "Sign out everywhere? Your other sessions end. This session stays open."
        : `Sign ${p.name} out everywhere? Every session of the person ends. They must sign in again.`;
    case "impersonate":
      return p.email
        ? `Sign in as ${p.name}? You will see PierKeeper as ${p.name} for up to one hour, and PierKeeper sends an email notice to ${p.email}.`
        : `Sign in as ${p.name}? You will see PierKeeper as ${p.name} for up to one hour. This account has no email, so no email is sent.`;
  }
}

function actionLabel(kind: Exclude<Kind, "password">): string {
  return { revoke: "Remove the role", deactivate: "Block from PierKeeper", email: "Send the email", unlock: "Unlock", signout: "Sign out everywhere", impersonate: "Sign in" }[kind];
}

type Choice = { label: string; description: string; onSelect: () => void; disabled?: boolean; danger?: boolean };

// Choices is one group of the actions of a row. Each action is a button with a line beside it
// that says what it does. A false entry is an action that does not apply to the person.
function Choices({ title, choices, busy }: { title: string; choices: (Choice | false | "" | undefined)[]; busy: boolean }) {
  const shown = choices.filter((c): c is Choice => !!c);
  return (
    <section aria-label={title}>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</h3>
      <ul className="space-y-2">
        {shown.map((c) => {
          const id = `choice-${title}-${c.label}`.replace(/\W+/g, "-");
          return (
            <li key={c.label}>
              <button
                type="button"
                disabled={busy || c.disabled}
                aria-describedby={id}
                onClick={c.onSelect}
                className={`text-sm font-medium underline-offset-2 hover:underline disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:no-underline ${c.danger ? "text-red-700" : "text-slate-800"}`}
              >
                {c.label}
              </button>
              <p id={id} className="text-xs text-slate-500">{c.description}</p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

// Confirm asks one question. children hold what the user must choose first (the new person in a
// program role); blocked keeps the action off until they choose.
function Confirm({ question, action, busy, blocked = false, onConfirm, onCancel, children }: {
  question: string;
  action: string;
  busy: boolean;
  blocked?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;
}) {
  return (
    <div role="group" aria-label="Confirm" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
      <p className="mb-2">{question}</p>
      {children}
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || blocked} onClick={onConfirm}>{action}</Button>
        <Button variant="secondary" size="sm" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

// SetPasswordForm: the super user types the new password two times. The server refuses the
// change when the entries differ or the password is too short, and names the field.
function SetPasswordForm({ person, self, onDone, onCancel }: { person: Person; self: boolean; onDone: () => void; onCancel: () => void }) {
  const flash = useFlash();
  const { errors, setErrors, clearAll } = useFormErrors();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    clearAll();
    if (password !== confirm) {
      setErrors({ confirmPassword: "The two passwords are not the same. Type the same password two times." });
      return;
    }
    setBusy(true);
    await apiCall(
      () => api.PUT("/admin/platform/people/{id}/password", { params: { path: { id: person.id } }, body: { password, confirmPassword: confirm } }),
      {
        flash,
        success: self
          ? "Your password changed. Your other sessions ended. PierKeeper sent you an email that says so."
          : `${person.name}'s password changed. Their sessions ended.${person.email ? " PierKeeper sent them an email that says so, without the password." : ""}`,
        onSuccess: onDone,
        onError: (status, body) => {
          const err = body as { message?: string; field?: string } | undefined;
          if (status === 400 && err?.field && err.message) {
            setErrors({ [err.field]: err.message });
            return true;
          }
          return false;
        },
      },
    );
    setBusy(false);
  }

  return (
    <form onSubmit={submit} aria-label="Set password" className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
      <p className="mb-3">
        {self
          ? "Type your new password two times. Your other sessions end."
          : `Type the new password for ${person.name} two times. Every session of the person ends. Give the password to the person yourself: PierKeeper never emails it.`}
      </p>
      <div className="grid gap-x-3 sm:grid-cols-2">
        <TextField label="New password" type="password" autoComplete="new-password" minLength={10} required value={password}
          onChange={(e) => setPassword(e.target.value)} error={errors.password} />
        <TextField label="Type it again" type="password" autoComplete="new-password" required value={confirm}
          onChange={(e) => setConfirm(e.target.value)} error={errors.confirmPassword} />
      </div>
      <p className="mb-3 text-xs text-amber-800">At least 10 characters.</p>
      <div className="flex gap-2">
        <Button size="sm" disabled={busy}>Set the password</Button>
        <Button type="button" variant="secondary" size="sm" onClick={onCancel}>Cancel</Button>
      </div>
    </form>
  );
}
