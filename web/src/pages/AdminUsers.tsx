import { useCallback, useEffect, useState, type FormEvent } from "react";
import { factorKindsText } from "../auth/factorKinds";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { useTenant } from "../tenant/TenantThemeProvider";
import { useBrand } from "../auth/ui";
import { PersonAvatar, personPhotoUrl } from "../people/PersonAvatar";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { useFormErrors } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { RowLink } from "../ui/RowLink";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";
import { BlockPersonDialog } from "../people/BlockPersonDialog";
import NewPersonForm from "../people/NewPersonForm";
import { personLabel, personSubline } from "../people/display";

type AdminUser = components["schemas"]["AdminUser"];
type RoleInfo = components["schemas"]["RoleInfo"];

type RoleFilter = "all" | "admin" | "user";
const ROLE_FILTERS: { value: RoleFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "admin", label: "Admins" },
  { value: "user", label: "Customers" },
];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export default function AdminUsers() {
  usePageTitle("Users");
  const { me } = useAuth();
  const brand = useBrand();
  const flash = useFlash();
  const fe = useFormErrors();
  const tenant = useTenant();
  const isPlatform = !tenant;
  const [tenantSlug, setTenantSlug] = useState("");
  const [admins, setAdmins] = useState<AdminUser[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<RoleFilter>("all");
  // The role catalog (GET /admin/roles): the dropdown's options and the labels in each row.
  const [roles, setRoles] = useState<RoleInfo[]>([]);
  // The New person form starts open on a wide screen and folds after a save (convention 18).
  const [adding, setAdding] = useState(() => window.matchMedia?.("(min-width: 640px)").matches ?? true);

  const load = useCallback(async () => {
    const { data } = await api.GET("/admin/users", {
      params: { query: { role, ...(isPlatform ? { tenantSlug } : {}) } },
    });
    setAdmins(((data as AdminUser[]) ?? []).slice());
  }, [isPlatform, tenantSlug, role]);

  // Re-fetch on mount and whenever the role filter changes. The platform realm
  // still needs a tenantSlug before it loads, so its initial fetch is gated to
  // the explicit "Load" button (load() reads the current role).
  useEffect(() => {
    if (!isPlatform) void load();
  }, [isPlatform, load]);

  useEffect(() => {
    void api.GET("/admin/roles").then(({ data }) => setRoles(data ?? []));
  }, []);

  const roleLabel = (key: string) => roles.find((r) => r.key === key)?.label ?? key;

  async function changeRole(u: AdminUser, next: string) {
    await apiCall(
      () => api.PUT("/admin/users/{id}/role", { params: { path: { id: u.id } }, body: { role: next } }),
      { flash, success: `${u.email || personLabel(u)} is now ${roleLabel(next)}.`, onSuccess: () => void load() },
    );
  }

  // A saved person shows first in the list. A role filter that hides the new person reloads.
  function personAdded(person: AdminUser) {
    setAdding(false);
    if (role === "admin") return void load();
    setAdmins((list) => [person, ...list.filter((u) => u.id !== person.id)]);
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    fe.clearAll();

    // Validate up front → inline field errors. React state is async, so we collect
    // into a local object, mirror into fe, and gate the call (mirror the flagship).
    const errs: Record<string, string> = {};
    const trimmedEmail = email.trim();
    const trimmedSlug = tenantSlug.trim();
    if (!trimmedEmail) errs.email = "Email is required.";
    else if (!EMAIL_RE.test(trimmedEmail)) errs.email = "Enter a valid email address.";
    if (isPlatform) {
      if (!trimmedSlug) errs.tenantSlug = "Municipality slug is required.";
      else if (!SLUG_RE.test(trimmedSlug)) errs.tenantSlug = "Use lowercase letters, numbers, and hyphens.";
    }

    if (Object.keys(errs).length > 0) {
      for (const [k, v] of Object.entries(errs)) fe.setFieldError(k, v);
      flash.error("Please fix the highlighted fields.");
      const order = ["tenantSlug", "email"];
      const firstKey = order.find((k) => k in errs);
      if (firstKey) {
        const el = document.getElementById(`au-${firstKey}`);
        el?.scrollIntoView({ block: "center" });
        el?.focus();
      }
      return;
    }

    await apiCall(
      () =>
        api.POST("/admin/users", {
          body: { email: trimmedEmail, ...(isPlatform ? { tenantSlug: trimmedSlug } : {}) },
        }),
      {
        flash,
        success: "Admin created — a set-password link was emailed.",
        onSuccess: () => {
          setEmail("");
          void load();
        },
        onError: (status) => {
          if (status === 409) {
            // Email-exists is field-specific → an inline email error reads clearer
            // than a top-of-page flash.
            fe.setFieldError("email", "That person already has admin access here.");
            const el = document.getElementById("au-email");
            el?.scrollIntoView({ block: "center" });
            el?.focus();
            return true; // suppress the generic flash
          }
          return false;
        },
      },
    );
  }

  const [blocking, setBlocking] = useState<{ id: string; name: string } | null>(null);
  async function deactivate(id: string) {
    await apiCall(
      () => api.POST("/admin/users/{id}/deactivate", { params: { path: { id } } }),
      { flash, success: "Blocked in your towns.", onSuccess: () => void load() },
    );
  }

  return (
    <PageShell title="Users">
      {isPlatform && (
        <div className="mb-4 flex gap-2 items-end">
          <div className="flex-1">
            <TextField
              label="Municipality (tenant slug)"
              id="au-tenantSlug"
              value={tenantSlug}
              onChange={(e) => { fe.clearField("tenantSlug"); setTenantSlug(e.target.value); }}
              placeholder="ptown"
              error={fe.errors.tenantSlug}
            />
          </div>
          <Button onClick={() => void load()} className="mb-4">Load</Button>
        </div>
      )}

      {!isPlatform && (
        <section className="mb-6">
          {adding ? (
            <>
              <h2 className="mb-2 text-base font-semibold text-slate-800">New person</h2>
              <NewPersonForm onCreated={personAdded} onCancel={() => setAdding(false)} />
            </>
          ) : (
            <Button onClick={() => setAdding(true)}>New person</Button>
          )}
        </section>
      )}

      <h2 className="mb-2 text-base font-semibold text-slate-800">Add an admin</h2>
      <form onSubmit={create} className="mb-6 flex gap-2 items-end">
        <div className="flex-1">
          <TextField
            label="New admin email"
            id="au-email"
            inputMode="email"
            value={email}
            onChange={(e) => { fe.clearField("email"); setEmail(e.target.value); }}
            error={fe.errors.email}
          />
        </div>
        <Button className="mb-4">Add admin</Button>
      </form>

      {/* Role filter — All / Admins / Customers. */}
      <div className="mb-4 inline-flex rounded-lg border bg-white p-0.5 text-sm">
        {ROLE_FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            onClick={() => setRole(f.value)}
            aria-pressed={role === f.value}
            className={`rounded-md px-3 py-1.5 font-medium ${
              role === f.value ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      <ul className="divide-y rounded-xl border bg-white">
        {admins.map((a) => (
          <RowLink
            key={a.id}
            to={`/console/users/${a.id}`}
            actions={
              <div className="flex items-center gap-3">
                {roles.length > 0 && (
                  <select
                    aria-label={`Role for ${a.email || personLabel(a)}`}
                    value={a.role}
                    disabled={a.id === me?.id}
                    title={a.id === me?.id ? "You cannot change your own role." : undefined}
                    onChange={(e) => void changeRole(a, e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm disabled:text-slate-400"
                  >
                    {roles.map((r) => (
                      <option key={r.key} value={r.key}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                )}
                {a.status === "active" && (
                  <button onClick={() => setBlocking({ id: a.id, name: personLabel(a) })} className="text-sm text-red-600 hover:underline">Block in my towns</button>
                )}
              </div>
            }
          >
            {/* Admins look people up by name: the name leads, the email is the quieter second line. */}
            <div className="flex items-center gap-3">
              <PersonAvatar name={personLabel(a)} photoUrl={personPhotoUrl("admin", a.id, a.photoUpdatedAt)} brand={brand} size="md" />
              <div className="min-w-0">
                <div className="truncate font-medium text-slate-800">{personLabel(a)}</div>
                {personSubline(a) && <div className="truncate text-sm text-slate-500">{personSubline(a)}</div>}
                <div className="text-xs text-slate-400">
                  {roleLabel(a.role)}
                  {" · "}
                  {(a.vesselCount ?? 0)} vessel{(a.vesselCount ?? 0) === 1 ? "" : "s"}
                  {" · "}
                  {a.status}
                  {!a.email ? " · no sign-in yet" : a.emailVerified ? " · verified" : " · unverified"}
                  {" · "}
                  {factorKindsText(a.twoFactorKinds)}
                </div>
              </div>
            </div>
          </RowLink>
        ))}
        {admins.length === 0 && <li className="px-4 py-3 text-slate-400 text-sm">No users to show.</li>}
      </ul>
      {blocking && (
        <BlockPersonDialog
          name={blocking.name}
          onClose={() => setBlocking(null)}
          onConfirm={() => { const id = blocking.id; setBlocking(null); void deactivate(id); }}
        />
      )}
    </PageShell>
  );
}
