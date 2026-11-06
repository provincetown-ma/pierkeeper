import { useCallback, useEffect, useState } from "react";
import { Navigate, useNavigate } from "react-router";
import { useContextSlug } from "../tenant/context";
import { LeaveFor } from "../auth/LeaveFor";
import { ContextLink } from "../tenant/ContextLink";
import type { components } from "@harbor/core";
import { usePageTitle } from "../usePageTitle";
import { api } from "../auth/csrf";
import { useAuth, type MembershipList } from "../auth/AuthProvider";
import { PageShell } from "../ui/PageShell";
import { Button } from "../ui/Button";

type KnownMunicipality = components["schemas"]["KnownMunicipality"];

// The list of municipalities at /towns (one host, one session). A signed-in person picks which
// municipality to enter. Each town is a ContextLink to /<slug>: a plain click opens the town
// without a page load. The platform console counts as a
// destination for a super-admin, and a super-admin also sees every other municipality.
// It never forwards: the landing by role applies only at sign-in (auth/landing.ts), and
// "Exit admin" in the console comes here, so it must not send a super-admin back.
export default function ChooseMunicipality() {
  usePageTitle("Choose municipality");
  const { fetchMemberships, logout } = useAuth();
  const navigate = useNavigate();
  const [list, setList] = useState<MembershipList | null>(null);
  const [known, setKnown] = useState<KnownMunicipality[]>([]);
  const [loading, setLoading] = useState(true);

  const goToConsole = useCallback(() => navigate("/admin/municipalities"), [navigate]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const ml = await fetchMemberships();
      if (cancelled) return;
      setList(ml);
      const destinations = (ml?.municipalities.length ?? 0) + (ml?.isPlatformAdmin ? 1 : 0);
      if (ml && (destinations === 0 || ml.isPlatformAdmin)) {
        const { data } = await api.GET("/auth/known-municipalities");
        if (!cancelled) setKnown(data ?? []);
      }
      if (!cancelled) setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
    // Run once on mount: the auth-context fns are recreated each render, so listing them as deps
    // would re-run the effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (loading) return null;

  const municipalities = list?.municipalities ?? [];
  // A super-admin can enter every municipality, so the ones they are not a member of are listed too.
  const others = list?.isPlatformAdmin ? known.filter((k) => !municipalities.some((m) => m.slug === k.slug)) : [];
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
              <li key={k.slug}>
                <ContextLink
                  className="block rounded-lg border border-slate-200 px-4 py-3 hover:bg-slate-50"
                  href={`/${k.slug}`}
                >
                  {k.name}
                  <span className="block text-xs text-slate-400">/{k.slug}</span>
                </ContextLink>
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

  // 1+ destinations → a card per municipality, plus the console card for a super-admin.
  return (
    <PageShell
      title="Choose a municipality"
      subtitle={list ? `Signed in as ${list.identity.displayName || list.identity.email}` : undefined}
    >
      <ul className="space-y-2">
        {municipalities.map((m) => (
          <li key={m.tenantId}>
            <ContextLink
              href={`/${m.slug}`}
              className="block w-full text-left rounded-lg border border-slate-200 px-4 py-3 hover:bg-slate-50"
            >
              <span className="font-medium">{m.name}</span>
              <span className="block text-xs text-slate-400">
                /{m.slug} · {m.role === "admin" ? "Harbormaster" : "Boater"}
              </span>
            </ContextLink>
          </li>
        ))}
        {others.map((k) => (
          <li key={k.slug}>
            <ContextLink
              href={`/${k.slug}`}
              className="block w-full text-left rounded-lg border border-slate-200 px-4 py-3 hover:bg-slate-50"
            >
              <span className="font-medium">{k.name}</span>
              <span className="block text-xs text-slate-400">/{k.slug} · Platform admin</span>
            </ContextLink>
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

// /towns is the list of municipalities (the console's "Exit admin" and the map's "List of
// municipalities" go there). It is a root page: in a town it moves to the root (LeaveFor), and a visitor
// who is not signed in signs in first.
export function TownsPage() {
  const { me, loading } = useAuth();
  const slug = useContextSlug();
  if (slug) return <LeaveFor href="/towns" />;
  if (loading) return null;
  if (!me) return <Navigate to="/login?next=/towns" replace />;
  return <ChooseMunicipality />;
}
