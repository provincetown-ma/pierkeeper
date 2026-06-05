import { useCallback, useEffect, useState, type FormEvent } from "react";
import { usePageTitle } from "../usePageTitle";
import { Link } from "react-router-dom";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { useBrand } from "../auth/ui";

type AdminUser = {
  id: string;
  email: string;
  role: string;
  status: string;
  displayName?: string | null;
  emailVerified: boolean;
};

export default function AdminUsers() {
  usePageTitle("Manage admins");
  const { me } = useAuth();
  const brand = useBrand();
  const isPlatform = me?.realm === "platform";
  const [tenantSlug, setTenantSlug] = useState("");
  const [admins, setAdmins] = useState<AdminUser[]>([]);
  const [email, setEmail] = useState("");
  const [msg, setMsg] = useState("");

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
    setMsg("");
    const { response } = await api.POST("/admin/users", {
      body: { email, ...(isPlatform ? { tenantSlug } : {}) },
    });
    if (response.status === 200) {
      setEmail("");
      setMsg("Admin created — a set-password link was emailed.");
      await load();
    } else if (response.status === 409) {
      setMsg("That email already has an account in this municipality.");
    } else {
      setMsg("Could not create admin.");
    }
  }

  async function deactivate(id: string) {
    await api.POST("/admin/users/{id}/deactivate", { params: { path: { id } } });
    await load();
  }

  return (
    <main className="min-h-screen bg-slate-50 p-6">
      <div className="max-w-2xl mx-auto">
        <Link to="/" className="text-sm text-slate-400 hover:text-slate-600">← Home</Link>
        <h1 className="text-2xl font-bold mt-2 mb-6" style={{ color: brand }}>Manage admins</h1>

        {isPlatform && (
          <div className="mb-4 flex gap-2 items-end">
            <label className="flex-1">
              <span className="block text-sm text-slate-600 mb-1">Municipality (tenant slug)</span>
              <input className="w-full rounded-lg border border-slate-300 px-3 py-2" value={tenantSlug} onChange={(e) => setTenantSlug(e.target.value)} placeholder="ptown" />
            </label>
            <button onClick={() => void load()} className="rounded-lg px-3 py-2 text-white" style={{ background: brand }}>Load</button>
          </div>
        )}

        {msg && <div className="rounded-lg bg-slate-100 text-slate-700 px-3 py-2 text-sm mb-4">{msg}</div>}

        <form onSubmit={create} className="mb-6 flex gap-2 items-end">
          <label className="flex-1">
            <span className="block text-sm text-slate-600 mb-1">New admin email</span>
            <input type="email" required className="w-full rounded-lg border border-slate-300 px-3 py-2" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <button className="rounded-lg px-3 py-2 text-white" style={{ background: brand }}>Add admin</button>
        </form>

        <ul className="divide-y rounded-xl border bg-white">
          {admins.map((a) => (
            <li key={a.id} className="flex items-center justify-between px-4 py-3">
              <div>
                <div className="font-medium text-slate-800">{a.email}</div>
                <div className="text-xs text-slate-400">
                  {a.status}
                  {a.emailVerified ? " · verified" : " · unverified"}
                </div>
              </div>
              {a.status === "active" && (
                <button onClick={() => void deactivate(a.id)} className="text-sm text-red-600 hover:underline">Deactivate</button>
              )}
            </li>
          ))}
          {admins.length === 0 && <li className="px-4 py-3 text-slate-400 text-sm">No admins to show.</li>}
        </ul>
      </div>
    </main>
  );
}
