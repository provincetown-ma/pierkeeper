import { useCallback, useEffect, useState } from "react";
import type { components } from "@harbor/core";
import { api } from "../auth/csrf";
import { useAuth } from "../auth/AuthProvider";
import { useFlash } from "../flash/FlashProvider";
import { apiCall, serverMessage } from "../lib/apiCall";
import { DetailsCard } from "../tideline/DetailsLayout";
import { StateGlyph } from "../tideline/StateGlyph";

type MemberPermissions = components["schemas"]["MemberPermissions"];

// MemberPermissionsSection lists what an admin may do beyond the role. A box is editable
// only when the viewer holds that permission themselves (the server enforces it too). Each
// change saves at once; the box is the record of what is saved.
export function MemberPermissionsSection({ userId }: { userId: string }) {
  const flash = useFlash();
  const { me, refresh } = useAuth();
  const [p, setP] = useState<MemberPermissions | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (isRetry = false) => {
    if (isRetry) setLoading(true);
    setLoadError(null);
    const { data, error, response } = await api.GET("/admin/users/{id}/permissions", {
      params: { path: { id: userId } },
    });
    setLoading(false);
    if (!response.ok || !data) {
      setLoadError(serverMessage(error) ?? "Permissions could not be loaded.");
      return;
    }
    setP(data as MemberPermissions);
  }, [userId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading || loadError) {
    return (
      <DetailsCard
        title="Permissions"
        status={loading ? "loading" : "error"}
        errorMessage={loadError ?? undefined}
        retryLabel="Try again"
        onRetry={() => void load(true)}
      />
    );
  }

  if (!p || p.role !== "admin") return null;

  const change = async (key: string, on: boolean) => {
    const next = p.permissions.filter((x) => (x.key === key ? on : x.granted)).map((x) => x.key);
    setBusy(true);
    setSaveError(null);
    await apiCall(() => api.PUT("/admin/users/{id}/permissions", { params: { path: { id: userId } }, body: { permissions: next } }), {
      flash,
      success: on ? "Permission given." : "Permission removed.",
      onError: (_status, body) => {
        const message = serverMessage(body);
        if (message) setSaveError(message);
        return false;
      },
      onSuccess: (data) => {
        setP(data as MemberPermissions);
        if (me?.id === userId) void refresh(); // your own menu changes with it
      },
    });
    setBusy(false);
  };

  return (
    <DetailsCard title="Permissions" className="space-y-3">
      {saveError && (
        <p role="alert" className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700">
          {saveError}
        </p>
      )}
      {p.permissions.map((x) => (
        <label
          key={x.key}
          className={`flex min-h-11 items-start gap-2.5 rounded-lg py-1 text-sm sm:min-h-0 ${x.canChange ? "text-tideline-abyss" : "text-tideline-slate"}`}
        >
          <input
            type="checkbox"
            className="mt-0.5 h-5 w-5 shrink-0 accent-tideline-magenta focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-tideline-magenta sm:h-4 sm:w-4"
            checked={x.granted}
            disabled={!x.canChange || busy}
            onChange={(e) => void change(x.key, e.target.checked)}
          />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-tideline-abyss">{x.label}</span>
              <StateGlyph state={x.granted ? "held" : "open"} label={x.granted ? "Granted" : "Not granted"} size="sm" />
            </span>
            <span className="block text-xs text-tideline-slate">{x.description}</span>
            {!x.canChange && <span className="block text-xs text-tideline-muted">Only an admin who holds this permission can change it.</span>}
          </span>
        </label>
      ))}
    </DetailsCard>
  );
}
