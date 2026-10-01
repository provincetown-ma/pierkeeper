import { useEffect, useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { useFlash } from "../flash/FlashProvider";
import { apiCall } from "../lib/apiCall";
import { Card } from "../ui/Card";
import { PersonSection } from "./PersonHeader";

type MemberPermissions = components["schemas"]["MemberPermissions"];

// MemberPermissionsSection lists what an admin may do beyond the role. A box is editable
// only when the viewer holds that permission themselves (the server enforces it too). Each
// change saves at once; the box is the record of what is saved.
export function MemberPermissionsSection({ userId }: { userId: string }) {
  const flash = useFlash();
  const { me, refresh } = useAuth();
  const [p, setP] = useState<MemberPermissions | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api.GET("/admin/users/{id}/permissions", { params: { path: { id: userId } } }).then(({ data }) =>
      setP((data as MemberPermissions) ?? null),
    );
  }, [userId]);

  if (!p || p.role !== "admin") return null;

  const change = async (key: string, on: boolean) => {
    const next = p.permissions.filter((x) => (x.key === key ? on : x.granted)).map((x) => x.key);
    setBusy(true);
    await apiCall(() => api.PUT("/admin/users/{id}/permissions", { params: { path: { id: userId } }, body: { permissions: next } }), {
      flash,
      success: on ? "Permission given." : "Permission removed.",
      onSuccess: (data) => {
        setP(data as MemberPermissions);
        if (me?.id === userId) void refresh(); // your own menu changes with it
      },
    });
    setBusy(false);
  };

  return (
    <PersonSection title="Permissions">
      <Card className="space-y-3 p-4">
        {p.permissions.map((x) => (
          <label key={x.key} className={`flex items-start gap-2 text-sm ${x.canChange ? "text-slate-700" : "text-slate-500"}`}>
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4"
              checked={x.granted}
              disabled={!x.canChange || busy}
              onChange={(e) => void change(x.key, e.target.checked)}
            />
            <span>
              {x.label}
              <span className="block text-xs text-slate-500">{x.description}</span>
              {!x.canChange && <span className="block text-xs text-slate-400">Only an admin who holds this permission can change it.</span>}
            </span>
          </label>
        ))}
      </Card>
    </PersonSection>
  );
}
