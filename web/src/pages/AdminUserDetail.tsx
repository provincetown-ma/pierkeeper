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
import { DetailRow as Row } from "../ui/DetailRow";
import { useBrand } from "../auth/ui";
import { VesselCard } from "../people/VesselCard";
import { InsuranceCard } from "../people/InsuranceSummary";
import { ProfileSummary } from "../people/ProfileSummary";
import { ProfileForm } from "../people/ProfileForm";

type AdminUser = components["schemas"]["AdminUser"];
type Vessel = components["schemas"]["Vessel"];
type InsurancePolicy = components["schemas"]["InsurancePolicy"];
type MyProfile = components["schemas"]["MyProfile"];

export default function AdminUserDetail() {
  usePageTitle("User");
  const { id = "" } = useParams();
  const flash = useFlash();
  const brand = useBrand();
  const [editingProfile, setEditingProfile] = useState(false);
  const [user, setUser] = useState<AdminUser | null>(null);
  const [vessels, setVessels] = useState<Vessel[] | null>(null);
  const [policies, setPolicies] = useState<InsurancePolicy[] | null>(null);
  const [profile, setProfile] = useState<MyProfile | null>(null);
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
    const { data: ps } = await api.GET("/admin/users/{id}/insurance", { params: { path: { id } } });
    setPolicies((ps as InsurancePolicy[]) ?? []);
    const { data: pr } = await api.GET("/admin/users/{id}/profile", { params: { path: { id } } });
    setProfile((pr as MyProfile) ?? null);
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
      <main className="grid place-items-center py-24 text-slate-400">
        {notFound ? "User not found." : "Loading…"}
      </main>
    );
  }

  return (
    <PageShell title={user.email} backLink={{ to: "/admin/users", label: "Users" }}>
      <Card className="p-5 space-y-4">
        <dl className="space-y-2 text-sm">
          <Row label="Email" value={user.email} />
          <Row label="Role" value={user.role} />
          <Row label="Display name" value={user.displayName ?? "—"} />
          <Row label="Status" value={user.status} />
          <Row label="Email verified" value={user.emailVerified ? "verified" : "unverified"} />
          <Row label="Vessels" value={user.vesselCount ?? 0} />
        </dl>

        {user.status === "active" && (
          <Button variant="secondary" onClick={() => void deactivate()}>Deactivate</Button>
        )}
        {user.status === "deactivated" && (
          <Button onClick={() => void reactivate()}>Reactivate</Button>
        )}
      </Card>

      <section className="mt-6 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-500">Profile</h2>
          {profile && profile.fields.length > 0 && !editingProfile && (
            <button type="button" onClick={() => setEditingProfile(true)} className="text-sm hover:underline" style={{ color: brand }}>
              Edit profile
            </button>
          )}
        </div>
        {profile === null ? (
          <p className="text-sm text-slate-400">Loading…</p>
        ) : (
          <Card className="p-4">
            {editingProfile ? (
              <ProfileForm
                fields={profile.fields}
                initial={(profile.values ?? {}) as Record<string, unknown>}
                userId={user.id}
                submitLabel="Save profile"
                idPrefix="user-profile"
                onCancel={() => setEditingProfile(false)}
                onSaved={() => {
                  setEditingProfile(false);
                  void load();
                }}
              />
            ) : (
              <ProfileSummary fields={profile.fields} values={(profile.values ?? {}) as Record<string, unknown>} />
            )}
          </Card>
        )}
      </section>

      <section className="mt-6 space-y-3">
        <h2 className="text-sm font-semibold text-slate-500">Vessels</h2>
        {vessels === null ? (
          <p className="text-sm text-slate-400">Loading…</p>
        ) : vessels.length === 0 ? (
          <p className="text-sm text-slate-400">No vessels.</p>
        ) : (
          vessels.map((v) => {
            // Cross-reference the linked policy against the (separately fetched)
            // insurance list. Null while policies still load → show nothing yet.
            const linked = v.insurancePolicyId
              ? (policies ?? []).find((p) => p.id === v.insurancePolicyId)
              : null;
            return <VesselCard key={v.id} v={v} insurance={v.insurancePolicyId ? linked : null} />;
          })
        )}
      </section>

      <section className="mt-6 space-y-3">
        <h2 className="text-sm font-semibold text-slate-500">Insurance policies</h2>
        {policies === null ? (
          <p className="text-sm text-slate-400">Loading…</p>
        ) : policies.length === 0 ? (
          <p className="text-sm text-slate-400">No insurance policies.</p>
        ) : (
          policies.map((p) => <InsuranceCard key={p.id} ins={p} />)
        )}
      </section>
    </PageShell>
  );
}
