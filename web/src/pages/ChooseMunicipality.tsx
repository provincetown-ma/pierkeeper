import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useAuth, type MembershipList } from "../auth/AuthProvider";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";

type KnownMunicipality = { name: string; host: string };

// The apex municipality chooser (unified identity). A signed-in person picks which municipality
// to enter; one destination is seamless (auto-handoff), the platform console counts as a
// destination for a super-admin. Cross-host entry goes through a one-time handoff token.
export default function ChooseMunicipality() {
  usePageTitle("Choose municipality");
  const { fetchMemberships, handoff, logout } = useAuth();
  const navigate = useNavigate();
  const [list, setList] = useState<MembershipList | null>(null);
  const [known, setKnown] = useState<KnownMunicipality[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const goToConsole = useCallback(() => navigate("/admin/municipalities"), [navigate]);

  const enter = useCallback(
    async (tenantId: string) => {
      setBusy(true);
      const { ok } = await handoff(tenantId);
      if (!ok) setBusy(false); // on success the browser navigates away
    },
    [handoff],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const ml = await fetchMemberships();
      if (cancelled) return;
      setList(ml);
      const destinations = (ml?.municipalities.length ?? 0) + (ml?.isPlatformAdmin ? 1 : 0);
      if (ml && destinations === 1) {
        // Seamless: a single destination needs no chooser.
        if (ml.municipalities.length === 1) {
          void enter(ml.municipalities[0].tenantId);
        } else {
          goToConsole();
        }
        return;
      }
      if (ml && destinations === 0) {
        const { data } = await api.GET("/auth/known-municipalities");
        if (!cancelled) setKnown((data as KnownMunicipality[] | undefined) ?? []);
      }
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
    // Run once on mount: the auth-context fns are recreated each render, so listing them as deps
    // would re-run the effect and its cancellation would abort an in-flight seamless handoff.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (loading) return null;

  const municipalities = list?.municipalities ?? [];
  const destinations = municipalities.length + (list?.isPlatformAdmin ? 1 : 0);

  // 0 destinations → the identity belongs to no municipality yet: show the public directory.
  if (destinations === 0) {
    return (
      <PageShell title="Choose a municipality" subtitle="You're signed in, but not a member of any harbor yet.">
        {known.length === 0 ? (
          <p className="text-sm text-slate-500">No municipalities are available yet.</p>
        ) : (
          <ul className="space-y-2">
            {known.map((k) => (
              <li key={k.host}>
                <a
                  className="block rounded-lg border border-slate-200 px-4 py-3 hover:bg-slate-50"
                  href={`${window.location.protocol}//${k.host}${window.location.port ? ":" + window.location.port : ""}/`}
                >
                  {k.name}
                  <span className="block text-xs text-slate-400">{k.host}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-6">
          <Button variant="secondary" onClick={() => void logout()}>
            Sign out
          </Button>
        </div>
      </PageShell>
    );
  }

  // 2+ destinations → a card per municipality, plus the console card for a super-admin.
  return (
    <PageShell
      title="Choose a municipality"
      subtitle={list ? `Signed in as ${list.identity.displayName || list.identity.email}` : undefined}
    >
      <ul className="space-y-2">
        {municipalities.map((m) => (
          <li key={m.tenantId}>
            <button
              type="button"
              disabled={busy}
              onClick={() => void enter(m.tenantId)}
              className="block w-full text-left rounded-lg border border-slate-200 px-4 py-3 hover:bg-slate-50 disabled:opacity-60"
            >
              <span className="font-medium">{m.name}</span>
              <span className="block text-xs text-slate-400">
                {m.host} · {m.role === "admin" ? "Harbormaster" : "Boater"}
              </span>
            </button>
          </li>
        ))}
        {list?.isPlatformAdmin && (
          <li>
            <button
              type="button"
              onClick={goToConsole}
              className="block w-full text-left rounded-lg border border-slate-200 px-4 py-3 hover:bg-slate-50"
            >
              <span className="font-medium">Platform console</span>
              <span className="block text-xs text-slate-400">Manage all municipalities</span>
            </button>
          </li>
        )}
      </ul>
      <div className="mt-6">
        <Button variant="secondary" onClick={() => void logout()}>
          Sign out
        </Button>
      </div>
    </PageShell>
  );
}
