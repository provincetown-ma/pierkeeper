import { useCallback, useEffect, useRef, useState } from "react";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { PageShell } from "../ui/PageShell";
import { FormShell } from "../ui/FormShell";
import { SaveStatus } from "../ui/SaveStatus";
import { Button } from "../ui/Button";
import { useAutosave } from "../lib/useAutosave";

type Policy = components["schemas"]["TwoFactorPolicy"];
type ApiError = { message?: string } | undefined;

// AdminSecurity is the "Sign-in security" page of a town (#634): the two-factor policy for staff
// and for customers. Each switch saves at once. The server logs each change.
export default function AdminSecurity() {
  usePageTitle("Sign-in security");
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [loadError, setLoadError] = useState(false);
  const draftRef = useRef<Policy>({ employees: false, customers: false });

  const load = useCallback(async () => {
    setLoadError(false);
    const { data, response } = await api.GET("/admin/two-factor/policy");
    if (response.ok && data) {
      draftRef.current = data;
      setPolicy(data);
    } else setLoadError(true);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const autosave = useAutosave({
    save: async () => {
      const { data, error, response } = await api.PUT("/admin/two-factor/policy", { body: draftRef.current });
      if (!response.ok || !data) return { ok: false, error: (error as ApiError)?.message };
      return { ok: true };
    },
  });

  function change(next: Policy) {
    draftRef.current = next;
    setPolicy(next);
    void autosave.saveNow();
  }

  return (
    <PageShell title="Sign-in security" subtitle="Choose who must use two-factor sign-in in this town.">
      {loadError && (
        <div role="alert" className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          <span>We could not load the sign-in rules.</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      )}
      {policy && (
        <FormShell
          onSubmit={(e) => {
            e?.preventDefault();
            void autosave.flush();
          }}
          className="tideline-surface space-y-4 rounded-xl border border-tideline-line p-5"
          aria-label="Two-factor sign-in"
        >
          <label className="flex min-h-11 cursor-pointer items-start gap-2.5 text-sm text-tideline-abyss sm:min-h-9">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-tideline-magenta"
              checked={policy.employees}
              onChange={(e) => change({ ...draftRef.current, employees: e.target.checked })}
            />
            <span>
              <span className="block font-medium">Require two-factor sign-in for staff</span>
              <span className="block text-tideline-slate">
                People with admin access must use an authenticator app, a passkey or a recovery code. Email codes are not enough.
              </span>
            </span>
          </label>
          <label className="flex min-h-11 cursor-pointer items-start gap-2.5 text-sm text-tideline-abyss sm:min-h-9">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-tideline-magenta"
              checked={policy.customers}
              onChange={(e) => change({ ...draftRef.current, customers: e.target.checked })}
            />
            <span>
              <span className="block font-medium">Require two-factor sign-in for customers</span>
              <span className="block text-tideline-slate">
                Every other signed-in person must use a second factor. Email codes are enough.
              </span>
            </span>
          </label>
          <p className="text-xs text-tideline-slate">
            A person without a second factor sets one up at their next visit to this town. Super users always need two-factor sign-in.
          </p>
          <SaveStatus status={autosave.status} error={autosave.error} onRetry={() => void autosave.retry()} />
        </FormShell>
      )}
    </PageShell>
  );
}
