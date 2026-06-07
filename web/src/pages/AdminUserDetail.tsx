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

export default function AdminUserDetail() {
  const { id = "" } = useParams();
  usePageTitle("Admin");
  const flash = useFlash();
  const [user, setUser] = useState<AdminUser | null>(null);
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
    </PageShell>
  );
}
