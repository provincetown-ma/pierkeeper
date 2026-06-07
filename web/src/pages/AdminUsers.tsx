import { useCallback, useEffect, useState, type FormEvent } from "react";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { useFormErrors } from "../lib/formErrors";
import { PageShell } from "../ui/PageShell";
import { RowLink } from "../ui/RowLink";
import { TextField } from "../ui/TextField";
import { Button } from "../ui/Button";

type AdminUser = {
  id: string;
  email: string;
  role: string;
  status: string;
  displayName?: string | null;
  emailVerified: boolean;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export default function AdminUsers() {
  usePageTitle("Manage admins");
  const { me } = useAuth();
  const flash = useFlash();
  const fe = useFormErrors();
  const isPlatform = me?.realm === "platform";
  const [tenantSlug, setTenantSlug] = useState("");
  const [admins, setAdmins] = useState<AdminUser[]>([]);
  const [email, setEmail] = useState("");

  const load = useCallback(async () => {
    const { data } = await api.GET("/admin/users", {
      params: { query: isPlatform ? { tenantSlug } : {} },
    });
    setAdmins(((data as AdminUser[]) ?? []).slice());
  }, [isPlatform, tenantSlug]);

  useEffect(() => {
    if (!isPlatform) void load();
  }, [isPlatform, load]);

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
            fe.setFieldError("email", "That email already has an account in this municipality.");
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

  async function deactivate(id: string) {
    await apiCall(
      () => api.POST("/admin/users/{id}/deactivate", { params: { path: { id } } }),
      { flash, success: "Admin deactivated.", onSuccess: () => void load() },
    );
  }

  return (
    <PageShell title="Manage admins" backLink={{ to: "/", label: "Home" }}>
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

      <ul className="divide-y rounded-xl border bg-white">
        {admins.map((a) => (
          <RowLink
            key={a.id}
            to={`/admin/users/${a.id}`}
            actions={
              a.status === "active" && (
                <button onClick={() => void deactivate(a.id)} className="text-sm text-red-600 hover:underline">Deactivate</button>
              )
            }
          >
            <div className="font-medium text-slate-800">{a.email}</div>
            <div className="text-xs text-slate-400">
              {a.status}
              {a.emailVerified ? " · verified" : " · unverified"}
            </div>
          </RowLink>
        ))}
        {admins.length === 0 && <li className="px-4 py-3 text-slate-400 text-sm">No admins to show.</li>}
      </ul>
    </PageShell>
  );
}
