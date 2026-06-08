import { useCallback, useEffect, useState } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { useParams } from "react-router-dom";
import { api } from "../auth/csrf";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { PageShell } from "../ui/PageShell";
import { Card } from "../ui/Card";
import { Button } from "../ui/Button";

type AdminUser = components["schemas"]["AdminUser"];
type Vessel = components["schemas"]["Vessel"];

// Surface the registration / town-permit identifiers when present (mirrors AdminVessels).
function permitRef(v: Vessel): string | null {
  const fv = v.fieldValues as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof fv?.registration_number === "string" && fv.registration_number)
    parts.push(`Reg ${fv.registration_number}`);
  if (typeof fv?.town_permit_number === "string" && fv.town_permit_number)
    parts.push(`Town permit ${fv.town_permit_number}`);
  return parts.length ? parts.join(" · ") : null;
}

export default function AdminUserDetail() {
  usePageTitle("Admin");
  const { id = "" } = useParams();
  const flash = useFlash();
  const [user, setUser] = useState<AdminUser | null>(null);
  const [vessels, setVessels] = useState<Vessel[] | null>(null);
  // Terminal not-found flag: drives the body when `user` is null (NOT flash —
  // that would leave the body stuck on "Loading…").
  const [notFound, setNotFound] = useState(false);

  const load = useCallback(async () => {
    const { data, response } = await api.GET("/admin/users/{id}", { params: { path: { id } } });
    if (response.status !== 200 || !data) {
      setNotFound(true);
      return;
    }
    setUser(data);
    const { data: vs } = await api.GET("/admin/users/{id}/vessels", { params: { path: { id } } });
    setVessels((vs as Vessel[]) ?? []);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function deactivate() {
    if (!user) return;
    await apiCall(
      () => api.POST("/admin/users/{id}/deactivate", { params: { path: { id: user.id } } }),
      { flash, success: "Admin deactivated.", onSuccess: () => void load() },
    );
  }

  async function reactivate() {
    if (!user) return;
    await apiCall(
      () => api.POST("/admin/users/{id}/reactivate", { params: { path: { id: user.id } } }),
      { flash, success: "Admin reactivated.", onSuccess: () => void load() },
    );
  }

  // Terminal not-found / loading body. Renders off local state, not flash.
  if (!user) {
    return (
      <main className="min-h-screen grid place-items-center bg-slate-50 text-slate-400">
        {notFound ? "User not found." : "Loading…"}
      </main>
    );
  }

  return (
    <PageShell title={user.email} backLink={{ to: "/admin/users", label: "Admins" }}>
      <Card className="p-5 space-y-4">
        <dl className="space-y-2 text-sm">
          <div className="flex justify-between">
            <dt className="text-slate-400">Email</dt>
            <dd className="text-slate-800">{user.email}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-400">Status</dt>
            <dd className="text-slate-800">{user.status}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-400">Email verified</dt>
            <dd className="text-slate-800">{user.emailVerified ? "verified" : "unverified"}</dd>
          </div>
        </dl>

        {user.status === "active" && (
          <Button variant="secondary" onClick={() => void deactivate()}>Deactivate</Button>
        )}
        {user.status === "deactivated" && (
          <Button onClick={() => void reactivate()}>Reactivate</Button>
        )}
      </Card>

      <section className="mt-6 space-y-3">
        <h2 className="text-sm font-semibold text-slate-500">Vessels</h2>
        {vessels === null ? (
          <p className="text-sm text-slate-400">Loading…</p>
        ) : vessels.length === 0 ? (
          <p className="text-sm text-slate-400">No vessels.</p>
        ) : (
          vessels.map((v) => {
            const ref = permitRef(v);
            return (
              <Card key={v.id} className="p-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-slate-800 truncate">{v.name}</span>
                      {v.commercial && (
                        <span className="inline-flex items-center rounded-full bg-amber-100 text-amber-800 text-xs font-medium px-2 py-0.5">
                          commercial
                        </span>
                      )}
                    </div>
                    {ref && <div className="mt-1 text-xs text-slate-400">{ref}</div>}
                  </div>
                  <div className="shrink-0 text-right text-sm">
                    <div className="text-slate-700">{v.typeName}</div>
                    <div className="text-slate-400">{v.lengthFt} ft</div>
                  </div>
                </div>
              </Card>
            );
          })
        )}
      </section>
    </PageShell>
  );
}
